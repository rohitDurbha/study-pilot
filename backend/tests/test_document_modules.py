"""Tests for document_processor.py and knowledge_graph.py with llm faked."""

import json

import pytest

import document_parts
import document_processor
import knowledge_graph
import llm
import model_budget


@pytest.fixture
def replies(monkeypatch):
    """Queue reply texts for llm.generate and record each call."""
    queue = []
    calls = []

    def fake_generate(prompt=None, **kwargs):
        calls.append({"prompt": prompt, **kwargs})
        return llm.LLMResponse(text=queue.pop(0), provider="groq", model="test-model")

    monkeypatch.setattr(llm, "generate", fake_generate)
    return queue, calls


SECTIONED = {
    "title": "Cell Biology",
    "summary": "How cells work.",
    "sections": [
        {"title": "Membranes", "content": "## Membranes", "concepts": ["membrane"]},
        {"title": "Transport", "content": "## Transport", "concepts": ["osmosis"]},
    ],
    "knowledge_graph": {"concepts": []},
}


def test_pdf_documents_are_sent_with_their_bytes_and_numbered(replies):
    queue, calls = replies
    queue.append("```json\n" + json.dumps(SECTIONED) + "\n```")

    result = document_processor.process_document(b"%PDF-1.4 fake", "cells.pdf")

    assert calls[0]["pdf_bytes"] == b"%PDF-1.4 fake"
    assert calls[0]["json_mode"] is True
    assert calls[0]["max_tokens"] == document_processor.SECTION_MAX_TOKENS
    assert "structured study sections" in calls[0]["prompt"]
    assert [s["id"] for s in result["sections"]] == ["section-1", "section-2"]
    assert [s["order"] for s in result["sections"]] == [1, 2]


def section_reply(title, **extra):
    return json.dumps({
        "title": "Doc", "summary": f"About {title}.", "kind": "science",
        "sections": [{"title": title, "content": f"## {title}", "concepts": [title.lower()]}],
        "knowledge_graph": {"concepts": [{"id": title.lower(), "name": title}, {"id": "shared", "name": "Shared"}]},
        **extra,
    })


def long_text(chars):
    paragraph = "Cells move water and salts across a membrane all day long. " * 8
    return "\n\n".join(f"{i} {paragraph}" for i in range(chars // len(paragraph) + 1))


def test_a_long_document_is_read_to_its_end_in_parts(replies):
    queue, calls = replies
    queue += [section_reply(f"Part{i}") for i in range(6)]

    result = document_processor.process_text_document(long_text(34_000) + "\n\nTAIL_MARKER", "notes.md")

    assert 1 < len(calls) <= 6
    assert "TAIL_MARKER" in calls[-1]["prompt"]
    for call in calls:
        assert "pdf_bytes" not in call and call["json_mode"] is True
        # Prompt and the longest reply together stay under Groq's minute.
        size = llm.estimated_tokens(None, [{"content": call["prompt"]}], call["max_tokens"])
        assert size <= model_budget.DEFAULT_GROQ_TOKENS_PER_MINUTE
    assert "part 2 of" in calls[1]["prompt"] and "part0" in calls[1]["prompt"]
    assert [s["id"] for s in result["sections"]] == [f"section-{i + 1}" for i in range(len(calls))]
    ids = [c["id"] for c in result["knowledge_graph"]["concepts"]]
    assert ids.count("shared") == 1 and len(ids) == len(calls) + 1
    assert result["summary"].startswith("About Part0. About Part1.")
    assert "Not everything fits" not in result["sections"][-1]["content"]


def test_text_past_the_largest_size_is_named_in_the_last_section(replies):
    queue, calls = replies
    queue += [section_reply("A")] * 6
    result = document_processor.process_text_document(long_text(240_000), "book.txt")

    assert len(calls) == document_parts.MAX_PARTS
    assert result["sections"][-1]["content"].count("Not everything fits") == 1
    assert "About 5" in result["sections"][-1]["content"]
    assert "Not everything fits" not in result["sections"][0]["content"]


def test_a_pdf_with_text_is_read_here_and_in_parts(replies, monkeypatch):
    queue, calls = replies
    queue += [section_reply("A"), section_reply("B"), section_reply("C")]
    monkeypatch.setattr(llm, "pdf_to_text", lambda data: long_text(14_000))

    document_processor.process_document(b"%PDF-1.4", "cells.pdf")

    assert len(calls) == 2
    assert all("pdf_bytes" not in call for call in calls)


def test_a_cut_off_reply_is_asked_for_again_in_smaller_pieces(replies):
    queue, calls = replies
    # Cut off inside the second section, so one whole section can be decoded.
    cut = json.dumps(SECTIONED)[:160]
    queue += [cut, section_reply("A"), section_reply("B")]

    result = document_processor.process_text_document(long_text(5_000), "notes.md")

    assert len(calls) == 3
    assert [s["title"] for s in result["sections"]] == ["A", "B"]


def test_a_used_up_minute_is_waited_out_and_a_used_up_day_keeps_what_is_ready(monkeypatch):
    outcomes = [
        section_reply("A"),
        llm.RateLimited("wait", "provider_minute", 20),
        section_reply("B"),
        llm.RateLimited("tomorrow", "client_day", 4000),
    ]
    slept = []

    def generate(prompt=None, **kwargs):
        outcome = outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return llm.LLMResponse(text=outcome, provider="groq", model="m")

    monkeypatch.setattr(llm, "generate", generate)
    result = document_processor.process_text_document(long_text(22_000), "n.md", clock=lambda: sum(slept), sleep=slept.append)

    assert slept == [20]
    assert [s["title"] for s in result["sections"]] == ["A", "B"]
    assert "Not everything fits" in result["sections"][-1]["content"]


def test_malformed_sections_and_lost_latex_are_repaired():
    reply = r'''{"title": "T", "sections": ["junk", {"title": "", "content": "$\frac{1}{2} \times \sqrt{2}$", "concepts": "x",
        "estimated_read_min": "long"}, {"title": "Empty", "content": " "}], "knowledge_graph": [1]}'''
    data = document_processor.read_reply(reply)

    assert len(data["sections"]) == 1
    section = data["sections"][0]
    assert section["content"] == r"$\frac{1}{2} \times \sqrt{2}$"
    assert (section["title"], section["concepts"], section["estimated_read_min"]) == ("Untitled section", [], 3)
    assert data["knowledge_graph"] == {"concepts": []}


def test_a_reply_that_is_not_json_raises(replies):
    queue, _ = replies
    queue.append("Sorry, I cannot help with that.")

    with pytest.raises(ValueError):
        document_processor.process_text_document("short notes", "notes.txt")


def test_knowledge_graph_includes_the_summary_and_parses_the_reply(replies):
    queue, calls = replies
    graph = {"concepts": [{"id": "osmosis", "name": "Osmosis", "prerequisites": ["membrane"]}]}
    queue.append("```\n" + json.dumps(graph) + "\n```")

    result = knowledge_graph.extract_knowledge_graph("Osmosis moves water across membranes.")

    assert result == graph
    assert "Osmosis moves water across membranes." in calls[0]["prompt"]
    assert calls[0]["json_mode"] is True
    assert calls[0]["max_tokens"] == knowledge_graph.GRAPH_MAX_TOKENS


def test_provider_errors_reach_the_caller(monkeypatch):
    def failing_generate(prompt=None, **kwargs):
        raise llm.LLMError("Every provider failed.")

    monkeypatch.setattr(llm, "generate", failing_generate)

    with pytest.raises(llm.LLMError):
        knowledge_graph.extract_knowledge_graph("anything")
