"""Tests for the prompt caps that keep each model call inside the free tier."""

import pytest

import prompt_limits as limits
import study_agent
from test_study_agent import fake_generate  # noqa: F401  (pytest fixture)


def turn(role, n, mark="x"):
    return {"role": role, "content": mark * n}


def test_recent_turns_keeps_the_newest_turns_that_fit(monkeypatch):
    monkeypatch.setenv("MODEL_CHAT_HISTORY_CHARS", "250")
    turns = [turn("user", 100, "a"), turn("assistant", 100, "b"), turn("user", 100, "c"), turn("assistant", 100, "d")]

    kept = limits.recent_turns(turns)

    assert [t["content"][0] for t in kept] == ["c", "d"]


def test_recent_turns_caps_the_number_of_turns(monkeypatch):
    monkeypatch.setenv("MODEL_CHAT_HISTORY_TURNS", "3")
    turns = [turn("user" if i % 2 == 0 else "assistant", 5, str(i)) for i in range(10)]

    kept = limits.recent_turns(turns)

    assert [t["content"][0] for t in kept] == ["7", "8", "9"]


def test_a_newest_turn_longer_than_the_cap_is_cut_not_dropped(monkeypatch):
    monkeypatch.setenv("MODEL_CHAT_HISTORY_CHARS", "50")

    kept = limits.recent_turns([turn("user", 10, "a"), {"role": "assistant", "content": "b" * 100 + "end"}])

    assert kept == [{"role": "assistant", "content": ("b" * 100 + "end")[-50:]}]


@pytest.mark.parametrize("value", ["abc", "0", "-5", ""])
def test_a_bad_cap_falls_back_to_the_default(monkeypatch, value):
    monkeypatch.setenv("MODEL_STUDY_TEXT_CHARS", value)

    assert limits.study_text_chars() == limits.DEFAULT_STUDY_TEXT_CHARS


def test_names_skips_malformed_items_and_caps_the_list():
    items = [{"name": "Cell"}, {"label": "no name"}, "Atom", 7, None, {"name": "  "}, {"name": "x" * 200}]
    items += [{"name": f"c{i}"} for i in range(30)]

    found = limits.names(items)

    assert found[:3] == ["Cell", "Atom", "x" * limits.LIST_ITEM_CHARS]
    assert len(found) == limits.LIST_ITEMS
    assert limits.names("not a list") == []


@pytest.mark.parametrize(
    "value, expected", [(150, 100), (-3, 0), (42.5, 42.5), ("70", 75), (True, 75), (float("nan"), 75), (None, 75)]
)
def test_number_clamps_or_falls_back(value, expected):
    assert limits.number(value, 75, 0, 100) == expected


def test_a_long_chat_history_stays_under_the_cap(fake_generate):  # noqa: F811
    history = []
    for i in range(40):
        history.append({"role": "user", "content": f"question {i} " + "q" * 400})
        history.append({"role": "assistant", "content": f"answer {i} " + "a" * 900})

    study_agent.chat_with_agent("And now?", history)

    sent = fake_generate.calls[0]["messages"]
    assert sent, "the newest turns should still be sent"
    assert sum(len(t["content"]) for t in sent) <= limits.DEFAULT_CHAT_HISTORY_CHARS
    assert sent[-1]["content"].startswith("answer 39")


def test_a_malformed_context_from_the_browser_does_not_break_the_prompt(fake_generate):  # noqa: F811
    study_agent.chat_with_agent(
        "Hi",
        [],
        document_title="T" * 5000,
        summary_text="S" * 10000,
        focus_score="high",
        distraction_count=-4,
        knowledge_graph={"concepts": [{"id": "c1"}, {"name": "Osmosis"}, "Diffusion"]},
        quiz_performance={"total": "many", "correct": 3, "weak_concepts": [{"x": 1}, "Membranes"]},
    )

    system = fake_generate.calls[0]["system"]
    assert "T" * limits.TITLE_CHARS + '"' in system
    assert "S" * 3001 not in system
    assert "focus score: 75%" in system
    assert "Distractions this session: 0" in system
    assert "Osmosis, Diffusion" in system
    assert "Questions answered: 0" in system
    assert "Weak areas: Membranes" in system


def test_rag_chat_survives_concepts_without_names(fake_generate, monkeypatch):  # noqa: F811
    import sys
    import types

    fake_rag = types.ModuleType("rag_pipeline")
    fake_rag.retrieve_chunks = lambda document_id, query, top_k=5: []
    fake_rag.build_rag_prompt = lambda query, found: "RETRIEVED CONTEXT"
    monkeypatch.setitem(sys.modules, "rag_pipeline", fake_rag)

    study_agent.chat_with_agent_rag(
        "Hi", [], document_id="doc-1",
        knowledge_graph={"concepts": [{"id": "c1"}, {"name": "Osmosis"}]},
        quiz_performance="bad",
    )

    assert "KEY CONCEPTS: Osmosis" in fake_generate.calls[0]["system"]
