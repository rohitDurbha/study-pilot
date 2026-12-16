"""Key ideas and visuals for a section, checked before they are stored.

The upload call may add a key ideas card, a Mermaid diagram or a chart to a
section. All of it is model output (or comes back from a browser's copy of a
document), so only known fields of a known shape are kept. A visual that
cannot be drawn becomes its own description, and one without a description is
dropped. The dashboard draws what is left and falls back to the same
description when Mermaid still refuses a diagram.
"""

from __future__ import annotations

import re

MAX_VISUALS = 2
MAX_TERMS = 6
MAX_POINTS = 12
MAX_DIAGRAM_CHARS = 2_000
MAX_DIAGRAM_LINES = 40

INSTRUCTIONS = """For each section also fill "key_ideas": "big_idea" is the main point in one sentence, "terms" holds 2 to 5 key terms with short definitions, "example" is one short worked example, and "misconception" is one common mistake and what is right instead.

"visuals" is a list of at most 1 visual, and usually empty. Add one only when it makes an idea clearer than the text does:
- a process, cycle, timeline or how concepts relate: {"type": "diagram", "title": "...", "code": "flowchart TD\\n  a[\\"Light\\"] --> b[\\"ATP\\"]", "text": "what it shows, in one or two sentences"}. The code is Mermaid starting with flowchart, sequenceDiagram, stateDiagram-v2 or timeline, at most 12 nodes, labels in double quotes, no colors, styles or links.
- numbers the text itself gives: {"type": "chart", "chart": "bar", "title": "...", "unit": "%", "data": [{"label": "...", "value": 12}], "text": "what it shows"}. "chart" is bar, or line for change over time. Use only numbers written in the text.
Write comparisons as a Markdown table in "content" instead."""


def _text(value, limit: int) -> str:
    return value.strip()[:limit].strip() if isinstance(value, str) else ""


def clean_key_ideas(value) -> dict | None:
    """The key ideas card, or None when there is no big idea to show."""
    if not isinstance(value, dict):
        return None
    big_idea = _text(value.get("big_idea"), 400)
    if not big_idea:
        return None
    terms = []
    for item in value.get("terms") if isinstance(value.get("terms"), list) else []:
        term = _text(item.get("term"), 80) if isinstance(item, dict) else ""
        definition = _text(item.get("definition"), 300) if term else ""
        if definition:
            terms.append({"term": term, "definition": definition})
    return {
        "big_idea": big_idea,
        "terms": terms[:MAX_TERMS],
        "example": _text(value.get("example"), 1_500),
        "misconception": _text(value.get("misconception"), 500),
    }


_HEADER = re.compile(r"^(?:(?:flowchart|graph)(?:[ \t]+(?:TB|TD|BT|LR|RL))?|sequenceDiagram|stateDiagram-v2|timeline)[ \t]*;?$")
# Anything that loads, links, runs or restyles. Mermaid's strict mode blocks
# scripts as well, and this keeps such diagrams out of the database.
_FORBIDDEN = re.compile(
    r"%%\{|^\s*---|^\s*(?:click|links?|callback)\b|javascript:|data:\w+/|https?://|@\{|<(?!br\s*/?>|[-=.<]|-)/?[a-z!]",
    re.IGNORECASE | re.MULTILINE,
)
_STYLE_LINE = re.compile(r"^\s*(?:style|classDef|linkStyle|class)\s")
_FENCE = re.compile(r"^```(?:mermaid)?\s*\n|\n?```\s*$")
# An unquoted label holding characters Mermaid reads as syntax.
_BARE_LABEL = re.compile(r'(?<=\w)\[([^\[\]"|]*[(){}:;,/<>&#][^\[\]"|]*)\]')


def clean_diagram(code) -> str:
    """Mermaid code that is safe to store and likely to draw, or an empty string."""
    if not isinstance(code, str):
        return ""
    code = _FENCE.sub("", code.strip()).replace("\r\n", "\n").strip()
    if not code or len(code) > MAX_DIAGRAM_CHARS or _FORBIDDEN.search(code):
        return ""
    lines = [line.rstrip() for line in code.split("\n") if line.strip() and not _STYLE_LINE.match(line)]
    if not 2 <= len(lines) <= MAX_DIAGRAM_LINES or not _HEADER.match(lines[0].strip()):
        return ""
    if lines[0].startswith(("flowchart", "graph")):
        lines = [lines[0]] + [_BARE_LABEL.sub(lambda m: f'["{m.group(1).strip()}"]', line) for line in lines[1:]]
        body = "\n".join(lines[1:])
        if body.count('"') % 2 or body.count("[") != body.count("]"):
            return ""
    return "\n".join(lines)


def _numbers(source: str) -> set[float]:
    found = set()
    for match in re.findall(r"\d[\d,]*(?:\.\d+)?", source):
        try:
            found.add(float(match.replace(",", "")))
        except ValueError:
            continue
    return found


def _chart(visual: dict, source: str | None) -> dict | None:
    points = visual.get("data")
    if not isinstance(points, list) or not 2 <= len(points) <= MAX_POINTS:
        return None
    known = _numbers(source) if source is not None else None
    data = []
    for point in points:
        label = point.get("label") if isinstance(point, dict) else None
        value = point.get("value") if isinstance(point, dict) else None
        if isinstance(label, (int, float)) and not isinstance(label, bool):
            label = str(label)
        label = _text(label, 40)
        if not label or isinstance(value, bool) or not isinstance(value, (int, float)) or not abs(value) < 1e15:
            return None
        # A chart must not show numbers the material never gave.
        if known is not None and abs(float(value)) not in known:
            return None
        data.append({"label": label, "value": value})
    return {
        "chart": "line" if visual.get("chart") == "line" else "bar",
        "unit": _text(visual.get("unit"), 20),
        "data": data,
    }


def clean_visuals(value, source: str | None = None) -> list[dict]:
    """The visuals that can be drawn, and the descriptions of those that cannot.

    source is the text the section was made from. When it is given, a chart
    holding a number that is not in it falls back to nothing, because its
    description would repeat the invented number.
    """
    visuals = []
    for visual in value if isinstance(value, list) else []:
        if not isinstance(visual, dict):
            continue
        base = {"title": _text(visual.get("title"), 120), "text": _text(visual.get("text"), 600)}
        kind = visual.get("type")
        if kind == "diagram" and (code := clean_diagram(visual.get("code"))):
            visuals.append({"type": "diagram", **base, "code": code})
        elif kind == "chart":
            if chart := _chart(visual, source):
                visuals.append({"type": "chart", **base, **chart})
        elif kind in ("diagram", "text") and base["text"]:
            visuals.append({"type": "text", **base})
        if len(visuals) >= MAX_VISUALS:
            break
    return visuals


_MERMAID_BLOCK = re.compile(r"```mermaid[ \t]*\n(.*?)(?:\n```|\Z)", re.DOTALL)


def clean_answer(text: str) -> str:
    """Check the diagrams inside a chat answer, leaving out any that cannot be drawn."""
    def check(match):
        code = clean_diagram(match.group(1))
        return f"```mermaid\n{code}\n```" if code else "*(A diagram was left out because it could not be drawn.)*"

    return _MERMAID_BLOCK.sub(check, text)
