"""Document processing. Splits PDFs and text into structured study sections.

A document is read in parts (document_parts.py) that each fit one request on
the free tiers, one after another, and the parts are joined into one study
path. PDF text is read here with pypdf, so only a scanned PDF without a text
layer is sent whole to a model that reads PDFs itself (Gemini).
"""

import logging
import re
import time

from dotenv import load_dotenv

import document_parts
import llm
import study_kinds
import study_visuals
from json_reply import NoJSONFound, extract_json

load_dotenv()

# The longest reply for one part. Together with the instructions and
# document_parts.PART_CHARS of text it stays under Groq's 8K tokens a minute.
PART_MAX_TOKENS = 4096
# Larger parts and scanned PDFs go to Gemini, which has no such small limit.
SECTION_MAX_TOKENS = 12288

# Vercel ends a request after 300 seconds. No part is started, or waited for,
# after this many seconds (one call can take two 60 second timeouts), and the sections made until then are kept.
TIME_LIMIT_SECONDS = 170

# A part shorter than this is not split again when its reply is unusable.
MIN_SPLIT_CHARS = 2_000

# The agent reads the summary in its prompt, so joined summaries stay short.
SUMMARY_CHARS = 1_500

extract_json_from_response = extract_json

REPLY_FORMAT = """Return ONLY valid JSON in this exact format:
{
  "title": "Document Title",
  "summary": "A 2-3 sentence overview",
  "kind": "science",
  "sections": [
    {
      "title": "Section Title",
      "content": "## Heading\\n\\nMarkdown content...",
      "concepts": ["concept-id-1"],
      "prerequisites": [],
      "estimated_read_min": 3,
      "kind": "science",
      "level": "intro",
      "key_ideas": {"big_idea": "...", "terms": [{"term": "...", "definition": "..."}], "example": "...", "misconception": "..."},
      "visuals": []
    }
  ],
  "knowledge_graph": {
    "concepts": [
      {"id": "concept-id-1", "name": "Concept Name", "description": "Brief description", "importance": 5, "prerequisites": []}
    ]
  }
}
Escape every backslash inside the JSON, so LaTeX \\frac is written \\\\frac."""

STRUCTURE_RULES = """Keep the structure of the material in "content", as Markdown:
- Keep its headings, and keep lists as lists and numbered steps as numbered steps.
- Keep every table as a Markdown table, also when the text layer has lost its lines.
- Keep every formula, written in LaTeX between dollar signs.
- Copy code exactly, in fenced blocks that name the language.
- Keep the caption of each figure as a line starting with "*Figure*", and say what it shows when the text tells.
- Leave out page numbers, running headers and footers.
- Explain enough to study from. Do not shorten the material to a summary, and do not add facts it does not hold."""


def _instructions(sections: str, audience) -> str:
    return f"""For each section give a clear title, the content, the key concepts it covers, the concepts from earlier sections it needs, and the reading time in minutes.
Also extract a knowledge graph of the concepts (kebab-case ids) with their prerequisites.

{STRUCTURE_RULES}

{study_visuals.INSTRUCTIONS}

{REPLY_FORMAT}

{sections} Do not split a thin topic into separate sections.
{study_kinds.audience_line(audience)}

{study_kinds.classify_instructions()}"""


def _how_many(chars: int) -> str:
    if chars <= document_parts.PART_CHARS * 1.1:
        return "Make 1 or 2 sections."
    return "Make 2 to 4 sections."


def part_prompt(text: str, audience, number: int = 1, count: int = 1, title: str = "", known=()) -> str:
    """The prompt for one part. Later parts hear the title and concepts found so far."""
    intro = "You are an expert educator. Turn this text into structured study sections."
    if count > 1:
        intro += f" It is part {number} of {count} of one document, so cover only what this part holds."
    if title:
        intro += f' The document is "{title[:120]}".'
    if known:
        intro += f" Reuse these concept ids from earlier parts where they fit: {', '.join(known)}."
    return f'{intro}\n\nText:\n"""\n{text}\n"""\n\n{_instructions(_how_many(len(text)), audience)}'


# JSON reads an unescaped \frac as a form feed and "rac". These control
# characters never belong in study text, so they can only be lost LaTeX.
_LOST_LATEX = (
    (re.compile("\x0c"), r"\\f"),
    (re.compile("\x08"), r"\\b"),
    (re.compile("\t(?=(?:imes|heta|ext\\{|an\\b|au\\b|o\\b))"), r"\\t"),
    (re.compile("\r(?=(?:ight|ho\\b|angle))"), r"\\r"),
    (re.compile("\n(?=(?:abla|eq)\\b)"), r"\\n"),
)


def repair_latex(text: str) -> str:
    for pattern, command in _LOST_LATEX:
        text = pattern.sub(command, text)
    return text


def _string_list(value) -> list[str]:
    return [v for v in value if isinstance(v, str) and v.strip()] if isinstance(value, list) else []


def _repaired(value):
    """repair_latex for every string inside a value."""
    if isinstance(value, str):
        return repair_latex(value)
    if isinstance(value, list):
        return [_repaired(v) for v in value]
    if isinstance(value, dict):
        return {k: _repaired(v) for k, v in value.items()}
    return value


def read_reply(reply: str, source: str | None = None) -> dict:
    """Parse one reply and keep only what has the right shape.

    source is the text the reply was made from, which charts are checked against.

    A reply cut off at the token limit can still hold one whole section, so a
    result without a list of sections counts as no result.
    """
    data = extract_json_from_response(reply.strip())
    if not isinstance(data, dict) or not isinstance(data.get("sections"), list):
        raise NoJSONFound("The model reply held no list of sections")
    sections = []
    for section in data["sections"]:
        if not isinstance(section, dict) or not isinstance(section.get("content"), str) or not section["content"].strip():
            continue
        title = section.get("title")
        section["title"] = title.strip() if isinstance(title, str) and title.strip() else "Untitled section"
        section["content"] = repair_latex(section["content"])
        section["concepts"] = _string_list(section.get("concepts"))
        section["prerequisites"] = _string_list(section.get("prerequisites"))
        minutes = section.get("estimated_read_min")
        if isinstance(minutes, bool) or not isinstance(minutes, (int, float)) or not 0 < minutes <= 120:
            section["estimated_read_min"] = 3
        section["key_ideas"] = study_visuals.clean_key_ideas(_repaired(section.get("key_ideas")))
        section["visuals"] = study_visuals.clean_visuals(section.get("visuals"), source)
        sections.append(section)
    if not sections:
        raise NoJSONFound("The model reply held no section with content")
    graph = data.get("knowledge_graph")
    concepts = graph.get("concepts") if isinstance(graph, dict) else None
    data["sections"] = sections
    data["knowledge_graph"] = {"concepts": [
        {**c, "name": c.get("name") or c["id"], "prerequisites": _string_list(c.get("prerequisites"))}
        for c in concepts if isinstance(c, dict) and isinstance(c.get("id"), str) and c["id"]
    ] if isinstance(concepts, list) else []}
    return data


def _ask(prompt: str, deadline: float, clock, sleep, **kwargs) -> str:
    """Ask the model, waiting out a used up minute while there is time left."""
    while True:
        try:
            return llm.generate_text(prompt, json_mode=True, **kwargs)
        except llm.RateLimited as exc:
            if exc.reason not in ("client_minute", "provider_minute") or clock() + exc.retry_after > deadline:
                raise
            logging.info("Waiting %s seconds for the free tier before the next part", exc.retry_after)
            sleep(exc.retry_after)


def _finish(results: list[dict]) -> dict:
    """Join the parts, number the sections and give each a valid kind and level."""
    first = results[0]
    concepts, seen = [], set()
    sections = []
    for result in results:
        study_kinds.classify_sections(result)
        sections.extend(result["sections"])
        for concept in result["knowledge_graph"]["concepts"]:
            if concept["id"] not in seen:
                seen.add(concept["id"])
                concepts.append(concept)
    for i, section in enumerate(sections):
        section["id"] = f"section-{i + 1}"
        section["order"] = i + 1
    summary = " ".join(r["summary"].strip() for r in results if isinstance(r.get("summary"), str))[:SUMMARY_CHARS]
    return {**first, "summary": summary, "sections": sections, "knowledge_graph": {"concepts": concepts}}


def _note_cut(result: dict, percent: int) -> None:
    """Say at the end of the last section how much of the document is missing."""
    if percent:
        result["sections"][-1]["content"] += (
            f"\n\n> **Not everything fits.** About {percent} percent of this document, at its end, was left out "
            "to stay inside the free model limits. Upload the rest as a separate file to study it."
        )


def process_text_document(
    text: str, filename: str, audience: str | None = None, clock=time.monotonic, sleep=time.sleep,
) -> dict:
    """Turn text or Markdown into study sections, one part after another."""
    document = document_parts.split(text)
    if not document.parts:
        raise ValueError("The file holds no text")
    deadline = clock() + TIME_LIMIT_SECONDS
    count = len(document.parts)
    # Each entry is a part's number, its text and whether it may be split again.
    waiting = [(i + 1, part, True) for i, part in enumerate(document.parts)]
    results: list[dict] = []
    done_chars = 0
    while waiting:
        number, part, may_split = waiting[0]
        if results and clock() > deadline:
            logging.warning("Out of time before part %s of %s of %s", number, count, filename)
            break
        known = [c["id"] for r in results for c in r["knowledge_graph"]["concepts"]][:20]
        title = str(results[0].get("title") or "") if results else ""
        small = len(part) <= document_parts.PART_CHARS * 1.1
        try:
            reply = _ask(
                part_prompt(part, audience, number, count, title, known), deadline, clock, sleep,
                max_tokens=PART_MAX_TOKENS if small else SECTION_MAX_TOKENS,
            )
            results.append(read_reply(reply, part))
        except NoJSONFound as exc:
            # Usually a reply cut off at its token limit, so ask for less at once.
            pieces = document_parts.halves(part) if may_split and len(part) >= MIN_SPLIT_CHARS else [part]
            if len(pieces) > 1:
                logging.warning("Part %s of %s came back unusable (%s), splitting it", number, filename, exc)
                waiting[:1] = [(number, piece, False) for piece in pieces]
                continue
            if not results:
                raise
            break
        except llm.LLMError as exc:
            # Sections that are ready are worth more than an error.
            if not results:
                raise
            logging.warning("Stopped at part %s of %s of %s, %s", number, count, filename, exc)
            break
        waiting.pop(0)
        done_chars += len(part)
    result = _finish(results)
    _note_cut(result, document_parts.Parts([], document.total_chars, done_chars).cut_percent)
    return result


def process_document(pdf_bytes: bytes, filename: str, audience: str | None = None) -> dict:
    """Turn a PDF into study sections, from its text layer when it has one."""
    try:
        text = llm.pdf_to_text(pdf_bytes)
    except Exception as exc:  # noqa: BLE001 - pypdf raises many error types
        logging.warning("The text of %s could not be read, %s", filename, exc)
        text = ""
    if text.strip():
        return process_text_document(text, filename, audience)

    prompt = (
        "You are an expert educator. Turn this document into structured study sections. "
        "Describe what its diagrams and images show.\n\n"
        + _instructions("Make 2 to 3 sections for 1 to 3 pages, up to 8 for a long document.", audience)
    )
    reply = llm.generate_text(prompt, pdf_bytes=pdf_bytes, max_tokens=SECTION_MAX_TOKENS, json_mode=True)
    return _finish([read_reply(reply)])
