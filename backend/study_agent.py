"""Agentic study assistant — the brain of StudyBuddy."""
from dotenv import load_dotenv

import llm
import prompt_limits as limits
import study_kinds

load_dotenv()

CHAT_MAX_TOKENS = 1024
RECAP_MAX_TOKENS = 256


def _history(conversation_history: list) -> list:
    """Keep the newest user and assistant turns that have text.

    The frontend sends the whole chat log, so anything else (an empty
    message or a role the providers do not accept) is dropped here instead
    of failing the request. Only the newest turns that fit the history caps
    in prompt_limits are kept, so a long chat stays under the free tier's
    tokens per minute.
    """
    turns = []
    for entry in conversation_history or []:
        role = entry.get("role")
        content = (entry.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            turns.append({"role": role, "content": content})
    return limits.recent_turns(turns)


def _concept_names(knowledge_graph) -> list:
    """Up to 15 concept names from a knowledge graph the browser sent."""
    if not isinstance(knowledge_graph, dict):
        return []
    return limits.names(knowledge_graph.get("concepts"))


def build_agent_context(
    document_title: str,
    summary_text: str,
    focus_score: int,
    current_content_type: str,
    distraction_count: int,
    session_duration_min: int,
    knowledge_graph: dict = None,
    quiz_performance: dict = None,
    section_kind: str = None,
    section_level: str = None,
    audience: str = None,
) -> str:
    """Build the context string the agent sees.

    Every value can come from the browser, so each one is trimmed or clamped
    before it reaches the prompt.
    """
    document_title = limits.clip(document_title, limits.TITLE_CHARS)
    current_content_type = limits.clip(current_content_type, 20)
    focus_score = limits.number(focus_score, 75, 0, 100)
    distraction_count = limits.number(distraction_count, 0, 0, 1000)
    session_duration_min = limits.number(session_duration_min, 0, 0, 24 * 60)

    context = f"""You are StudyBuddy, an AI study assistant. You are currently helping a student study.

CURRENT SESSION STATE:
- Document: "{document_title}"
- Current content format: {current_content_type}
- Student's focus score: {focus_score}% (0=not focused, 100=deeply focused)
- Session duration: {session_duration_min} minutes
- Distractions this session: {distraction_count}

DOCUMENT SUMMARY:
{limits.clip(summary_text, 3000)}
"""

    concept_names = _concept_names(knowledge_graph)
    if concept_names:
        context += f"\nKEY CONCEPTS IN THIS DOCUMENT:\n{', '.join(concept_names)}\n"

    if isinstance(quiz_performance, dict) and quiz_performance:
        context += f"\nQUIZ PERFORMANCE:\n"
        context += f"- Questions answered: {limits.number(quiz_performance.get('total'), 0, 0, 10000)}\n"
        context += f"- Correct: {limits.number(quiz_performance.get('correct'), 0, 0, 10000)}\n"
        weak = limits.names(quiz_performance.get("weak_concepts"))
        if weak:
            context += f"- Weak areas: {', '.join(weak)}\n"

    context += f"""
YOUR ROLE:
- Help the student understand the material
- Answer questions about the document
- If their focus is low, keep responses short and engaging
- If they just returned from a distraction, briefly recap where they were
- Never mention focus scores or tracking directly — be natural
- Be concise. Students don't want walls of text.
{study_kinds.tutor_lines(section_kind, section_level, audience)}
"""

    return context


def chat_with_agent(
    user_message: str,
    conversation_history: list,
    document_title: str = "",
    summary_text: str = "",
    focus_score: int = 75,
    current_content_type: str = "text",
    distraction_count: int = 0,
    session_duration_min: int = 0,
    knowledge_graph: dict = None,
    quiz_performance: dict = None,
    section_kind: str = None,
    section_level: str = None,
    audience: str = None,
) -> str:
    """Send a message to the study agent and get a response."""

    system_prompt = build_agent_context(
        document_title=document_title,
        summary_text=summary_text,
        focus_score=focus_score,
        current_content_type=current_content_type,
        distraction_count=distraction_count,
        session_duration_min=session_duration_min,
        knowledge_graph=knowledge_graph,
        quiz_performance=quiz_performance,
        section_kind=section_kind,
        section_level=section_level,
        audience=audience,
    )

    response = llm.generate(
        user_message,
        system=system_prompt,
        messages=_history(conversation_history),
        max_tokens=CHAT_MAX_TOKENS,
    )

    return response.text


def chat_with_agent_rag(
    user_message: str,
    conversation_history: list,
    document_id: str,
    document_title: str = "",
    focus_score: int = 75,
    current_content_type: str = "text",
    distraction_count: int = 0,
    session_duration_min: int = 0,
    knowledge_graph: dict = None,
    quiz_performance: dict = None,
    section_kind: str = None,
    section_level: str = None,
    audience: str = None,
) -> dict:
    """Chat using RAG pipeline — retrieves relevant chunks before answering."""
    from rag_pipeline import retrieve_chunks, build_rag_prompt

    # Retrieve relevant chunks
    chunks = retrieve_chunks(document_id, user_message, top_k=5)
    rag_context = build_rag_prompt(user_message, chunks)

    document_title = limits.clip(document_title, limits.TITLE_CHARS)
    current_content_type = limits.clip(current_content_type, 20)
    focus_score = limits.number(focus_score, 75, 0, 100)
    distraction_count = limits.number(distraction_count, 0, 0, 1000)
    session_duration_min = limits.number(session_duration_min, 0, 0, 24 * 60)

    system_prompt = f"""You are StudyBuddy, an AI study assistant.

CURRENT SESSION STATE:
- Document: "{document_title}"
- Content format: {current_content_type}
- Focus score: {focus_score}%
- Session: {session_duration_min} minutes
- Distractions: {distraction_count}

{rag_context}

YOUR ROLE:
- Answer using ONLY the retrieved context above
- Cite sources with [1], [2], etc.
- Be concise and helpful
- If their focus is low, keep responses short and engaging
- Never mention focus scores directly — be natural
{study_kinds.tutor_lines(section_kind, section_level, audience)}
"""

    concept_names = _concept_names(knowledge_graph)
    if concept_names:
        system_prompt += f"\nKEY CONCEPTS: {', '.join(concept_names)}\n"

    if isinstance(quiz_performance, dict) and quiz_performance:
        correct = limits.number(quiz_performance.get("correct"), 0, 0, 10000)
        total = limits.number(quiz_performance.get("total"), 0, 0, 10000)
        system_prompt += f"\nQUIZ: {correct}/{total} correct\n"

    response = llm.generate(
        user_message,
        system=system_prompt,
        messages=_history(conversation_history),
        max_tokens=CHAT_MAX_TOKENS,
    )

    return {
        "response": response.text,
        "sources": [
            {
                "text": c["text"][:200],
                "section_id": c["section_id"],
                "section_title": c["section_title"],
                "score": c["score"],
            }
            for c in chunks
        ],
        "usage": {
            "input_tokens": response.input_tokens,
            "output_tokens": response.output_tokens,
        },
        "provider": response.provider,
        "model": response.model,
    }


def generate_distraction_recap(
    document_title: str,
    summary_text: str,
    last_content_type: str,
    last_section_context: str = "",
    absence_duration_sec: int = 0,
    audience: str = None,
) -> str:
    """Generate a brief recap for when the student returns from a distraction."""

    document_title = limits.clip(document_title, limits.TITLE_CHARS)
    last_content_type = limits.clip(last_content_type, 20)
    last_section_context = limits.clip(last_section_context, 300)
    absence_duration_sec = limits.number(absence_duration_sec, 0, 0, 24 * 3600)

    prompt = f"""A student was studying "{document_title}" in {last_content_type} mode.
They left for {absence_duration_sec} seconds and just came back.

Document summary (what they were studying):
{limits.clip(summary_text, 2000)}

{f'They were last reading about: {last_section_context}' if last_section_context else ''}

Write a 2-3 sentence recap of where they were and what comes next.
Be warm but brief. Don't mention the distraction duration or make them feel guilty.
Just help them pick up where they left off.
{study_kinds.audience_line(audience)}"""

    return llm.generate_text(prompt, max_tokens=RECAP_MAX_TOKENS)
