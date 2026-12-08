"""Helpers shared by the route blueprints.

The model helpers wrap llm.py so every route asks for text the same way, and the
content cache stores generated flashcards, quizzes, mind maps and mini games so
the same section is not sent to the model twice.
"""

import logging

from flask import jsonify

import database
import llm
from database import Document, DocumentSection, GeneratedContent
from json_reply import extract_json, json_body

__all__ = [
    "DEFAULT_MAX_TOKENS",
    "ask_llm",
    "ask_llm_with_pdf",
    "error_reply",
    "extract_json",
    "get_cached_content",
    "json_body",
    "save_content_cache",
]

DEFAULT_MAX_TOKENS = 4096


def ask_llm(prompt: str, max_tokens: int = DEFAULT_MAX_TOKENS) -> str:
    """Send a text prompt to the configured providers (Groq first, then Gemini)."""
    return llm.generate_text(prompt, max_tokens=max_tokens)


def ask_llm_with_pdf(pdf_bytes: bytes, prompt: str, max_tokens: int = DEFAULT_MAX_TOKENS) -> str:
    """Send a PDF and a prompt. Groq gets the extracted text, Gemini reads the PDF itself."""
    return llm.generate_text(prompt, pdf_bytes=pdf_bytes, max_tokens=max_tokens)


def error_reply(exc: Exception, status: int = 500):
    """Turn an exception from a route into a JSON error response.

    When no language model could answer, because no key is set or every
    provider failed or hit its rate limit, the reply is a 503 that says so.
    That is a temporary state the student can retry, not a bug in the request.
    A call refused by the visitor and daily limits in model_budget.py answers
    429 with "reason": "rate_limited" and a Retry-After header.
    Anything else keeps the given status.
    """
    if isinstance(exc, llm.RateLimited):
        reply = jsonify({"error": str(exc), "reason": "rate_limited", "limit": exc.reason})
        return reply, 429, {"Retry-After": str(exc.retry_after)}
    if isinstance(exc, llm.LLMError):
        return jsonify({"error": str(exc), "reason": "model_unavailable"}), 503
    return jsonify({"error": str(exc)}), status


def get_cached_content(document_id: str, content_type: str, section_id: str = None):
    """Check if we already generated this content type for this document/section."""
    if not document_id:
        return None
    db = database.SessionLocal()
    query = db.query(GeneratedContent).filter(
        GeneratedContent.document_id == document_id,
        GeneratedContent.content_type == content_type,
    )
    if section_id:
        query = query.filter(GeneratedContent.section_id == section_id)
    cached = query.order_by(GeneratedContent.created_at.desc()).first()
    db.close()
    return cached.content_json if cached else None


def row_exists(db, model, ident) -> bool:
    """True when a row with this primary key is stored."""
    return ident is not None and db.get(model, ident) is not None


def save_content_cache(document_id: str, content_type: str, content_json, section_id: str = None):
    """Save generated content to cache.

    The database checks foreign keys (Turso always does), so content for a
    document or section that is no longer stored, for example after the Space
    restarted without durable storage, is returned to the user but not cached.
    """
    if not document_id:
        return
    db = database.SessionLocal()
    if not row_exists(db, Document, document_id) or (
        section_id and not row_exists(db, DocumentSection, section_id)
    ):
        db.close()
        logging.info("Not caching %s for %s/%s, it is not stored", content_type, document_id, section_id)
        return
    db.add(GeneratedContent(
        document_id=document_id,
        section_id=section_id,
        content_type=content_type,
        content_json=content_json,
    ))
    db.commit()
    db.close()
