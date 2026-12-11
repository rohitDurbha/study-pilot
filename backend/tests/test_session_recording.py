"""Tests for what the dashboard sends while a study session runs.

The site is public, so the focus and distraction routes check what they are
given instead of storing whatever arrives, and ending a session twice (the
End session button and the page closing) keeps the first report.
"""

from datetime import datetime, timedelta

import pytest
from sqlalchemy.orm import sessionmaker

import database
import main
from conftest import fresh_engine
from routes.sessions import MAX_DISTRACTION_SEC, MAX_EVENTS_PER_BATCH


@pytest.fixture
def client():
    main.app.config["TESTING"] = True
    with main.app.test_client() as test_client:
        yield test_client


@pytest.fixture
def db_session(monkeypatch):
    engine = fresh_engine()
    Session = sessionmaker(bind=engine)
    monkeypatch.setattr(database, "SessionLocal", Session)
    yield Session
    engine.dispose()


def start_session(client, db_session, minutes_ago=10):
    db = db_session()
    db.add(database.Document(id="doc-1", filename="note.md", summary="s"))
    db.commit()
    db.close()
    session_id = client.post("/api/sessions", json={"document_id": "doc-1"}).get_json()["id"]
    db = db_session()
    db.get(database.StudySession, session_id).started_at = datetime.utcnow() - timedelta(minutes=minutes_ago)
    db.commit()
    db.close()
    return session_id


def stored(db_session, model):
    db = db_session()
    rows = db.query(model).all()
    db.close()
    return rows


def test_focus_readings_are_checked_before_they_are_stored(client, db_session):
    session_id = start_session(client, db_session)

    reply = client.post(f"/api/sessions/{session_id}/focus", json={"events": [
        {"score": 72.5, "contentType": "quiz", "sectionId": "doc-1-section-2"},
        {"score": 140, "contentType": "text"},
        {"score": -5, "contentType": "mindmap"},
        {"score": "high", "contentType": "text"},
        {"score": True, "contentType": "text"},
        {"score": 50, "contentType": "<script>"},
        "not an event",
    ]})

    assert reply.status_code == 200
    assert reply.get_json() == {"recorded": 4, "switches": 0}
    rows = sorted(stored(db_session, database.FocusEvent), key=lambda r: r.id)
    assert [r.focus_score for r in rows] == [72.5, 100, 0, 50]
    assert [r.content_type for r in rows] == ["quiz", "text", "mindmap", "text"]
    assert rows[0].section_id == "doc-1-section-2"


def test_a_batch_that_is_too_large_is_refused(client, db_session):
    session_id = start_session(client, db_session)

    reply = client.post(
        f"/api/sessions/{session_id}/focus",
        json={"events": [{"score": 50}] * (MAX_EVENTS_PER_BATCH + 1)},
    )

    assert reply.status_code == 400
    assert reply.get_json()["reason"] == "too_many_events"
    assert stored(db_session, database.FocusEvent) == []


def test_content_switches_are_stored_and_counted_in_the_report(client, db_session):
    session_id = start_session(client, db_session)

    reply = client.post(f"/api/sessions/{session_id}/focus", json={
        "events": [{"score": 80, "contentType": "text"}],
        "switches": [
            {"from": "text", "to": "quiz", "focus": 64},
            {"from": "quiz", "to": "flipcard"},
            {"from": "quiz", "to": "quiz"},
            {"from": "text", "to": "spreadsheet"},
        ],
    })

    assert reply.get_json() == {"recorded": 1, "switches": 2}
    switches = sorted(stored(db_session, database.ContentTransition), key=lambda r: r.id)
    assert [(s.from_type, s.to_type) for s in switches] == [("text", "quiz"), ("quiz", "flipcard")]
    assert switches[0].focus_before == 64
    assert client.post(f"/api/sessions/{session_id}/end").get_json()["content_switches"] == 2


def test_a_distraction_needs_a_sensible_length(client, db_session):
    session_id = start_session(client, db_session)

    assert client.post(f"/api/sessions/{session_id}/distraction", json={"duration_sec": "long"}).status_code == 400
    assert client.post(f"/api/sessions/{session_id}/distraction", json={"duration_sec": -3}).status_code == 400
    assert client.post(f"/api/sessions/{session_id}/distraction", json={}).status_code == 400
    assert client.post(f"/api/sessions/{session_id}/distraction", json={"duration_sec": 10**9}).status_code == 200

    rows = stored(db_session, database.DistractionEvent)
    assert [r.duration_sec for r in rows] == [MAX_DISTRACTION_SEC]


def test_ending_a_session_twice_keeps_the_first_report(client, db_session):
    session_id = start_session(client, db_session, minutes_ago=10)
    client.post(f"/api/sessions/{session_id}/focus", json={"events": [{"score": 90}]})

    first = client.post(f"/api/sessions/{session_id}/end").get_json()
    db = db_session()
    db.get(database.StudySession, session_id).started_at = datetime.utcnow() - timedelta(hours=5)
    db.commit()
    db.close()
    client.post(f"/api/sessions/{session_id}/focus", json={"events": [{"score": 10}]})
    second = client.post(f"/api/sessions/{session_id}/end")

    assert second.status_code == 200
    assert second.get_json() == first
    assert 9.9 <= first["total_duration_min"] <= 10.1


def test_readings_for_an_ended_session_are_not_stored(client, db_session):
    session_id = start_session(client, db_session)
    client.post(f"/api/sessions/{session_id}/end")

    focus = client.post(f"/api/sessions/{session_id}/focus", json={"events": [{"score": 90}]})
    distraction = client.post(f"/api/sessions/{session_id}/distraction", json={"duration_sec": 5})

    assert focus.status_code == distraction.status_code == 409
    assert focus.get_json()["reason"] == "session_ended"
    assert stored(db_session, database.FocusEvent) == []


def test_ending_a_session_without_a_body_works_for_page_close_beacons(client, db_session):
    session_id = start_session(client, db_session)

    reply = client.post(f"/api/sessions/{session_id}/end", data="", content_type="text/plain")

    assert reply.status_code == 200
    assert reply.get_json()["total_duration_min"] > 0
