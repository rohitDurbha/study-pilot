"""Tests for model_budget.py and the 429 the routes send when a model call is refused."""

import json

import pytest

import llm
import main
import model_budget
from model_budget import BudgetExceeded, BudgetLimits, ModelBudget
from test_llm import BOTH, FakeSession, gemini_ok, groq_ok


class Clock:
    def __init__(self, now=1_000_000.0):
        self.now = now

    def __call__(self):
        return self.now


def test_limits_default_and_read_from_the_environment():
    assert model_budget.load_limits({}) == BudgetLimits(6, 40, 120_000, 8, 60, 7_600, 8, 60)
    limits = model_budget.load_limits({
        "MODEL_CALLS_PER_MINUTE_PER_CLIENT": "3",
        "MODEL_CALLS_PER_DAY_PER_CLIENT": "0",
        "MODEL_TOKENS_PER_DAY": "oops",
        "GROQ_CALLS_PER_DAY": "500",
    })
    assert limits == BudgetLimits(3, 0, 120_000, groq_calls_per_day=500)


def test_a_visitor_is_held_to_the_per_minute_limit_and_others_are_not():
    clock = Clock()
    budget = ModelBudget(BudgetLimits(calls_per_minute=2, calls_per_day=0, tokens_per_day=0), clock)
    budget.check("1.1.1.1")
    clock.now += 10
    budget.check("1.1.1.1")

    with pytest.raises(BudgetExceeded) as refused:
        budget.check("1.1.1.1")
    assert refused.value.reason == "client_minute"
    assert refused.value.retry_after == 50

    budget.check("2.2.2.2")
    clock.now += 50
    budget.check("1.1.1.1")


def test_the_daily_visitor_limit_resets_at_utc_midnight():
    clock = Clock(5 * 86_400 + 86_000)
    budget = ModelBudget(BudgetLimits(calls_per_minute=0, calls_per_day=1, tokens_per_day=0), clock)
    budget.check("1.1.1.1")
    with pytest.raises(BudgetExceeded) as refused:
        budget.check("1.1.1.1")
    assert refused.value.reason == "client_day"
    assert refused.value.retry_after == 400

    clock.now += 400
    budget.check("1.1.1.1")


def test_daily_tokens_stop_every_caller_including_scripts():
    clock = Clock()
    budget = ModelBudget(BudgetLimits(calls_per_minute=0, calls_per_day=0, tokens_per_day=100), clock)
    budget.check(None)
    budget.spend(60)
    budget.check("1.1.1.1")
    budget.spend(40)
    assert budget.tokens_today() == 100

    for client in (None, "3.3.3.3"):
        with pytest.raises(BudgetExceeded) as refused:
            budget.check(client)
        assert refused.value.reason == "daily_tokens"

    clock.now += 86_400
    budget.check(None)


def test_zero_turns_every_limit_off():
    budget = ModelBudget(BudgetLimits(0, 0, 0), Clock())
    for _ in range(500):
        budget.check("1.1.1.1")
        budget.spend(10_000)


def test_proxy_headers_are_only_trusted_on_vercel():
    headers = {"X-Real-IP": "9.9.9.9", "X-Forwarded-For": "8.8.8.8, 10.0.0.1"}
    assert model_budget.client_id(headers, "10.0.0.1", {"VERCEL": "1"}) == "9.9.9.9"
    assert model_budget.client_id({"X-Forwarded-For": "8.8.8.8, 10.0.0.1"}, "10.0.0.1", {"VERCEL": "1"}) == "8.8.8.8"
    assert model_budget.client_id(headers, "10.0.0.1", {}) == "10.0.0.1"
    assert model_budget.client_id({}, None, {}) == "unknown"


def test_generate_counts_tokens_and_refuses_without_asking_a_provider():
    model_budget.reset_budget(ModelBudget(BudgetLimits(0, 0, tokens_per_day=20)))
    session = FakeSession(groq=[groq_ok(prompt_tokens=11, completion_tokens=9)])
    llm.generate("hi", config=BOTH, session=session)
    assert model_budget.get_budget().tokens_today() == 20

    with pytest.raises(llm.RateLimited) as refused:
        llm.generate("again", config=BOTH, session=session)
    assert refused.value.reason == "daily_tokens"
    assert isinstance(refused.value, llm.LLMError)
    assert len(session.calls) == 1


def test_a_provider_share_resets_after_a_minute_and_at_utc_midnight():
    clock = Clock(86_400 * 10)
    budget = ModelBudget(BudgetLimits(groq_calls_per_minute=1, groq_calls_per_day=2), clock)
    budget.take("groq")
    with pytest.raises(BudgetExceeded) as refused:
        budget.take("groq")
    assert refused.value.reason == "provider_minute"
    budget.take("gemini")  # counted on its own

    clock.now += 60
    budget.take("groq")
    clock.now += 60
    with pytest.raises(BudgetExceeded) as refused:
        budget.take("groq")
    assert refused.value.reason == "provider_day"
    clock.now += 86_400
    budget.take("groq")


def test_groq_calls_are_booked_by_the_tokens_they_may_use():
    clock = Clock()
    budget = ModelBudget(BudgetLimits(groq_tokens_per_minute=7_000), clock)
    first = budget.take("groq", 5_000)
    with pytest.raises(BudgetExceeded) as refused:
        budget.take("groq", 3_000)
    assert (refused.value.reason, refused.value.retry_after) == ("provider_minute", 60)

    # The call used less than it might have, so the next one fits.
    budget.settle(first, 1_200)
    clock.now += 10
    budget.take("groq", 3_000)
    with pytest.raises(BudgetExceeded) as refused:
        budget.take("groq", 4_000)
    assert refused.value.retry_after == 50
    clock.now += 50
    budget.take("groq", 4_000)

    with pytest.raises(BudgetExceeded) as refused:
        budget.take("groq", 7_001)
    assert refused.value.reason == "provider_size"
    budget.take("gemini", 90_000)


def test_a_request_too_large_for_groq_goes_to_gemini_without_asking_groq():
    session = FakeSession(gemini=[gemini_ok("from gemini")])
    model_budget.reset_budget(ModelBudget(BudgetLimits()))
    reply = llm.generate("x" * 40_000, max_tokens=4_096, config=BOTH, session=session)
    assert reply.provider == "gemini"
    only_groq = llm.LLMConfig(groq_api_key="gk")
    with pytest.raises(llm.LLMError) as failed:
        llm.generate("x" * 40_000, max_tokens=4_096, config=only_groq, session=FakeSession([]))
    assert not isinstance(failed.value, llm.RateLimited)


def test_generate_moves_to_gemini_once_groqs_share_is_used_and_then_refuses():
    model_budget.reset_budget(ModelBudget(BudgetLimits(groq_calls_per_day=1, gemini_calls_per_day=1)))
    session = FakeSession(groq=[groq_ok()], gemini=[gemini_ok()])

    used = [llm.generate("hi", config=BOTH, session=session).provider for _ in range(2)]
    assert used == ["groq", "gemini"]

    with pytest.raises(llm.RateLimited) as refused:
        llm.generate("hi", config=BOTH, session=session)
    assert refused.value.reason == "provider_day"
    assert len(session.calls) == 2


@pytest.fixture
def client(monkeypatch):
    """A test client whose model calls go through the real llm.generate to a fake Groq."""
    real_generate = llm.generate

    def generate(prompt=None, **kwargs):
        kwargs.setdefault("config", BOTH)
        kwargs.setdefault("session", FakeSession(groq=[groq_ok(json.dumps([{"front": "Q", "back": "A"}]))]))
        return real_generate(prompt, **kwargs)

    monkeypatch.setattr(llm, "generate", generate)
    main.app.config["TESTING"] = True
    with main.app.test_client() as test_client:
        yield test_client


def test_routes_answer_429_with_retry_after_once_a_visitor_is_over_the_limit(client):
    model_budget.reset_budget(ModelBudget(BudgetLimits(calls_per_minute=1, calls_per_day=0, tokens_per_day=0)))

    first = client.post("/generate-flashcards", json={"text": "Water and ice"})
    assert first.status_code == 200

    second = client.post("/generate-flashcards", json={"text": "Water and ice"})
    assert second.status_code == 429
    body = second.get_json()
    assert body["reason"] == "rate_limited"
    assert body["limit"] == "client_minute"
    assert "wait" in body["error"]
    assert 1 <= int(second.headers["Retry-After"]) <= 60

    other = client.post(
        "/generate-flashcards", json={"text": "Water and ice"}, environ_base={"REMOTE_ADDR": "10.1.2.3"}
    )
    assert other.status_code == 200


def test_the_429_is_readable_by_the_site_across_origins(client):
    model_budget.reset_budget(ModelBudget(BudgetLimits(0, 0, tokens_per_day=1)))
    model_budget.get_budget().spend(1)

    resp = client.post(
        "/api/agent/chat",
        json={"message": "What is density?", "context": {}},
        headers={"Origin": "http://localhost:3000"},
    )
    assert resp.status_code == 429
    assert resp.get_json()["limit"] == "daily_tokens"
    assert resp.headers["Access-Control-Allow-Origin"] == "http://localhost:3000"


def test_an_evaluation_run_stops_with_429_instead_of_scoring_refusals(client, monkeypatch):
    import eval_harness

    def refuse(*_args, **_kwargs):
        raise llm.RateLimited("slow down", "client_minute", 30)

    monkeypatch.setattr(eval_harness, "generate_test_set", refuse)
    resp = client.post("/api/eval/generate-tests/doc-1")
    assert resp.status_code == 429
    assert resp.headers["Retry-After"] == "30"
