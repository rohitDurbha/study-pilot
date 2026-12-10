"""Tests for restoring a document from the copy the dashboard keeps."""

import pytest
from sqlalchemy.orm import sessionmaker

import agent_engine
import database
import main
import rag_pipeline
from conftest import fresh_engine

DOC_ID = "doc-0b7c1f3e-6a52-4d1e-9a39-2f4c5d6e7f80"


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
    yield Session
    engine.dispose()


@pytest.fixture
def indexed(monkeypatch):
    calls = []
    monkeypatch.setattr(rag_pipeline, "embed_and_store", lambda doc_id, sections: calls.append((doc_id, sections)) or len(sections))
    return calls


def payload(**overrides):
    body = {
        "filename": "notes.md",
        "summary": "Cells and energy",
        "knowledge_graph": {"concepts": [{"id": "atp", "name": "ATP"}], "edges": []},
        "sections": [
            {"id": f"{DOC_ID}-section-1", "title": "Cells", "content": "Cells are small.", "order": 0,
             "concepts": ["cell"], "status": "mastered", "quiz_score": 0.9},
            {"id": f"{DOC_ID}-section-2", "title": "Energy", "content": "ATP stores energy.", "order": 1,
             "status": "read"},
        ],
    }
    body.update(overrides)
    return body


def test_a_lost_document_comes_back_with_its_sections_progress_and_graph(client, db_session, indexed):
    assert client.get(f"/api/sections/{DOC_ID}").get_json()["sections"] == []

    resp = client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    assert resp.status_code == 200
    assert resp.get_json() == {"id": DOC_ID, "restored": True, "sections": 2, "chunks_indexed": 2}

    sections = client.get(f"/api/sections/{DOC_ID}").get_json()["sections"]
    assert [(s["title"], s["status"], s["quiz_score"]) for s in sections] == [
        ("Cells", "mastered", 0.9),
        ("Energy", "read", None),
    ]
    assert sections[0]["concepts"] == ["cell"]
    docs = client.get("/api/documents").get_json()["documents"]
    assert [(d["id"], d["filename"]) for d in docs] == [(DOC_ID, "notes.md")]
    graph = client.get(f"/api/documents/{DOC_ID}/graph").get_json()
    assert graph["concepts"] == ["atp"]
    assert indexed and indexed[0][0] == DOC_ID and len(indexed[0][1]) == 2


def test_a_restored_document_takes_progress_and_sessions_again(client, db_session, indexed):
    client.post(f"/api/documents/{DOC_ID}/restore", json=payload())

    resp = client.post(f"/api/sections/{DOC_ID}/{DOC_ID}-section-2/progress", json={"status": "tested", "quiz_score": 0.5})
    assert resp.status_code == 200
    assert client.post("/api/sessions", json={"document_id": DOC_ID}).status_code == 200


def test_restoring_a_document_that_is_still_stored_changes_nothing(client, db_session, indexed):
    client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    client.post(f"/api/sections/{DOC_ID}/{DOC_ID}-section-2/progress", json={"status": "tested", "quiz_score": 0.5})
    indexed.clear()

    resp = client.post(f"/api/documents/{DOC_ID}/restore", json=payload(filename="other.md"))
    assert resp.get_json() == {"id": DOC_ID, "restored": False}
    sections = client.get(f"/api/sections/{DOC_ID}").get_json()["sections"]
    assert sections[1]["status"] == "tested"
    assert client.get("/api/documents").get_json()["documents"][0]["filename"] == "notes.md"
    assert indexed == []


def test_unknown_statuses_and_scores_are_stored_as_a_fresh_start(client, db_session, indexed):
    sections = [
        {"id": f"{DOC_ID}-section-1", "title": "A", "content": "a", "status": "done", "quiz_score": 7},
        {"id": f"{DOC_ID}-section-2", "title": "B", "content": "b", "quiz_score": True, "order": "x"},
    ]
    assert client.post(f"/api/documents/{DOC_ID}/restore", json=payload(sections=sections)).status_code == 200

    stored = client.get(f"/api/sections/{DOC_ID}").get_json()["sections"]
    assert [(s["status"], s["quiz_score"], s["order"]) for s in stored] == [
        ("not_started", None, 0),
        ("not_started", None, 1),
    ]


def test_a_failed_index_still_restores_the_document(client, db_session, monkeypatch):
    def broken(*_):
        raise RuntimeError("no embedder")

    monkeypatch.setattr(rag_pipeline, "embed_and_store", broken)
    resp = client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    assert resp.status_code == 200
    assert resp.get_json()["chunks_indexed"] == 0
    assert len(client.get(f"/api/sections/{DOC_ID}").get_json()["sections"]) == 2


@pytest.mark.parametrize("doc_id, body", [
    ("doc-1", payload()),
    ("not-a-doc-0b7c1f3e-6a52-4d1e-9a39-2f4c5d6e7f80", payload()),
    (DOC_ID, payload(sections=[])),
    (DOC_ID, payload(sections="nope")),
    (DOC_ID, payload(sections=[{"id": "section-1", "title": "A", "content": "a"}])),
    (DOC_ID, payload(sections=[{"id": f"{DOC_ID}-s", "title": "A", "content": "a"}] * 2)),
    (DOC_ID, payload(sections=[{"id": f"{DOC_ID}-s", "title": "A"}])),
    (DOC_ID, payload(sections=[{"id": f"{DOC_ID}-s{i}", "title": "A", "content": "a"} for i in range(201)])),
    (DOC_ID, payload(knowledge_graph=["x"])),
])
def test_a_payload_that_does_not_match_an_upload_answers_400(client, db_session, indexed, doc_id, body):
    resp = client.post(f"/api/documents/{doc_id}/restore", json=body)
    assert resp.status_code == 400
    assert resp.get_json()["reason"] == "invalid_restore"
    assert client.get("/api/documents").get_json()["documents"] == []


def test_a_restore_without_a_json_body_answers_400(client, db_session):
    assert client.post(f"/api/documents/{DOC_ID}/restore", data="x").status_code == 400


def test_a_deleted_document_is_not_restored_from_another_browser(client, db_session, indexed):
    client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    assert client.delete(f"/api/documents/{DOC_ID}").status_code == 200
    indexed.clear()

    resp = client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    assert resp.status_code == 410
    assert resp.get_json()["reason"] == "deleted"
    assert client.get("/api/documents").get_json()["documents"] == []
    assert client.get(f"/api/sections/{DOC_ID}").get_json()["sections"] == []
    assert indexed == []


def test_deleting_a_document_the_backend_lost_still_stops_its_restore(client, db_session, indexed):
    # Before durable storage a document could exist only in browser copies,
    # so deleting it answers 404 but must still keep other copies out.
    assert client.delete(f"/api/documents/{DOC_ID}").status_code == 404

    resp = client.post(f"/api/documents/{DOC_ID}/restore", json=payload())
    assert resp.status_code == 410
    assert client.get("/api/documents").get_json()["documents"] == []


def test_the_deleted_answer_needs_no_valid_copy(client, db_session, indexed):
    client.delete(f"/api/documents/{DOC_ID}")
    assert client.post(f"/api/documents/{DOC_ID}/restore", json={"sections": []}).status_code == 410


def test_deleting_twice_keeps_one_record(client, db_session, indexed):
    client.delete(f"/api/documents/{DOC_ID}")
    client.delete(f"/api/documents/{DOC_ID}")
    db = db_session()
    try:
        assert db.query(database.DeletedDocument).count() == 1
    finally:
        db.close()


def test_ids_that_are_not_document_ids_are_not_recorded(client, db_session, indexed):
    assert client.delete("/api/documents/latest-junk").status_code == 404
    db = db_session()
    try:
        assert db.query(database.DeletedDocument).count() == 0
    finally:
        db.close()
