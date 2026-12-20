"""Choosing what to offer when focus drops, from trend, kind, history and study time."""
import pytest

import focus_choice


def gains(**by_tool):
    return [{"type": tool.replace("_", "-"), "gain": gain, "tries": 3} for tool, gain in by_tool.items()]


def test_with_nothing_known_the_section_kind_decides():
    assert focus_choice.choose("text", kind="math")["tool"] == "quiz"
    assert focus_choice.choose("text", kind="history")["tool"] == "mindmap"
    assert focus_choice.choose("text", kind="language")["tool"] == "flipcard"
    assert focus_choice.choose("text", kind="procedure")["tool"] == "mini-game"
    assert focus_choice.choose("text", kind="general")["tool"] == "mindmap"


def test_the_open_tool_is_never_offered():
    choice = focus_choice.choose("quiz", kind="math")
    assert choice["tool"] == "flipcard"
    assert "quiz" not in choice["scores"]


def test_a_tool_that_clearly_helped_beats_the_kind_fit():
    # For a proof a quiz fits best, but this student comes back with a game.
    options = gains(quiz=-2, mini_game=18)
    assert focus_choice.choose("text", options=options, kind="math")["tool"] == "mini-game"


def test_a_tool_that_clearly_failed_loses_its_kind_fit():
    options = gains(mindmap=-12)
    assert focus_choice.choose("text", options=options, kind="history")["tool"] == "flipcard"


def test_late_in_a_block_light_active_tools_win_ties():
    early = focus_choice.choose("text", kind="general", study_min=5)
    late = focus_choice.choose("text", kind="general", study_min=22)
    assert early["tool"] == "mindmap"
    assert late["tool"] == "mini-game"


@pytest.mark.parametrize(
    "trend, per_min, study_min, expect_break",
    [
        ("declining", -8, 18, True),
        ("declining", -5, 15, True),
        ("declining", -8, 10, False),   # too early in the block
        ("declining", -3, 30, False),   # too gentle a slide
        ("steady", -8, 30, False),      # no clear trend
        ("rising", 8, 30, False),
        ("declining", "fast", 30, False),
    ],
)
def test_a_long_steady_decline_gets_a_break(trend, per_min, study_min, expect_break):
    choice = focus_choice.choose("text", trend=trend, per_minute=per_min, study_min=study_min)
    assert bool(choice.get("break")) is expect_break


def test_broken_options_are_ignored():
    options = [None, "quiz", {"type": "bogus", "gain": 99}, {"type": "quiz", "gain": float("nan")},
               {"type": "flipcard", "gain": True}, {"type": "mindmap", "gain": 1e9}]
    assert focus_choice.learned_gains(options) == {"quiz": 5.0, "flipcard": 5.0, "mindmap": 100.0}
    assert focus_choice.learned_gains("not a list") == {}
    assert focus_choice.choose("text", options=options)["tool"] == "mindmap"


def test_an_old_dashboard_suggestion_is_still_honoured():
    assert focus_choice.choose("text", kind="math", suggested="mindmap")["tool"] == "mindmap"
    assert focus_choice.choose("text", kind="math", suggested="text")["tool"] == "quiz"
    assert focus_choice.choose("bogus")["tool"] == "mindmap"
