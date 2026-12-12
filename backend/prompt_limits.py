"""Keep every model prompt small enough for the free tiers.

Groq's free tier allows about 8,000 tokens a minute for the default model, so
one request must stay well under that, prompt and reply together. Text from a
visitor (a pasted section, a chat message, a long chat history) used to reach
the prompt untrimmed, so a long chat or one large request was refused by Groq
and then spent Gemini's daily allowance instead.

A token is roughly four characters of English, so the default caps keep a
study prompt near 3,000 input tokens and a chat prompt near 3,500. Each cap is
read from an environment variable.
"""

import os

DEFAULT_STUDY_TEXT_CHARS = 12000
DEFAULT_CHAT_MESSAGE_CHARS = 2000
DEFAULT_CHAT_HISTORY_CHARS = 6000
DEFAULT_CHAT_HISTORY_TURNS = 12
TITLE_CHARS = 200
LIST_ITEMS = 15
LIST_ITEM_CHARS = 80


def _limit(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, default))
    except ValueError:
        return default
    return value if value > 0 else default


def study_text_chars() -> int:
    return _limit("MODEL_STUDY_TEXT_CHARS", DEFAULT_STUDY_TEXT_CHARS)


def chat_message_chars() -> int:
    return _limit("MODEL_CHAT_MESSAGE_CHARS", DEFAULT_CHAT_MESSAGE_CHARS)


def chat_history_chars() -> int:
    return _limit("MODEL_CHAT_HISTORY_CHARS", DEFAULT_CHAT_HISTORY_CHARS)


def chat_history_turns() -> int:
    return _limit("MODEL_CHAT_HISTORY_TURNS", DEFAULT_CHAT_HISTORY_TURNS)


def clip(value, limit: int) -> str:
    """Return the value as text, cut to at most limit characters."""
    if value is None:
        return ""
    text = value if isinstance(value, str) else str(value)
    return text[:limit]


def recent_turns(turns: list) -> list:
    """Keep the newest chat turns that fit the history caps, oldest first.

    A turn that alone is longer than the character cap is cut rather than
    dropped when it is the newest one, so the agent still sees the last
    exchange.
    """
    budget = chat_history_chars()
    kept = []
    for turn in reversed(turns[-chat_history_turns():]):
        content = turn["content"]
        if len(content) > budget:
            if not kept:
                kept.append({**turn, "content": content[-budget:]})
            break
        kept.append(turn)
        budget -= len(content)
    kept.reverse()
    return kept


def names(items, key: str = "name") -> list:
    """Short names from a list the browser sent, skipping anything malformed."""
    result = []
    if not isinstance(items, list):
        return result
    for item in items:
        value = item.get(key) if isinstance(item, dict) else item
        if isinstance(value, str) and value.strip():
            result.append(value.strip()[:LIST_ITEM_CHARS])
        if len(result) >= LIST_ITEMS:
            break
    return result


def number(value, default, low, high):
    """A number from the browser, clamped to a range, or the default."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return default
    if value != value:  # NaN
        return default
    return max(low, min(high, value))
