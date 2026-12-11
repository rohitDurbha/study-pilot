"""Study session routes.

These routes start and end a study session, record focus scores and
distractions while it runs, and report the analytics worked out at the end.
"""

import logging
import uuid
from datetime import datetime

from flask import Blueprint, jsonify

import database
from database import ContentTransition, DistractionEvent, FocusEvent, StudySession
from routes.common import json_body, row_exists

sessions_bp = Blueprint("sessions", __name__)

# The dashboard sends a focus reading every 15 seconds and a batch every
# minute or so, so a real batch holds a handful. The cap keeps one request
# from filling the database on the public site.
MAX_EVENTS_PER_BATCH = 120
# A distraction is a stretch away from the screen. Anything past six hours is
# a tab left open overnight, so it counts as six hours.
MAX_DISTRACTION_SEC = 6 * 60 * 60
CONTENT_TYPES = {"text", "flipcard", "quiz", "mindmap", "mini-game"}


def _number(value):
    """The value as a float, or None when it is not a real number."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or value in (float("inf"), float("-inf")):
        return None
    return float(value)


def _content_type(value, default=None):
    return value if value in CONTENT_TYPES else default


def _section_id(value):
    return value[:200] if isinstance(value, str) and value else None


def _open_session(db, session_id):
    """The session and an error reply, one of them None."""
    session = db.get(StudySession, session_id)
    if not session:
        return None, (jsonify({"error": "Session not found", "reason": "session_not_found"}), 404)
    if session.ended_at is not None:
        return None, (jsonify({"error": "This study session has ended", "reason": "session_ended"}), 409)
    return session, None


@sessions_bp.route("/api/sessions/latest", methods=["GET"])
def get_latest_session():
    """Get the most recent active session."""
    db = database.SessionLocal()
    session = db.query(StudySession).order_by(StudySession.started_at.desc()).first()
    db.close()

    if not session:
        return jsonify({"found": False}), 200

    return jsonify({
        "found": True,
        "id": session.id,
        "document_id": session.document_id,
        "started_at": session.started_at.isoformat() if session.started_at else None,
        "distraction_count": session.distraction_count or 0,
    })


@sessions_bp.route("/api/sessions", methods=["POST"])
def create_session():
    """Start a new study session."""
    data = json_body()
    try:
        session_id = f"session-{uuid.uuid4()}"
        document_id = data.get("document_id")

        db = database.SessionLocal()
        if document_id and not row_exists(db, database.Document, document_id):
            db.close()
            return jsonify({"error": "Document not found", "reason": "document_not_found"}), 404
        session = StudySession(
            id=session_id,
            document_id=document_id,
            started_at=datetime.utcnow(),
        )
        db.add(session)
        db.commit()
        db.close()

        return jsonify({"id": session_id})

    except Exception as e:
        logging.exception("Error creating session")
        return jsonify({"error": str(e)}), 500


@sessions_bp.route("/api/sessions/<session_id>/focus", methods=["POST"])
def record_focus_events(session_id):
    """Record a batch of focus readings and the content switches since the last batch.

    A reading is a score from 0 to 100 (clamped) with the content type it was
    taken on. Readings without a numeric score and switches between unknown
    or identical types are skipped, so only what the report can use is kept.
    """
    data = json_body()
    events = data.get("events", [])
    switches = data.get("switches", [])
    if not isinstance(events, list) or not isinstance(switches, list):
        return jsonify({"error": "events and switches must be lists"}), 400
    if len(events) + len(switches) > MAX_EVENTS_PER_BATCH:
        return jsonify({
            "error": f"Send at most {MAX_EVENTS_PER_BATCH} readings and switches at a time",
            "reason": "too_many_events",
        }), 400
    db = database.SessionLocal()
    try:
        _, error = _open_session(db, session_id)
        if error:
            return error
        now = datetime.utcnow()
        recorded = 0
        for event in events:
            if not isinstance(event, dict):
                continue
            score = _number(event.get("score"))
            if score is None:
                continue
            db.add(FocusEvent(
                session_id=session_id,
                focus_score=min(max(score, 0.0), 100.0),
                content_type=_content_type(event.get("contentType"), "text"),
                section_id=_section_id(event.get("sectionId")),
                timestamp=now,
            ))
            recorded += 1
        stored_switches = 0
        for switch in switches:
            if not isinstance(switch, dict):
                continue
            from_type = _content_type(switch.get("from"))
            to_type = _content_type(switch.get("to"))
            if not from_type or not to_type or from_type == to_type:
                continue
            focus = _number(switch.get("focus"))
            db.add(ContentTransition(
                session_id=session_id,
                from_type=from_type,
                to_type=to_type,
                reason="student",
                focus_before=None if focus is None else min(max(focus, 0.0), 100.0),
                timestamp=now,
            ))
            stored_switches += 1
        db.commit()
        return jsonify({"recorded": recorded, "switches": stored_switches})

    except Exception as e:
        logging.exception("Error recording focus events")
        return jsonify({"error": str(e)}), 500
    finally:
        db.close()


@sessions_bp.route("/api/sessions/<session_id>/distraction", methods=["POST"])
def record_distraction(session_id):
    """Record a stretch away from the screen, `duration_sec` seconds long."""
    data = json_body()
    duration = _number(data.get("duration_sec"))
    if duration is None or duration < 0:
        return jsonify({"error": "duration_sec must be a number of seconds", "reason": "bad_duration"}), 400
    db = database.SessionLocal()
    try:
        session, error = _open_session(db, session_id)
        if error:
            return error
        db.add(DistractionEvent(
            session_id=session_id,
            started_at=datetime.utcnow(),
            duration_sec=min(duration, MAX_DISTRACTION_SEC),
        ))
        session.distraction_count = (session.distraction_count or 0) + 1
        db.commit()
        return jsonify({"ok": True})

    except Exception as e:
        logging.exception("Error recording distraction")
        return jsonify({"error": str(e)}), 500
    finally:
        db.close()


@sessions_bp.route("/api/sessions/<session_id>/end", methods=["POST"])
def end_session(session_id):
    """End a study session and generate analytics.

    The dashboard ends a session from the End session button, when another
    material is opened and when the page closes, so a session can be ended
    more than once. Later calls return the report worked out the first time.
    """
    try:
        db = database.SessionLocal()
        session = db.query(StudySession).filter(StudySession.id == session_id).first()
        if not session:
            db.close()
            return jsonify({"error": "Session not found"}), 404
        if session.ended_at is not None and session.session_summary:
            summary = session.session_summary
            db.close()
            return jsonify(summary)

        session.ended_at = datetime.utcnow()

        focus_events = db.query(FocusEvent).filter(FocusEvent.session_id == session_id).all()
        distractions = db.query(DistractionEvent).filter(DistractionEvent.session_id == session_id).all()
        transitions = db.query(ContentTransition).filter(ContentTransition.session_id == session_id).all()

        scores = [fe.focus_score for fe in focus_events if fe.focus_score is not None]
        avg_focus = sum(scores) / len(scores) if scores else 0

        duration_sec = (session.ended_at - session.started_at).total_seconds() if session.started_at else 0
        total_distraction_sec = sum(d.duration_sec or 0 for d in distractions)
        focused_time_sec = duration_sec - total_distraction_sec

        focus_by_type = {}
        for fe in focus_events:
            if fe.focus_score is None:
                continue
            ct = fe.content_type or "text"
            if ct not in focus_by_type:
                focus_by_type[ct] = {"scores": [], "count": 0}
            focus_by_type[ct]["scores"].append(fe.focus_score)
            focus_by_type[ct]["count"] += 1

        content_effectiveness = {}
        for ct, data in focus_by_type.items():
            content_effectiveness[ct] = {
                "avg_focus": round(sum(data["scores"]) / len(data["scores"]), 1),
                "time_pct": round(data["count"] / len(focus_events) * 100, 1) if focus_events else 0,
            }

        session_summary = {
            "total_duration_min": round(duration_sec / 60, 1),
            "focused_time_min": round(max(focused_time_sec, 0) / 60, 1),
            "focus_percentage": round(max(focused_time_sec, 0) / duration_sec * 100, 1) if duration_sec > 0 else 0,
            "avg_focus_score": round(avg_focus, 1),
            "distraction_count": len(distractions),
            "avg_distraction_sec": round(total_distraction_sec / len(distractions), 1) if distractions else 0,
            "content_switches": len(transitions),
            "content_effectiveness": content_effectiveness,
        }

        session.avg_focus_score = avg_focus
        session.total_focus_time_sec = max(focused_time_sec, 0)
        session.content_switches = len(transitions)
        session.session_summary = session_summary

        db.commit()
        db.close()

        return jsonify(session_summary)

    except Exception as e:
        logging.exception("Error ending session")
        return jsonify({"error": str(e)}), 500


@sessions_bp.route("/api/sessions/<session_id>/analytics", methods=["GET"])
def get_session_analytics(session_id):
    """Get analytics for a session."""
    db = database.SessionLocal()
    session = db.query(StudySession).filter(StudySession.id == session_id).first()
    db.close()

    if not session:
        return jsonify({"error": "Session not found"}), 404

    return jsonify(session.session_summary or {"status": "session still active"})
