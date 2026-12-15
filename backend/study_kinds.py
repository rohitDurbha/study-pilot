"""What kind of material a section is, how hard it is and who is reading.

The upload call classifies each section, so this costs no extra model call.
The study prompts (study_prompts.py) and the agent (study_agent.py) read the
result. Every value can come from a model reply or a browser, so each one is
matched against the lists here before it is stored or reaches a prompt.
"""

MATH = "math"
SCIENCE = "science"
PROGRAMMING = "programming"
HISTORY = "history"
LANGUAGE = "language"
BUSINESS = "business"
PROCEDURE = "procedure"
GENERAL = "general"

KINDS = {
    MATH: "mathematics, with formulas, proofs or calculations",
    SCIENCE: "natural science, medicine or engineering concepts",
    PROGRAMMING: "programming, with source code, commands or software tools",
    HISTORY: "history, literature, philosophy, law, politics and other humanities",
    LANGUAGE: "learning a foreign language, with its vocabulary or grammar",
    BUSINESS: "business, economics, finance or management",
    PROCEDURE: "instructions to follow step by step, such as a recipe, a manual or a protocol",
    GENERAL: "anything that fits none of the others",
}

# Other names a model may use for the same kinds.
_ALIASES = {
    "maths": MATH,
    "mathematics": MATH,
    "statistics": MATH,
    "biology": SCIENCE,
    "chemistry": SCIENCE,
    "physics": SCIENCE,
    "natural science": SCIENCE,
    "code": PROGRAMMING,
    "coding": PROGRAMMING,
    "computer science": PROGRAMMING,
    "humanities": HISTORY,
    "history and humanities": HISTORY,
    "language learning": LANGUAGE,
    "economics": BUSINESS,
    "finance": BUSINESS,
    "step by step procedure": PROCEDURE,
    "instructions": PROCEDURE,
}

INTRO, INTERMEDIATE, ADVANCED = "intro", "intermediate", "advanced"
LEVELS = (INTRO, INTERMEDIATE, ADVANCED)

DEFAULT_AUDIENCE = "college"
AUDIENCES = {
    "younger": (
        "a younger student of about 10 to 13. Use short sentences, everyday words and familiar "
        "examples, and explain any technical term the first time it appears"
    ),
    "high_school": "a high school student. Use clear sentences and explain technical terms briefly",
    "college": "a college student. Use the field's own terms precisely",
    "adult": (
        "an adult learning this outside school. Use plain, respectful language and practical examples, "
        "and do not assume recent coursework"
    ),
}


def _name(value) -> str:
    return " ".join(value.lower().replace("_", " ").replace("-", " ").split()) if isinstance(value, str) else ""


def clean_kind(value, default: str = GENERAL) -> str:
    """One of KINDS, from a model reply, the browser or an older row without a kind."""
    name = _name(value)
    if name in KINDS:
        return name
    return _ALIASES.get(name, default)


def clean_level(value) -> str:
    name = _name(value)
    return name if name in LEVELS else INTERMEDIATE


def clean_audience(value) -> str:
    return value if isinstance(value, str) and value in AUDIENCES else DEFAULT_AUDIENCE


def audience_line(audience) -> str:
    return f"Write for {AUDIENCES[clean_audience(audience)]}."


def classify_instructions() -> str:
    """The part of the sectioning prompt that asks for a kind and a level."""
    kinds = "\n".join(f"- {name}: {meaning}" for name, meaning in KINDS.items())
    return f"""Classify the document and each section.
"kind" is exactly one of these words:
{kinds}
"level" is how hard the material itself is, exactly one of {", ".join(LEVELS)}."""


def classify_sections(result: dict) -> dict:
    """Give the document and every section in a model reply a valid kind and level.

    A section without a usable kind takes the document's, so one missing field
    does not send a chapter back to the general prompts.
    """
    document_kind = clean_kind(result.get("kind"))
    result["kind"] = document_kind
    for section in result.get("sections") or []:
        section["kind"] = clean_kind(section.get("kind"), default=document_kind)
        section["level"] = clean_level(section.get("level") or result.get("level"))
    return result


_TUTORING = {
    MATH: "Work through problems one step at a time, name the rule each step uses, and check the result. Write formulas in LaTeX between dollar signs.",
    SCIENCE: "Explain the mechanism behind a fact, what causes what, and how it could be observed or tested.",
    PROGRAMMING: "Show short code in fenced blocks, say what each important line does and what it prints.",
    HISTORY: "Place events in order, explain causes and consequences, and keep facts apart from interpretations.",
    LANGUAGE: "Give words and grammar in full example sentences with a translation, and point out common mistakes.",
    BUSINESS: "Tie each idea to a realistic decision or a small worked example with numbers.",
    PROCEDURE: "Answer with numbered steps in order, and say why a step matters and what goes wrong without it.",
}


def tutor_lines(kind, level, audience) -> str:
    """How the agent should explain this section, as lines for its role list."""
    kind = clean_kind(kind)
    lines = [f"- {audience_line(audience)}"]
    if kind != GENERAL:
        lines.append(f"- This section is {KINDS[kind]}. {_TUTORING[kind]}")
    if clean_level(level) == ADVANCED:
        lines.append("- The material is advanced, so recall the idea it builds on before you explain it.")
    elif clean_level(level) == INTRO:
        lines.append("- The material is introductory, so stay with the basics it covers.")
    return "\n".join(lines)
