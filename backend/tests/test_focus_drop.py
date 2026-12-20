"""The focus drop card offers what focus_choice picks, or a break after a long decline."""
import pytest

import agent_engine
import main


@pytest.fixture
def client():
    main.app.config["TESTING"] = True
    with main.app.test_client() as test_client:
        yield test_client


@pytest.mark.parametrize("suggested", ["flipcard", "quiz", "mindmap", "mini-game", "text"])
def test_each_tool_has_its_own_card(suggested):
    current = "quiz" if suggested == "text" else "text"
    data = agent_engine.decide_focus_drop("d", "s1", current, suggested).to_dict()
    assert data["type"] == "focus_drop"
    assert data["data"]["suggested_type"] == suggested
    assert data["buttons"][0] == {
        "label": agent_engine.FOCUS_DROP_SWITCHES[suggested][1],
        "action": "switch_content",
        "content_type": suggested,
    }


def test_the_keep_button_matches_what_is_open():
    reading = agent_engine.decide_focus_drop("d", "s1", "text", "quiz").to_dict()["buttons"][1]
    quiz = agent_engine.decide_focus_drop("d", "s1", "quiz", "text").to_dict()["buttons"][1]
    assert reading == {"label": "Keep reading", "action": "dismiss"}
    assert quiz == {"label": "Keep going", "action": "dismiss"}


def test_a_long_decline_offers_a_break():
    data = agent_engine.decide_focus_drop(
        "d", "s1", "text", None, {"trend": "declining", "trend_per_min": -7, "study_min": 21}
    ).to_dict()
    assert data["type"] == "break_suggest"
    assert "21 minutes" in data["message"]
    assert data["buttons"][0] == {"label": "Take a break", "action": "take_break"}


def test_the_route_passes_every_signal_through(client):
    resp = client.post(
        "/api/agent/decide/focus-drop",
        json={
            "document_id": "d",
            "section_id": "s1",
            "content_type": "text",
            "section_kind": "math",
            "options": [{"type": "mini-game", "gain": 20, "tries": 4}, {"type": "quiz", "gain": -6, "tries": 3}],
            "trend": "steady",
            "trend_per_min": 0,
            "study_min": 8,
        },
    )
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["data"]["suggested_type"] == "mini-game"
    assert body["data"]["scores"]["quiz"] < body["data"]["scores"]["mini-game"]


def test_the_route_still_honours_a_bare_suggestion(client):
    resp = client.post(
        "/api/agent/decide/focus-drop",
        json={"document_id": "d", "section_id": "s1", "content_type": "text", "suggested_type": "mini-game"},
    )
    assert resp.get_json()["data"]["suggested_type"] == "mini-game"
