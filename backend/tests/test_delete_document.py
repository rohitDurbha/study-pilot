"""Tests for deleting a document with everything stored for it."""

from datetime import datetime

import pytest
from sqlalchemy.orm import sessionmaker

import agent_engine
import database
import main
import rag_pipeline
from conftest import fresh_engine

DOC_ID = "doc-5d1e2f3a-0000-4b6c-9d8e-1a2b3c4d5e6f"
OTHER_ID = "doc-7a8b9c0d-1111-4e2f-8a3b-4c5d6e7f8a9b"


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
    monkeypatch.setattr(agent_engine, "SessionLocal", Session)
    monkeypatch.setattr(rag_pipeline, "_session", Session, raising=False)
    yield Session
    engine.dispose()


def store(Session, doc_id, filename):
    """Store a document with a section, progress, a session with its history and cached content."""
    db = Session()
    db.add(database.Document(id=doc_id, filename=filename, summary="", created_at=datetime.utcnow()))
    db.flush()
    db.add(database.DocumentSection(id=f"{doc_id}-section-1", document_id=doc_id, title="Cells", content="Cells are small.", section_order=0))
    db.flush()
    db.add(database.SectionProgress(document_id=doc_id, section_id=f"{doc_id}-section-1", status="read"))
    db.add(database.StudySession(id=f"sess-{doc_id}", document_id=doc_id, started_at=datetime.utcnow()))
    db.flush()
    db.add(database.ChatMessage(session_id=f"sess-{doc_id}", role="user", content="hi"))
    db.add(database.FocusEvent(session_id=f"sess-{doc_id}", focus_score=80.0))
    db.add(database.GeneratedContent(document_id=doc_id, section_id=f"{doc_id}-section-1", content_type="quiz", content_json={}))
    db.add(database.ChunkEmbedding(document_id=doc_id, section_id=f"{doc_id}-section-1", chunk_index=0, text="Cells are small.", dim=2, vector=b"\x00" * 8))
    db.commit()
    db.close()


def count(Session, model, **filters):
    db = Session()
    try:
        return db.query(model).filter_by(**filters).count()
    finally:
        db.close()


def test_deleting_a_document_removes_its_rows_and_keeps_the_others(client, db_session):
    store(db_session, DOC_ID, "live-check-note.md")
    store(db_session, OTHER_ID, "biology.pdf")

    resp = client.delete(f"/api/documents/{DOC_ID}")

    assert resp.status_code == 200
    assert resp.get_json() == {"deleted": True, "id": DOC_ID}
    listed = client.get("/api/documents").get_json()["documents"]
    assert [d["id"] for d in listed] == [OTHER_ID]
    for model in (database.DocumentSection, database.SectionProgress, database.StudySession,
                  database.GeneratedContent, database.ChunkEmbedding):
        assert count(db_session, model, document_id=DOC_ID) == 0
        assert count(db_session, model, document_id=OTHER_ID) == 1
    for model in (database.ChatMessage, database.FocusEvent):
        assert count(db_session, model, session_id=f"sess-{DOC_ID}") == 0
        assert count(db_session, model, session_id=f"sess-{OTHER_ID}") == 1


def test_deleting_a_missing_document_answers_404(client, db_session):
    resp = client.delete(f"/api/documents/{DOC_ID}")

    assert resp.status_code == 404
