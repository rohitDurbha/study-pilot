"""The focus drop card offers the switch the dashboard's focus machine picked."""
import pytest

import agent_engine
import main


@pytest.fixture
def client():
    main.app.config["TESTING"] = True
    with main.app.test_client() as test_client:
        yield test_client


def _target(action):
    data = action.to_dict()
    return data["data"]["suggested_type"], data["buttons"][0]


@pytest.mark.parametrize("suggested", ["flipcard", "quiz", "mindmap", "mini-game", "text"])
def test_a_learned_suggestion_is_offered(suggested):
    current = "quiz" if suggested == "text" else "text"
    target, button = _target(agent_engine.decide_focus_drop("d", "s1", current, suggested))
    assert target == suggested
    assert button == {
        "label": agent_engine.FOCUS_DROP_SWITCHES[suggested][1],
        "action": "switch_content",
        "content_type": suggested,
    }


@pytest.mark.parametrize(
    "current, suggested, expected",
    [
        ("text", None, "flipcard"),
        ("flipcard", None, "quiz"),
        ("quiz", None, "mindmap"),
        ("text", "text", "flipcard"),        # the tool already open
        ("flipcard", "<script>", "quiz"),    # not a study tool
        ("mindmap", 42, "flipcard"),         # wrong type, and never the tool already open
        ("mini-game", ["quiz"], "mindmap"),  # a list is not a study tool either
    ],
)
def test_without_a_usable_suggestion_the_fixed_chain_is_used(current, suggested, expected):
    target, _ = _target(agent_engine.decide_focus_drop("d", "s1", current, suggested))
    assert target == expected


def test_the_keep_button_matches_what_is_open():
    reading = agent_engine.decide_focus_drop("d", "s1", "text", "quiz").to_dict()["buttons"][1]
    quiz = agent_engine.decide_focus_drop("d", "s1", "quiz", "text").to_dict()["buttons"][1]
    assert reading == {"label": "Keep reading", "action": "dismiss"}
    assert quiz == {"label": "Keep going", "action": "dismiss"}


def test_the_route_passes_the_suggestion_through(client):
    resp = client.post(
        "/api/agent/decide/focus-drop",
        json={"document_id": "d", "section_id": "s1", "content_type": "text", "suggested_type": "mini-game"},
    )
    assert resp.status_code == 200
    assert resp.get_json()["data"]["suggested_type"] == "mini-game"
