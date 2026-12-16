"""Split a long document into parts that each fit one model request.

Groq's free tier takes 8,000 tokens a minute, prompt and reply together, so a
whole chapter never fits one request. A part is at most PART_CHARS characters
(about 1,600 tokens) for a normal document. A longer one gets larger parts
rather than more of them, because the free tiers allow few requests a day, and
those larger parts are taken by Gemini. Text past MAX_PARTS of the largest
size is left out, and the caller says so in the last section.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

PART_CHARS = 6_500
MAX_PART_CHARS = 20_000
MAX_PARTS = 6
# A last part shorter than this joins the one before it, which saves a request.
MIN_PART_CHARS = 800

_FENCE = re.compile(r"^\s*(```|~~~)")
_HEADING = re.compile(r"^#{1,6}\s+\S")


@dataclass(frozen=True)
class Parts:
    parts: list[str]
    total_chars: int
    kept_chars: int

    @property
    def cut_percent(self) -> int:
        """Share of the document that was left out, at least 1 when anything was."""
        missing = self.total_chars - self.kept_chars
        return max(1, round(100 * missing / self.total_chars)) if missing > 0 else 0


def blocks(text: str) -> list[str]:
    """Paragraphs, lists, tables and whole code fences, in order."""
    found: list[str] = []
    current: list[str] = []
    fence = ""
    for line in text.splitlines():
        marker = _FENCE.match(line)
        if fence:
            current.append(line)
            if marker and marker.group(1) == fence:
                fence = ""
            continue
        if marker:
            fence = marker.group(1)
        if not line.strip():
            if current:
                found.append("\n".join(current))
                current = []
            continue
        current.append(line)
    if current:
        found.append("\n".join(current))
    return found


def _pieces(block: str, limit: int) -> list[str]:
    """Cut a block that alone is over the limit, at a line or word end when there is one."""
    pieces = []
    while len(block) > limit:
        cut = max(block.rfind("\n", 1, limit), block.rfind(". ", 1, limit) + 1)
        if cut < limit // 2:
            cut = block.rfind(" ", 1, limit)
        if cut < limit // 2:
            cut = limit
        pieces.append(block[:cut])
        block = block[cut:].lstrip()
    return pieces + [block] if block else pieces


def pack(text: str, limit: int) -> list[str]:
    """Group blocks into parts of at most limit characters.

    A part that is at least half full ends before a heading when the section
    under it would not fit, so a topic stays together where it can.
    """
    items = [piece for block in blocks(text) for piece in _pieces(block, limit)]
    # Characters from each heading to the next, to tell whether a topic fits.
    topic = [0] * len(items)
    running = 0
    for i in range(len(items) - 1, -1, -1):
        running += len(items[i]) + 2
        topic[i] = running
        if _HEADING.match(items[i]):
            running = 0

    parts: list[str] = []
    current = ""
    for item, topic_chars in zip(items, topic):
        joined = f"{current}\n\n{item}" if current else item
        starts_topic = _HEADING.match(item) and len(current) >= limit // 2
        if current and (len(joined) > limit or (starts_topic and len(current) + topic_chars > limit)):
            parts.append(current)
            current = item
        else:
            current = joined
    if current:
        parts.append(current)
    if len(parts) > 1 and len(parts[-1]) < MIN_PART_CHARS and len(parts[-2]) + len(parts[-1]) + 2 <= limit * 1.1:
        last = parts.pop()
        parts[-1] = f"{parts[-1]}\n\n{last}"
    return parts


def split(text: str) -> Parts:
    """Split a document, growing the parts before leaving anything out."""
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "").strip()
    limit = PART_CHARS
    parts = pack(text, limit)
    while len(parts) > MAX_PARTS and limit < MAX_PART_CHARS:
        limit = min(MAX_PART_CHARS, limit + 2_000)
        parts = pack(text, limit)
    total = sum(len(p) for p in parts)
    kept = parts[:MAX_PARTS]
    return Parts(kept, total, sum(len(p) for p in kept))


def halves(text: str) -> list[str]:
    """The same text as two smaller parts, for a reply that did not fit."""
    pieces = pack(text, max(1_000, len(text) * 6 // 10))
    return pieces if len(pieces) > 1 else [text]
