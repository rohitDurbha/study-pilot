"""Document and section routes.

These routes store a processed document with its knowledge graph, list and
rename documents, and read or update the progress of each section.
"""

import logging
import re
import uuid

from flask import Blueprint, jsonify
from sqlalchemy.exc import IntegrityError

import agent_engine
import database
import knowledge_graph
import study_kinds
import study_visuals
from database import Document, DocumentSection, SectionProgress
from routes.common import json_body

documents_bp = Blueprint("documents", __name__)


@documents_bp.route("/api/documents", methods=["POST"])
def create_document():
    """Store a processed document with its summary and knowledge graph."""
    data = json_body()
    try:
        doc_id = data.get("id", f"doc-{uuid.uuid4()}")
        filename = data.get("filename", "untitled")
        summary = data.get("summary", "")

        kg = None
        try:
            kg = knowledge_graph.extract_knowledge_graph(summary)
        except Exception as e:
            logging.warning(f"Knowledge graph extraction failed: {e}")

        db = database.SessionLocal()
        doc = Document(
            id=doc_id,
            filename=filename,
            summary=summary,
            concepts=kg.get("concepts", []) if kg else [],
            knowledge_graph=kg,
        )
        db.merge(doc)  # Upsert
        db.commit()
        db.close()

        return jsonify({
            "id": doc_id,
            "knowledge_graph": kg,
        })

    except Exception as e:
        logging.exception("Error creating document")
        return jsonify({"error": str(e)}), 500


# A restored document can hold at most this many sections, the same order of
# size as the largest upload the 4 MB request limit lets through.
MAX_RESTORED_SECTIONS = 200
DOC_ID_PATTERN = re.compile(r"^doc-[0-9a-f-]{36}$")


def restore_problem(doc_id, data):
    """Return why a restore payload cannot be stored, or None when it can."""
    if not DOC_ID_PATTERN.match(doc_id):
        return "The document id is not one this backend hands out"
    sections = data.get("sections")
    if not isinstance(sections, list) or not sections:
        return "A restore needs the document's sections"
    if len(sections) > MAX_RESTORED_SECTIONS:
        return f"A restore can hold at most {MAX_RESTORED_SECTIONS} sections"
    seen = set()
    for section in sections:
        if not isinstance(section, dict):
            return "Every section must be an object"
        section_id = section.get("id")
        if not isinstance(section_id, str) or not section_id.startswith(f"{doc_id}-"):
            return "Every section id must start with the document id"
        if section_id in seen:
            return f"Section {section_id} appears twice"
        seen.add(section_id)
        if not isinstance(section.get("title"), str) or not isinstance(section.get("content"), str):
            return f"Section {section_id} needs a title and content"
    graph = data.get("knowledge_graph")
    if graph is not None and not isinstance(graph, dict):
        return "The knowledge graph must be an object"
    return None


def was_deleted(doc_id) -> bool:
    db = database.SessionLocal()
    try:
        return db.get(database.DeletedDocument, doc_id) is not None
    finally:
        db.close()


@documents_bp.route("/api/documents/<doc_id>/restore", methods=["POST"])
def restore_document(doc_id):
    """Store a document again from the copy the dashboard kept after upload.

    Without durable storage each serverless instance keeps its own SQLite
    file, so a document uploaded on one instance is missing on the next, and
    documents uploaded before Turso was set up only survive in the browsers
    that hold a copy. The dashboard sends that copy back here when the backend
    no longer knows the document. Nothing is generated, so this spends no
    model quota. A document that is already stored is left untouched, and one
    a student deleted answers 410 so its copy is dropped instead.
    """
    data = json_body()
    if DOC_ID_PATTERN.match(doc_id) and was_deleted(doc_id):
        return jsonify({
            "error": "This material was deleted, so it is not restored",
            "reason": "deleted",
            "id": doc_id,
        }), 410
    problem = restore_problem(doc_id, data)
    if problem:
        return jsonify({"error": problem, "reason": "invalid_restore"}), 400

    db = database.SessionLocal()
    try:
        if db.get(Document, doc_id) is not None:
            return jsonify({"id": doc_id, "restored": False})

        graph = data.get("knowledge_graph")
        concepts = [c.get("id") for c in (graph or {}).get("concepts", []) if isinstance(c, dict) and c.get("id")]
        db.add(Document(
            id=doc_id,
            filename=str(data.get("filename") or "untitled")[:255],
            summary=str(data.get("summary") or ""),
            concepts=concepts,
            knowledge_graph=graph,
        ))
        db.flush()

        sections_data = []
        for position, section in enumerate(data["sections"]):
            status = section.get("status")
            if status not in agent_engine.PROGRESS_ORDER:
                status = "not_started"
            quiz_score = section.get("quiz_score")
            if not isinstance(quiz_score, (int, float)) or isinstance(quiz_score, bool) or not 0 <= quiz_score <= 1:
                quiz_score = None
            order = section.get("order")
            if not isinstance(order, int) or isinstance(order, bool):
                order = position
            read_min = section.get("estimated_read_min")
            if not isinstance(read_min, (int, float)) or isinstance(read_min, bool):
                read_min = 3
            row = {
                "id": section["id"],
                "title": section["title"],
                "content": section["content"],
                "concepts": [c for c in section.get("concepts") or [] if isinstance(c, str)],
                "prerequisites": [p for p in section.get("prerequisites") or [] if isinstance(p, str)],
                "order": order,
                "estimated_read_min": read_min,
                "kind": study_kinds.clean_kind(section.get("kind")),
                "level": study_kinds.clean_level(section.get("level")),
                "key_ideas": study_visuals.clean_key_ideas(section.get("key_ideas")),
                "visuals": study_visuals.clean_visuals(section.get("visuals")),
            }
            db.add(DocumentSection(
                id=row["id"],
                document_id=doc_id,
                title=row["title"],
                content=row["content"],
                concepts=row["concepts"],
                prerequisites=row["prerequisites"],
                section_order=row["order"],
                estimated_read_min=row["estimated_read_min"],
                kind=row["kind"],
                level=row["level"],
                key_ideas=row["key_ideas"],
                visuals=row["visuals"],
            ))
            db.flush()
            db.add(SectionProgress(
                document_id=doc_id,
                section_id=row["id"],
                status=status,
                quiz_score=quiz_score,
            ))
            sections_data.append(row)
        db.commit()
    except IntegrityError:
        # Another request restored or uploaded the same ids first.
        db.rollback()
        return jsonify({"id": doc_id, "restored": False})
    finally:
        db.close()

    chunk_count = 0
    try:
        import rag_pipeline
        chunk_count = rag_pipeline.embed_and_store(doc_id, sections_data)
    except Exception as rag_err:
        logging.warning(f"RAG indexing after restore failed (non-fatal): {rag_err}")

    logging.info(f"Restored document {doc_id} with {len(sections_data)} sections and {chunk_count} RAG chunks")
    return jsonify({"id": doc_id, "restored": True, "sections": len(sections_data), "chunks_indexed": chunk_count})


@documents_bp.route("/api/documents/<doc_id>/graph", methods=["GET"])
def get_knowledge_graph(doc_id):
    """Get the knowledge graph for a document."""
    db = database.SessionLocal()
    doc = db.query(Document).filter(Document.id == doc_id).first()
    db.close()

    if not doc:
        return jsonify({"error": "Document not found"}), 404

    return jsonify({
        "document_id": doc_id,
        "concepts": doc.concepts or [],
        "knowledge_graph": doc.knowledge_graph,
    })


@documents_bp.route("/api/documents", methods=["GET"])
def list_documents():
    """List all documents."""
    db = database.SessionLocal()
    docs = db.query(Document).order_by(Document.created_at.desc()).all()
    db.close()

    return jsonify({
        "documents": [
            {
                "id": d.id,
                "filename": d.filename,
                "created_at": d.created_at.isoformat() if d.created_at else None,
            }
            for d in docs
        ]
    })


@documents_bp.route("/api/documents/<doc_id>/rename", methods=["POST"])
def rename_document(doc_id):
    """Rename a document."""
    data = json_body()
    try:
        new_name = str(data.get("name") or "").strip()
        if not new_name:
            return jsonify({"error": "Name cannot be empty"}), 400

        db = database.SessionLocal()
        doc = db.query(Document).filter(Document.id == doc_id).first()
        if not doc:
            db.close()
            return jsonify({"error": "Document not found"}), 404

        doc.filename = new_name
        db.commit()
        db.close()
        return jsonify({"ok": True, "name": new_name})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@documents_bp.route("/api/documents/<doc_id>", methods=["DELETE"])
def delete_document(doc_id):
    """Delete a document and everything stored for it.

    Rows are removed children first, because libsql (Turso) checks foreign
    keys and refuses to drop a parent that still has rows pointing at it. The
    id is remembered, even for a document this backend no longer holds, so a
    copy kept in another browser cannot restore it later.
    """
    db = database.SessionLocal()
    try:
        if DOC_ID_PATTERN.match(doc_id) and db.get(database.DeletedDocument, doc_id) is None:
            db.add(database.DeletedDocument(id=doc_id))
            db.commit()
        if not db.query(Document).filter(Document.id == doc_id).first():
            return jsonify({"error": "Document not found"}), 404

        session_ids = [s.id for s in db.query(database.StudySession.id).filter(database.StudySession.document_id == doc_id)]
        if session_ids:
            for model in (
                database.FocusEvent,
                database.QuizAttempt,
                database.ContentTransition,
                database.DistractionEvent,
                database.ChatMessage,
            ):
                db.query(model).filter(model.session_id.in_(session_ids)).delete(synchronize_session=False)
            db.query(database.StudySession).filter(database.StudySession.id.in_(session_ids)).delete(synchronize_session=False)

        run_ids = [r.id for r in db.query(database.EvalRun.id).filter(database.EvalRun.document_id == doc_id)]
        case_ids = [c.id for c in db.query(database.EvalTestCase.id).filter(database.EvalTestCase.document_id == doc_id)]
        if run_ids or case_ids:
            db.query(database.EvalResult).filter(
                database.EvalResult.run_id.in_(run_ids) | database.EvalResult.test_case_id.in_(case_ids)
            ).delete(synchronize_session=False)
        db.query(database.EvalRun).filter(database.EvalRun.document_id == doc_id).delete(synchronize_session=False)
        db.query(database.EvalTestCase).filter(database.EvalTestCase.document_id == doc_id).delete(synchronize_session=False)

        for model in (database.GeneratedContent, SectionProgress, database.ChunkEmbedding):
            db.query(model).filter(model.document_id == doc_id).delete(synchronize_session=False)
        db.query(DocumentSection).filter(DocumentSection.document_id == doc_id).delete(synchronize_session=False)
        db.query(Document).filter(Document.id == doc_id).delete(synchronize_session=False)
        db.commit()
        return jsonify({"deleted": True, "id": doc_id})
    except Exception as e:
        db.rollback()
        logging.exception("Deleting %s failed", doc_id)
        return jsonify({"error": str(e)}), 500
    finally:
        db.close()


@documents_bp.route("/api/documents/latest", methods=["GET"])
def get_latest_document():
    """Get the most recent document with its summary."""
    db = database.SessionLocal()
    doc = db.query(Document).order_by(Document.created_at.desc()).first()
    db.close()

    if not doc:
        return jsonify({"found": False}), 200

    return jsonify({
        "found": True,
        "id": doc.id,
        "filename": doc.filename,
        "summary": doc.summary,
        "concepts": doc.concepts,
        "knowledge_graph": doc.knowledge_graph,
    })


@documents_bp.route("/api/sections/<document_id>", methods=["GET"])
def get_sections(document_id):
    """Get all sections with progress for a document."""
    db = database.SessionLocal()
    sections = db.query(DocumentSection).filter(
        DocumentSection.document_id == document_id
    ).order_by(DocumentSection.section_order).all()

    result = []
    for sec in sections:
        prog = db.query(SectionProgress).filter(
            SectionProgress.section_id == sec.id,
            SectionProgress.document_id == document_id,
        ).first()

        result.append({
            "id": sec.id,
            "title": sec.title,
            "content": sec.content,
            "concepts": sec.concepts,
            "prerequisites": sec.prerequisites,
            "order": sec.section_order,
            "estimated_read_min": sec.estimated_read_min,
            "kind": study_kinds.clean_kind(sec.kind),
            "level": study_kinds.clean_level(sec.level),
            "key_ideas": sec.key_ideas,
            "visuals": sec.visuals or [],
            "status": prog.status if prog else "not_started",
            "quiz_score": prog.quiz_score if prog else None,
        })

    db.close()
    return jsonify({"sections": result})


@documents_bp.route("/api/sections/<document_id>/<section_id>/progress", methods=["POST"])
def update_progress(document_id, section_id):
    """Update the progress of a section."""
    data = json_body()
    try:
        status = data.get("status", "in_progress")
        quiz_score = data.get("quiz_score")

        db = database.SessionLocal()
        section = db.get(DocumentSection, section_id)
        db.close()
        if section is None or section.document_id != document_id:
            return jsonify({"error": "Section not found", "reason": "section_not_found"}), 404

        if status not in agent_engine.PROGRESS_ORDER:
            return jsonify({
                "error": f"Unknown status {status!r}, expected one of {', '.join(agent_engine.PROGRESS_ORDER)}",
                "reason": "unknown_status",
            }), 400

        agent_engine.update_section_progress(document_id, section_id, status, quiz_score)

        return jsonify({"ok": True})
    except Exception as e:
        logging.exception("Error updating progress")
        return jsonify({"error": str(e)}), 500
