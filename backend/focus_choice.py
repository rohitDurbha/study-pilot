"""Choose what to offer when a student's focus drops.

The dashboard's focus machine decides when to step in and learns, per
student, how much each switch has lifted their focus before. This module
decides what to offer, from four things the dashboard sends:

* what helped this student before, as an expected focus gain per study tool
  (already pulled towards a small prior while a tool has few tries),
* the kind of the open section (item 19), since a proof suits a quiz and a
  timeline suits a mind map,
* the focus trend over the last few minutes, and
* how long the student has studied since their last break.

A long steady decline well into a study block gets a break instead of
another switch, because switching tools rarely fixes tiredness. Otherwise
each tool is scored as its learned gain plus a small bonus for fitting the
section kind and, late in a block, for being light and active. The bonuses
are a few points, so they settle ties between untried tools while a tool
that has clearly helped (or clearly not) wins on its own record.

No model is called, so this costs no quota.
"""

import math

import study_kinds

TOOLS = ("mindmap", "flipcard", "quiz", "mini-game", "text")

# Expected gain for a tool the dashboard sent nothing about. It matches
# PRIOR_DELTA in app/lib/adaptive-engine/state-machine.ts.
PRIOR_GAIN = 5.0

# The tools that suit each section kind, best first.
KIND_FIT = {
    study_kinds.MATH: ("quiz", "flipcard"),
    study_kinds.SCIENCE: ("mindmap", "flipcard"),
    study_kinds.PROGRAMMING: ("quiz", "mini-game"),
    study_kinds.HISTORY: ("mindmap", "flipcard"),
    study_kinds.LANGUAGE: ("flipcard", "mini-game"),
    study_kinds.BUSINESS: ("mindmap", "quiz"),
    study_kinds.PROCEDURE: ("mini-game", "mindmap"),
    study_kinds.GENERAL: (),
}
KIND_BONUS = (3.0, 2.0)

# Late in a block, short active tools hold attention better than more reading.
LATE_STUDY_MIN = 20
LATE_BONUS = {"mini-game": 1.5, "flipcard": 1.0}

# A break instead of a switch after focus has slid at least this many points
# a minute over the dashboard's trend window, this far into a block.
DECLINE_PER_MIN = -5.0
DECLINE_MIN_STUDY_MIN = 15

# The fixed order that breaks remaining ties.
TIE_ORDER = ("mindmap", "flipcard", "quiz", "mini-game", "text")


def _number(value, default=0.0, low=-100.0, high=100.0):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return default
    return max(low, min(high, float(value)))


def learned_gains(options) -> dict:
    """The expected gain per tool from the dashboard's options, checked."""
    gains = {}
    if not isinstance(options, list):
        return gains
    for option in options[:10]:
        if not isinstance(option, dict):
            continue
        tool = option.get("type")
        if isinstance(tool, str) and tool in TOOLS and tool not in gains:
            gains[tool] = _number(option.get("gain"), PRIOR_GAIN)
    return gains


def long_decline(trend, per_minute, study_min) -> bool:
    return (
        trend == "declining"
        and _number(per_minute) <= DECLINE_PER_MIN
        and _number(study_min, 0.0, 0.0, 600.0) >= DECLINE_MIN_STUDY_MIN
    )


def score_tools(current, gains, kind, study_min) -> list:
    """Every tool other than the open one with its score, best first."""
    kind = study_kinds.clean_kind(kind)
    fit = KIND_FIT.get(kind, ())
    late = _number(study_min, 0.0, 0.0, 600.0) >= LATE_STUDY_MIN
    scored = []
    for tool in TOOLS:
        if tool == current:
            continue
        score = gains.get(tool, PRIOR_GAIN)
        if tool in fit:
            score += KIND_BONUS[fit.index(tool)]
        if late:
            score += LATE_BONUS.get(tool, 0.0)
        scored.append((tool, round(score, 2)))
    scored.sort(key=lambda pair: (-pair[1], TIE_ORDER.index(pair[0])))
    return scored


def choose(current, options=None, kind=None, trend=None, per_minute=None, study_min=None, suggested=None) -> dict:
    """What to offer: {"break": True, ...} or {"tool": <content type>, ...}.

    An older dashboard sends only suggested_type, which is then treated as
    the tool that helped most so far.
    """
    current = current if current in TOOLS else "text"
    if long_decline(trend, per_minute, study_min):
        return {"break": True, "study_min": int(_number(study_min, 0.0, 0.0, 600.0))}
    gains = learned_gains(options)
    if not gains and isinstance(suggested, str) and suggested in TOOLS and suggested != current:
        gains = {suggested: PRIOR_GAIN + max(KIND_BONUS) + max(LATE_BONUS.values()) + 1}
    ranked = score_tools(current, gains, kind, study_min)
    return {"tool": ranked[0][0], "scores": dict(ranked)}
