"""A stand-in for Groq's chat completions API, for the browser study walk in CI.

It answers each prompt the backend sends with a fixed reply of the right shape,
picked by words in the prompt, so the dashboard can be driven end to end
without a key and without spending any Groq or Gemini free tier quota.

    python fake_model_server.py 8799
    GROQ_API_KEY=fake GROQ_API_URL=http://127.0.0.1:8799/v1/chat/completions python main.py
"""

from __future__ import annotations

import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CONCEPTS = [
    {"id": "light-reactions", "name": "Light reactions", "description": "Make ATP and NADPH", "importance": 5, "prerequisites": []},
    {"id": "calvin-cycle", "name": "Calvin cycle", "description": "Fixes carbon dioxide", "importance": 4, "prerequisites": ["light-reactions"]},
]

SECTIONS = {
    "title": "Photosynthesis",
    "summary": "How plants turn light into sugar.",
    "sections": [
        {
            "title": "Light reactions",
            "content": "## Light reactions\n\nChlorophyll absorbs light and the cell makes ATP and NADPH.",
            "concepts": ["light-reactions"],
            "prerequisites": [],
            "estimated_read_min": 3,
        },
        {
            "title": "Calvin cycle",
            "content": "## Calvin cycle\n\nThe Calvin cycle uses ATP and NADPH to fix carbon dioxide into sugar.",
            "concepts": ["calvin-cycle"],
            "prerequisites": ["light-reactions"],
            "estimated_read_min": 3,
        },
    ],
    "knowledge_graph": {"concepts": CONCEPTS},
}

FLASHCARDS = [
    {"front": "What do the light reactions make?", "back": "ATP and NADPH"},
    {"front": "What does the Calvin cycle fix?", "back": "Carbon dioxide"},
]

QUIZ = [
    {
        "question": "What does the Calvin cycle use from the light reactions?",
        "options": ["ATP and NADPH", "Oxygen", "Water", "Glucose"],
        "correctOptionIndex": 0,
        "explanation": "The light reactions make ATP and NADPH for the Calvin cycle.",
    },
    {
        "question": "What absorbs light in the leaf?",
        "options": ["Roots", "Chlorophyll", "Stomata", "Xylem"],
        "correctOptionIndex": 1,
        "explanation": "Chlorophyll absorbs the light.",
    },
]

MINDMAP = {
    "id": "mindmap-id",
    "type": "mindmap",
    "data": {
        "title": "Photosynthesis",
        "root": {
            "title": "Photosynthesis",
            "children": [
                {"title": "Light reactions", "children": [{"title": "ATP", "children": []}]},
                {"title": "Calvin cycle", "children": [{"title": "Carbon fixing", "children": []}]},
            ],
        },
    },
}

MINI_GAME = {
    "id": "mini-game-id",
    "type": "mini-game",
    "data": {
        "title": "Match the terms",
        "challenges": [
            {"task": "ATP", "solution": "Carries energy", "uiType": "drag-drop"},
            {"task": "NADPH", "solution": "Carries electrons", "uiType": "drag-drop"},
            {"task": "Chlorophyll", "solution": "Absorbs light", "uiType": "drag-drop"},
            {"task": "Calvin cycle", "solution": "Fixes carbon", "uiType": "drag-drop"},
        ],
    },
}

CHAT_ANSWER = "The Calvin cycle uses the ATP and NADPH that the light reactions make."


def reply_for(prompt: str) -> str:
    """The canned reply for one prompt."""
    p = prompt.lower()
    if "structured study sections" in p:
        return json.dumps(SECTIONS)
    if "flashcards" in p:
        return json.dumps(FLASHCARDS)
    if "comprehension quiz" in p:
        return json.dumps(QUIZ)
    if "mindmap" in p:
        return json.dumps(MINDMAP)
    if "mini-game" in p:
        return json.dumps(MINI_GAME)
    if "knowledge graph" in p or '"concepts"' in p:
        return json.dumps({"concepts": CONCEPTS})
    return CHAT_ANSWER


def completion(body: dict) -> dict:
    """A chat completions reply for one request body."""
    prompt = "\n".join(str(m.get("content", "")) for m in body.get("messages") or [])
    text = reply_for(prompt)
    return {
        "choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": len(prompt) // 4, "completion_tokens": len(text) // 4},
    }


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):  # noqa: N802 - the name http.server expects
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            body = {}
        out = json.dumps(completion(body)).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, format, *args):  # noqa: A002 - signature from http.server
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8799
    print(f"Fake model server on http://127.0.0.1:{port}/v1/chat/completions", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
