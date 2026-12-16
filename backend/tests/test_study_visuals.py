"""Key ideas, diagrams and charts are checked before they are stored."""

import io
import json

import pytest

import document_parts
import document_processor
import fake_model_server
import llm
import model_budget
import study_visuals as visuals
from test_fake_model_server import client  # noqa: F401  (pytest fixture)

FLOW = 'flowchart TD\n  a["Light"] --> b["ATP"]'


def test_key_ideas_keep_only_known_fields():
    card = visuals.clean_key_ideas({
        "big_idea": " Light makes ATP. ", "terms": [{"term": "ATP", "definition": "Energy"}, {"term": "x"}, "junk"],
        "example": 3, "extra": "no",
    })
    assert card == {
        "big_idea": "Light makes ATP.", "terms": [{"term": "ATP", "definition": "Energy"}], "example": "", "misconception": "",
    }
    for value in (None, [], {}, {"big_idea": " "}):
        assert visuals.clean_key_ideas(value) is None


@pytest.mark.parametrize("code", [
    FLOW,
    "```mermaid\n" + FLOW + "\n```",
    FLOW + "\n  style a fill:#fff\n  classDef big font-size:30px",
])
def test_good_flowcharts_are_kept_without_their_styles(code):
    assert visuals.clean_diagram(code) == FLOW


def test_labels_with_brackets_are_quoted_and_other_diagrams_pass():
    assert 'light["Light (sun)"]' in visuals.clean_diagram("flowchart LR\n  light[Light (sun)] --> b[Plain]")
    for code in (
        "sequenceDiagram\n  Client->>Server: SYN\n  Server-->>Client: SYN-ACK",
        "stateDiagram-v2\n  [*] --> Idle\n  Idle --> [*]",
        "timeline\n  1618 : War begins\n  1648 : Peace",
        "flowchart LR\n  a <--> b\n  b <-.-> c",
    ):
        assert visuals.clean_diagram(code) == code


@pytest.mark.parametrize("code", [
    None, "", "flowchart TD", "pie\n  a : 1", "Here is a diagram\n  a --> b",
    FLOW + '\n  click a "https://evil.example"',
    FLOW + "\n  click a callback",
    "%%{init: {'securityLevel': 'loose'}}%%\n" + FLOW,
    "---\nconfig: {}\n---\n" + FLOW,
    'flowchart TD\n  a["<img src=x onerror=alert(1)>"] --> b',
    'flowchart TD\n  a["open] --> b',
    "flowchart TD\n" + "  a --> b\n" * 60,
])
def test_unsafe_or_broken_diagrams_are_refused(code):
    assert visuals.clean_diagram(code) == ""


def chart(*values, **extra):
    return {"type": "chart", "title": "T", "text": "D", "data": [{"label": str(i), "value": v} for i, v in enumerate(values)], **extra}


def test_charts_only_show_numbers_from_the_material():
    source = "Sales rose from 1,200 in spring to 1500.5 in summer, a drop of 3 percent in costs."
    kept = visuals.clean_visuals([chart(1200, 1500.5, -3, chart="pie")], source)
    assert kept[0]["chart"] == "bar" and [p["value"] for p in kept[0]["data"]] == [1200, 1500.5, -3]
    assert visuals.clean_visuals([chart(1200, 1600)], source) == []
    # A browser's copy was checked when it was made, so only its shape counts.
    assert len(visuals.clean_visuals([chart(1, 2)])) == 1
    for bad in (chart(1), chart(1, "2"), chart(1, True), chart(1, float("nan")), chart(1, float("inf"))):
        assert visuals.clean_visuals([bad]) == []


def test_a_broken_diagram_becomes_its_description():
    broken = {"type": "diagram", "title": "Cycle", "code": "nonsense", "text": "Water goes round."}
    assert visuals.clean_visuals([broken]) == [{"type": "text", "title": "Cycle", "text": "Water goes round."}]
    assert visuals.clean_visuals([{**broken, "text": ""}, "junk", {"type": "video"}]) == []
    assert len(visuals.clean_visuals([broken] * 5)) == visuals.MAX_VISUALS


def test_diagrams_in_a_chat_answer_are_checked():
    good = f"Look.\n\n```mermaid\n{FLOW}\n```\n\nDone."
    assert visuals.clean_answer(good) == good
    bad = visuals.clean_answer("Look.\n\n```mermaid\npie\n  a : 1\n```\n\nDone.")
    assert "mermaid" not in bad and bad.startswith("Look.") and bad.endswith("Done.")
    assert visuals.clean_answer("```python\nprint(1)\n```") == "```python\nprint(1)\n```"


def test_the_prompt_for_a_full_part_fits_groqs_minute():
    known = ["a-fairly-long-concept-name"] * 20
    prompt = document_processor.part_prompt("x" * int(document_parts.PART_CHARS * 1.1), "younger", 2, 6, "T" * 200, known)
    size = llm.estimated_tokens(None, [{"content": prompt}], document_processor.PART_MAX_TOKENS)
    assert size < model_budget.DEFAULT_GROQ_TOKENS_PER_MINUTE


def test_an_upload_stores_key_ideas_and_visuals_and_a_restore_brings_them_back(client):  # noqa: F811
    note = b"# Photosynthesis\n\nOne glucose costs 18 ATP and 12 NADPH."
    body = client.post("/upload", data={"file": (io.BytesIO(note), "n.md")}, content_type="multipart/form-data").get_json()
    stored = client.get(f"/api/sections/{body['id']}").get_json()["sections"]

    assert stored[0]["key_ideas"]["big_idea"] == "Light energy is stored in ATP and NADPH."
    assert 'light["Light (sun)"]' in stored[0]["visuals"][0]["code"]
    assert [v["type"] for v in stored[1]["visuals"]] == ["chart", "diagram"]
    assert stored[1]["key_ideas"] is None

    copy_id = "doc-12345678-1234-1234-1234-123456789012"
    copies = [{**s, "id": s["id"].replace(body["id"], copy_id)} for s in stored]
    copies[0]["visuals"] = [{"type": "diagram", "code": "pie\n a:1", "text": "Shown as text"}]
    assert client.post(f"/api/documents/{copy_id}/restore", json={"sections": copies}).status_code == 200
    again = client.get(f"/api/sections/{copy_id}").get_json()["sections"]
    assert again[0]["visuals"] == [{"type": "text", "title": "", "text": "Shown as text"}]
    assert again[0]["key_ideas"] == stored[0]["key_ideas"] and again[1]["visuals"] == stored[1]["visuals"]


def test_a_chat_answer_is_checked_before_it_is_sent(client, monkeypatch):  # noqa: F811
    reply = "```mermaid\nflowchart TD\n  a --> b\n  click a \"https://evil.example\"\n```"
    monkeypatch.setattr(llm, "generate", lambda *a, **k: llm.LLMResponse(text=reply, provider="groq", model="m"))
    body = client.post("/api/agent/chat", json={"message": "Draw it"}).get_json()
    assert "evil" not in json.dumps(body)
