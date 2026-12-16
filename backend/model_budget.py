"""Keep visitors to the public site from spending the whole free model allowance.

The live site is open to anyone, and every flashcard set, quiz, mind map,
game, chat reply and upload is paid for out of Rohit's free Groq and Gemini
quotas. Without a limit one visitor (or a script) could use up a day of
Groq's free tokens in a few minutes and leave every other student with 503s.

llm.generate() asks this module before each model call and tells it what the
call spent afterwards. These limits apply, each turned off by setting it to 0.

    MODEL_CALLS_PER_MINUTE_PER_CLIENT  default 6, model calls one visitor may make in 60 seconds
    MODEL_CALLS_PER_DAY_PER_CLIENT     default 40, model calls one visitor may make per UTC day
    MODEL_TOKENS_PER_DAY               default 120000, input plus output tokens all visitors may
                                       spend per UTC day on this backend instance
    GROQ_CALLS_PER_MINUTE              default 8, requests this instance sends to Groq in 60 seconds
    GROQ_CALLS_PER_DAY                 default 60, requests this instance sends to Groq per UTC day
    GROQ_TOKENS_PER_MINUTE             default 7600, prompt plus reply tokens sent to Groq in 60
                                       seconds. Groq counts the longest reply a request allows,
                                       so a call is booked at that size and corrected afterwards
    GEMINI_CALLS_PER_MINUTE            default 8, the same for Gemini
    GEMINI_CALLS_PER_DAY               default 60, the same for Gemini

Groq's rate limits page listed 10 requests a minute and 100 a day for
openai/gpt-oss-120b on 2026-12-15 (it listed 30 and 1,000 before), so requests
now run out long before tokens do. A provider whose share is used up is
skipped and the next one takes the call, and only when none is left is the
visitor refused. Google shows Gemini's free tier limits only in AI Studio, so
its numbers here are deliberately low.

Only real model calls count, so content served from the cache is free. Calls
made outside a web request (smoke_llm.py, reindex scripts) only count toward
the daily token limit.

The counts live in memory, so each Vercel function instance keeps its own.
That still caps what a single warm instance can spend, which is where a burst
of requests lands. The daily token default leaves room under Groq's 200K
tokens a day for the developer plan base limits, and Gemini picks up what
Groq refuses.

A visitor is told apart by the address Vercel puts in X-Real-IP or the first
entry of X-Forwarded-For. Those headers are only trusted on Vercel (the VERCEL
environment variable is set there), because anyone can send them to a server
that is reached directly.
"""

from __future__ import annotations

import os
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Callable, Mapping

DEFAULT_CALLS_PER_MINUTE = 6
DEFAULT_CALLS_PER_DAY = 40
DEFAULT_TOKENS_PER_DAY = 120_000
DEFAULT_PROVIDER_CALLS_PER_MINUTE = 8
DEFAULT_PROVIDER_CALLS_PER_DAY = 60
DEFAULT_GROQ_TOKENS_PER_MINUTE = 7_600

MINUTE = 60.0
DAY = 86_400.0


@dataclass(frozen=True)
class BudgetLimits:
    calls_per_minute: int = DEFAULT_CALLS_PER_MINUTE
    calls_per_day: int = DEFAULT_CALLS_PER_DAY
    tokens_per_day: int = DEFAULT_TOKENS_PER_DAY
    groq_calls_per_minute: int = DEFAULT_PROVIDER_CALLS_PER_MINUTE
    groq_calls_per_day: int = DEFAULT_PROVIDER_CALLS_PER_DAY
    groq_tokens_per_minute: int = DEFAULT_GROQ_TOKENS_PER_MINUTE
    gemini_calls_per_minute: int = DEFAULT_PROVIDER_CALLS_PER_MINUTE
    gemini_calls_per_day: int = DEFAULT_PROVIDER_CALLS_PER_DAY

    def provider(self, name: str) -> tuple[int, int]:
        """Requests this instance may send to a provider per minute and per day."""
        if name == "groq":
            return self.groq_calls_per_minute, self.groq_calls_per_day
        return self.gemini_calls_per_minute, self.gemini_calls_per_day

    def provider_tokens(self, name: str) -> int:
        """Tokens this instance may send to a provider per minute, 0 for no limit."""
        return self.groq_tokens_per_minute if name == "groq" else 0


def _limit(env: Mapping[str, str], name: str, default: int) -> int:
    value = (env.get(name) or "").strip()
    if not value:
        return default
    try:
        return max(0, int(value))
    except ValueError:
        return default


def load_limits(env: Mapping[str, str] | None = None) -> BudgetLimits:
    env = os.environ if env is None else env
    return BudgetLimits(
        calls_per_minute=_limit(env, "MODEL_CALLS_PER_MINUTE_PER_CLIENT", DEFAULT_CALLS_PER_MINUTE),
        calls_per_day=_limit(env, "MODEL_CALLS_PER_DAY_PER_CLIENT", DEFAULT_CALLS_PER_DAY),
        tokens_per_day=_limit(env, "MODEL_TOKENS_PER_DAY", DEFAULT_TOKENS_PER_DAY),
        groq_calls_per_minute=_limit(env, "GROQ_CALLS_PER_MINUTE", DEFAULT_PROVIDER_CALLS_PER_MINUTE),
        groq_calls_per_day=_limit(env, "GROQ_CALLS_PER_DAY", DEFAULT_PROVIDER_CALLS_PER_DAY),
        groq_tokens_per_minute=_limit(env, "GROQ_TOKENS_PER_MINUTE", DEFAULT_GROQ_TOKENS_PER_MINUTE),
        gemini_calls_per_minute=_limit(env, "GEMINI_CALLS_PER_MINUTE", DEFAULT_PROVIDER_CALLS_PER_MINUTE),
        gemini_calls_per_day=_limit(env, "GEMINI_CALLS_PER_DAY", DEFAULT_PROVIDER_CALLS_PER_DAY),
    )


class BudgetExceeded(Exception):
    """A model call was refused before it was made.

    reason is "client_minute", "client_day", "daily_tokens", "provider_minute",
    "provider_day" or "provider_size" (one request over a whole minute's tokens,
    which waiting does not help), and retry_after is how many whole seconds until the call would be allowed.
    """

    def __init__(self, message: str, reason: str, retry_after: int):
        super().__init__(message)
        self.reason = reason
        self.retry_after = max(1, int(retry_after))


def _seconds_to_utc_midnight(now: float) -> float:
    return DAY - (now % DAY)


class ModelBudget:
    """Counts model calls per visitor and tokens per day, in memory and thread safe."""

    def __init__(self, limits: BudgetLimits | None = None, clock: Callable[[], float] = time.time):
        self.limits = limits or load_limits()
        self._clock = clock
        self._lock = threading.Lock()
        self._day = None
        self._tokens_today = 0
        self._calls_today: dict[str, int] = {}
        self._recent: dict[str, deque] = {}
        self._provider_today: dict[str, int] = {}
        self._provider_recent: dict[str, deque] = {}
        self._provider_tokens: dict[str, deque] = {}

    def _roll_day(self, now: float) -> None:
        day = int(now // DAY)
        if day != self._day:
            self._day = day
            self._tokens_today = 0
            self._calls_today.clear()
            self._provider_today.clear()

    def check(self, client: str | None) -> None:
        """Raise BudgetExceeded when a call for this client would go over a limit, else count it."""
        limits = self.limits
        with self._lock:
            now = self._clock()
            self._roll_day(now)

            if limits.tokens_per_day and self._tokens_today >= limits.tokens_per_day:
                raise BudgetExceeded(
                    "StudyPilot has used today's share of its free model allowance. "
                    "Please come back tomorrow.",
                    "daily_tokens",
                    _seconds_to_utc_midnight(now),
                )
            if client is None:
                return

            if limits.calls_per_day and self._calls_today.get(client, 0) >= limits.calls_per_day:
                raise BudgetExceeded(
                    f"You have made {limits.calls_per_day} study model requests today, "
                    "which is the daily limit for one visitor. Please come back tomorrow.",
                    "client_day",
                    _seconds_to_utc_midnight(now),
                )

            recent = self._recent.setdefault(client, deque())
            while recent and now - recent[0] >= MINUTE:
                recent.popleft()
            if limits.calls_per_minute and len(recent) >= limits.calls_per_minute:
                wait = MINUTE - (now - recent[0])
                raise BudgetExceeded(
                    "Too many study model requests in the last minute. "
                    f"Please wait {max(1, round(wait))} seconds and try again.",
                    "client_minute",
                    wait + 0.999,
                )

            recent.append(now)
            self._calls_today[client] = self._calls_today.get(client, 0) + 1
            self._prune(now)

    def take(self, provider: str, tokens: int = 0) -> list | None:
        """Count one request to a provider, or raise BudgetExceeded when its share is used up.

        tokens is the size of the prompt plus the longest reply it allows. The
        returned booking goes to settle() once the real size is known.
        """
        per_minute, per_day = self.limits.provider(provider)
        tokens_per_minute = self.limits.provider_tokens(provider)
        with self._lock:
            now = self._clock()
            self._roll_day(now)
            if per_day and self._provider_today.get(provider, 0) >= per_day:
                raise BudgetExceeded(
                    "StudyPilot has used today's share of its free model allowance. "
                    "Please come back tomorrow.",
                    "provider_day",
                    _seconds_to_utc_midnight(now),
                )
            recent = self._provider_recent.setdefault(provider, deque())
            while recent and now - recent[0] >= MINUTE:
                recent.popleft()
            if per_minute and len(recent) >= per_minute:
                wait = MINUTE - (now - recent[0])
                raise BudgetExceeded(
                    "Many students are using the study model right now. "
                    f"Please wait {max(1, round(wait))} seconds and try again.",
                    "provider_minute",
                    wait + 0.999,
                )
            booking = None
            if tokens_per_minute and tokens:
                if tokens > tokens_per_minute:
                    raise BudgetExceeded(
                        f"The request needs about {tokens} tokens, over the {tokens_per_minute} a minute {provider} allows.",
                        "provider_size",
                        1,
                    )
                booked = self._provider_tokens.setdefault(provider, deque())
                while booked and now - booked[0][0] >= MINUTE:
                    booked.popleft()
                over = sum(size for _, size in booked) + tokens - tokens_per_minute
                if over > 0:
                    # Wait until enough of the oldest calls leave the minute.
                    wait = MINUTE
                    for at, size in booked:
                        over -= size
                        if over <= 0:
                            wait = MINUTE - (now - at)
                            break
                    raise BudgetExceeded(
                        "Many students are using the study model right now. "
                        f"Please wait {max(1, round(wait))} seconds and try again.",
                        "provider_minute",
                        wait + 0.999,
                    )
                booking = [now, tokens]
                booked.append(booking)
            recent.append(now)
            self._provider_today[provider] = self._provider_today.get(provider, 0) + 1
            return booking

    def settle(self, booking: list | None, tokens: int) -> None:
        """Replace a booking's estimate with the tokens the call really used."""
        if booking is not None:
            with self._lock:
                booking[1] = max(0, int(tokens))

    def spend(self, tokens: int) -> None:
        """Add the input and output tokens a finished call used to today's total."""
        with self._lock:
            self._roll_day(self._clock())
            self._tokens_today += max(0, int(tokens))

    def tokens_today(self) -> int:
        with self._lock:
            self._roll_day(self._clock())
            return self._tokens_today

    def _prune(self, now: float) -> None:
        """Drop visitors with no call in the last minute once the table grows, so memory stays small."""
        if len(self._recent) <= 1000:
            return
        for client in [c for c, q in self._recent.items() if not q or now - q[-1] >= MINUTE]:
            del self._recent[client]


def client_id(headers: Mapping[str, str], remote_addr: str | None, env: Mapping[str, str] | None = None) -> str:
    """Name the visitor behind a request, trusting proxy headers only on Vercel."""
    env = os.environ if env is None else env
    if env.get("VERCEL"):
        real_ip = (headers.get("X-Real-IP") or "").strip()
        if real_ip:
            return real_ip
        forwarded = (headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        if forwarded:
            return forwarded
    return remote_addr or "unknown"


_budget: ModelBudget | None = None
_budget_lock = threading.Lock()


def get_budget() -> ModelBudget:
    """The budget shared by every request this process serves."""
    global _budget
    with _budget_lock:
        if _budget is None:
            _budget = ModelBudget()
        return _budget


def reset_budget(budget: ModelBudget | None = None) -> None:
    """Replace the shared budget, for tests."""
    global _budget
    with _budget_lock:
        _budget = budget


def current_client() -> str | None:
    """The visitor of the current Flask request, or None outside a request."""
    try:
        from flask import has_request_context, request
    except ImportError:  # pragma: no cover - flask is always installed with the backend
        return None
    if not has_request_context():
        return None
    return client_id(request.headers, request.remote_addr)
