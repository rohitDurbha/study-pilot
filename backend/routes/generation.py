"""Upload and study content generation routes.

These routes turn an uploaded file into sections and generate flashcards,
quizzes, mind maps and mini games for a document or one of its sections.
"""

import logging
import uuid
from dataclasses import dataclass

from flask import Blueprint, jsonify, request

import database
import prompt_limits
import study_kinds
import study_prompts
from database import Document, DocumentSection, SectionProgress
from routes.common import ask_llm, error_reply, extract_json, get_cached_content, json_body, save_content_cache
from web_config import UploadRejected, classify_upload

generation_bp = Blueprint("generation", __name__)


@dataclass(frozen=True)
class StudyRequest:
    """What one generation request studies, and for whom."""

    text: str
    stored: bool  # the text is the stored section's own, so the reply may be cached
    document_id: str | None = None
    section_id: str | None = None
    kind: str = study_kinds.GENERAL
    level: str = study_kinds.INTERMEDIATE
    audience: str = study_kinds.DEFAULT_AUDIENCE

    def cache_type(self, content_type: str) -> str:
        """The name this content is cached under. Each audience gets its own copy."""
        if self.audience == study_kinds.DEFAULT_AUDIENCE:
            return content_type
        return f"{content_type}:{self.audience}"

    def prompt(self, build) -> str:
        return build(self.text, self.kind, self.level, self.audience)


def study_request(data: dict) -> StudyRequest:
    """Read the text to study, its kind and the audience from a request.

    The dashboard sends the section text along with its ids. When that
    section is stored for that document, its stored text and kind are used,
    so a request cannot put content made from other text into the shared
    cache that every student of the document reads. Otherwise the sent text
    is used and nothing is cached. Either way the text is cut to the study
    text cap so one request stays inside the free tier's tokens per minute.
    """
    limit = prompt_limits.study_text_chars()
    audience = study_kinds.clean_audience(data.get("audience"))
    document_id, section_id = data.get("document_id"), data.get("section_id")
    if isinstance(document_id, str) and isinstance(section_id, str) and document_id and section_id:
        db = database.SessionLocal()
        try:
            section = db.get(DocumentSection, section_id)
            if section and section.document_id == document_id and (section.content or "").strip():
                return StudyRequest(
                    section.content[:limit], True, document_id, section_id,
                    study_kinds.clean_kind(section.kind), study_kinds.clean_level(section.level), audience,
                )
        finally:
            db.close()
    text = data.get("text")
    if not isinstance(text, str) or not text.strip():
        text = ""
    return StudyRequest(
        text[:limit], False,
        kind=study_kinds.clean_kind(data.get("kind")), level=study_kinds.clean_level(data.get("level")),
        audience=audience,
    )


def study_content(content_type: str, build, shape, fix_cached=None):
    """Answer one generation request from the cache or the model.

    build makes the prompt, and shape turns the parsed model reply into the
    payload the dashboard draws. fix_cached, when given, repairs a cached
    payload stored before shape checked it, and one it cannot repair is made
    again.
    """
    data = json_body()
    try:
        study = study_request(data)
        if not study.text:
            return jsonify({"error": "No text provided"}), 400

        cache_type = study.cache_type(content_type)
        if study.stored:
            cached = get_cached_content(study.document_id, cache_type, study.section_id)
            if cached and fix_cached:
                try:
                    cached = fix_cached(cached)
                except ValueError:
                    cached = None
            if cached:
                return jsonify(cached)

        result = shape(extract_json(ask_llm(study.prompt(build))), study)
        if study.stored:
            save_content_cache(study.document_id, cache_type, result, study.section_id)
        return jsonify(result)

    except Exception as e:
        logging.exception("Error generating %s", content_type)
        return error_reply(e)


@generation_bp.route("/upload", methods=["POST"])
def upload_pdf():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded"}), 400

    file = request.files["file"]
    if not file or file.filename == "":
        return jsonify({"error": "Empty file uploaded"}), 400

    try:
        file_bytes = file.read()

        if not file_bytes:
            return jsonify({"error": "Empty file"}), 400

        filename = file.filename or "untitled"
        try:
            is_pdf = classify_upload(filename, file_bytes) == "pdf"
        except UploadRejected as rejected:
            return jsonify({"error": str(rejected)}), 415

        # Process document into structured sections
        from document_processor import process_document, process_text_document

        audience = study_kinds.clean_audience(request.form.get("audience"))
        if is_pdf:
            result = process_document(file_bytes, filename, audience)
        else:
            # Text or Markdown file — read as text
            text_content = file_bytes.decode('utf-8')
            if not text_content.strip():
                return jsonify({"error": "The file holds no text"}), 400
            result = process_text_document(text_content, filename, audience)

        doc_id = f"doc-{uuid.uuid4()}"
        # The section table keys on the section id alone, so the processor's
        # section-1, section-2 would clash with every earlier upload.
        for section in result.get("sections", []):
            section["id"] = f"{doc_id}-{section['id']}"

        # Save document to DB
        db = database.SessionLocal()
        doc = Document(
            id=doc_id,
            filename=file.filename,
            summary=result.get("summary", ""),
            concepts=[c["id"] for c in result.get("knowledge_graph", {}).get("concepts", [])],
            knowledge_graph=result.get("knowledge_graph"),
        )
        db.add(doc)

        # Save sections
        sections_data = []
        for section in result.get("sections", []):
            sec = DocumentSection(
                id=section["id"],
                document_id=doc_id,
                title=section["title"],
                content=section["content"],
                concepts=section.get("concepts", []),
                prerequisites=section.get("prerequisites", []),
                section_order=section.get("order", 0),
                estimated_read_min=section.get("estimated_read_min", 3),
                kind=section["kind"],
                level=section["level"],
                key_ideas=section["key_ideas"],
                visuals=section["visuals"],
            )
            db.add(sec)

            # Initialize progress as not_started
            prog = SectionProgress(
                document_id=doc_id,
                section_id=section["id"],
                status="not_started",
            )
            db.add(prog)

            sections_data.append({
                "id": section["id"],
                "title": section["title"],
                "content": section["content"],
                "concepts": section.get("concepts", []),
                "prerequisites": section.get("prerequisites", []),
                "order": section.get("order", 0),
                "estimated_read_min": section.get("estimated_read_min", 3),
                "kind": section["kind"],
                "level": section["level"],
                "key_ideas": section["key_ideas"],
                "visuals": section["visuals"],
                "status": "not_started",
            })

        db.commit()
        db.close()

        # Index document for RAG pipeline (async-safe, non-blocking for response)
        try:
            from rag_pipeline import embed_and_store
            chunk_count = embed_and_store(doc_id, sections_data)
            logging.info(f"RAG: Indexed {chunk_count} chunks for document {doc_id}")
        except Exception as rag_err:
            logging.warning(f"RAG indexing failed (non-fatal): {rag_err}")

        return jsonify({
            "id": doc_id,
            "type": "sectioned",
            "data": {
                "title": result.get("title", file.filename.rsplit('.', 1)[0]),
                "summary": result.get("summary", ""),
                "sections": sections_data,
                "knowledge_graph": result.get("knowledge_graph"),
            }
        }), 200

    except Exception as e:
        logging.exception("Error processing upload")
        return error_reply(e)



def _flashcards(cards, study):
    return {
        "id": f"flashcard-{uuid.uuid4()}",
        "type": "flipcard",
        "data": {
            "title": study_prompts.FLASHCARD_TITLES.get(study.kind, study_prompts.DEFAULT_FLASHCARD_TITLE),
            "cards": [
                {"id": str(i + 1), "front": c["front"], "back": c["back"]}
                for i, c in enumerate(cards)
            ]
        }
    }


def _quiz(questions, study):
    return {
        "id": f"quiz-{uuid.uuid4()}",
        "type": "quiz",
        "data": {
            "title": "Generated Quiz",
            "description": "Quiz to test your understanding!",
            "questions": [
                {
                    "id": f"q{i + 1}",
                    "question": q["question"],
                    "options": q["options"],
                    "correctOptionIndex": q["correctOptionIndex"],
                    "explanation": q["explanation"]
                }
                for i, q in enumerate(questions)
            ]
        }
    }


MINDMAP_MAX_DEPTH = 6
MINDMAP_MAX_CHILDREN = 12


def _mindmap_node(node, depth=0):
    """A mind map node with a title and checked children, or None."""
    if not isinstance(node, dict) or depth > MINDMAP_MAX_DEPTH:
        return None
    title = next((node[k] for k in ("title", "name", "label") if isinstance(node.get(k), str) and node[k].strip()), None)
    if title is None:
        return None
    children = node.get("children")
    children = children if isinstance(children, list) else []
    kept = [c for c in (_mindmap_node(child, depth + 1) for child in children[:MINDMAP_MAX_CHILDREN]) if c]
    return {"title": title.strip()[:120], "children": kept}


def _mindmap(reply, study=None):
    """The mind map in the shape the dashboard draws: {"type", "data": {"title", "root"}}.

    The model sometimes leaves out the "data" wrapper or the "root" level and
    sends the tree itself (found on the live site on 2026-12-20), so both are
    accepted. A reply with no titled tree is refused and never cached.
    """
    if not isinstance(reply, dict):
        raise ValueError("The mind map came back in a shape that cannot be drawn. Please try again.")
    data = reply["data"] if isinstance(reply.get("data"), dict) else reply
    root = _mindmap_node(data["root"] if isinstance(data.get("root"), dict) else data)
    if root is None:
        raise ValueError("The mind map came back in a shape that cannot be drawn. Please try again.")
    title = data.get("title") if isinstance(data.get("title"), str) and data["title"].strip() else root["title"]
    mindmap_id = reply.get("id") if isinstance(reply.get("id"), str) and reply["id"] else "mindmap"
    return {"id": mindmap_id, "type": "mindmap", "data": {"title": title.strip(), "root": root}}


def _mini_game(game, study):
    return study_prompts.number_steps(game) if study.kind == study_kinds.PROCEDURE else game


@generation_bp.route("/generate-flashcards", methods=["POST"])
def generate_flashcards():
    return study_content("flipcard", study_prompts.flashcards, _flashcards)


@generation_bp.route("/generate-quiz", methods=["POST"])
def generate_quiz():
    return study_content("quiz", study_prompts.quiz, _quiz)


@generation_bp.route("/generate-mindmap", methods=["POST"])
def generate_mindmap():
    return study_content("mindmap", study_prompts.mindmap, _mindmap, fix_cached=_mindmap)


@generation_bp.route("/generate-mini-game", methods=["POST"])
def generate_mini_game():
    return study_content("mini-game", study_prompts.mini_game, _mini_game)
