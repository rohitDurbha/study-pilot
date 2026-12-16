"""A stand-in for Groq's chat completions API, for the browser study walk in CI.

It answers each prompt the backend sends with a fixed reply of the right shape,
picked by words in the prompt and by the kind of material it names, so the dashboard can be driven end to end
without a key and without spending any Groq or Gemini free tier quota.

    python fake_model_server.py 8799
    GROQ_API_KEY=fake GROQ_API_URL=http://127.0.0.1:8799/v1/chat/completions python main.py
"""

from __future__ import annotations

import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import study_kinds

CONCEPTS = [
    {"id": "light-reactions", "name": "Light reactions", "description": "Make ATP and NADPH", "importance": 5, "prerequisites": []},
    {"id": "calvin-cycle", "name": "Calvin cycle", "description": "Fixes carbon dioxide", "importance": 4, "prerequisites": ["light-reactions"]},
]

SECTIONS = {
    "title": "Photosynthesis",
    "summary": "How plants turn light into sugar.",
    "kind": "science",
    "sections": [
        {
            "title": "Light reactions",
            "content": "## Light reactions\n\nChlorophyll absorbs light and the cell makes ATP and NADPH.\n\n"
                       "| Stage | Makes |\n| --- | --- |\n| Light reactions | ATP and NADPH |\n| Calvin cycle | Sugar |",
            "concepts": ["light-reactions"],
            "prerequisites": [],
            "estimated_read_min": 3,
            "key_ideas": {
                "big_idea": "Light energy is stored in ATP and NADPH.",
                "terms": [{"term": "Chlorophyll", "definition": "The pigment that absorbs light"}],
                "example": "A leaf in the sun splits water and releases oxygen.",
                "misconception": "Plants take in oxygen for this step. They release it.",
            },
            "visuals": [{
                "type": "diagram", "title": "From light to sugar",
                "code": "flowchart LR\n  light[Light (sun)] --> atp[\"ATP and NADPH\"]\n  atp --> sugar[\"Sugar\"]",
                "text": "Light becomes ATP and NADPH, which make sugar.",
            }],
        },
        {
            "title": "Calvin cycle",
            "content": "## Calvin cycle\n\nThe Calvin cycle uses ATP and NADPH to fix carbon dioxide into sugar.",
            "concepts": ["calvin-cycle"],
            "prerequisites": ["light-reactions"],
            "estimated_read_min": 3,
            # The walk's note holds both numbers, or the backend would drop the chart.
            "visuals": [
                {
                    "type": "chart", "chart": "bar", "title": "What one sugar costs", "unit": "molecules",
                    "data": [{"label": "ATP", "value": 18}, {"label": "NADPH", "value": 12}],
                    "text": "One glucose costs 18 ATP and 12 NADPH.",
                },
                # Passes the backend's check, but Mermaid cannot draw it.
                {
                    "type": "diagram", "title": "A broken cycle", "code": "flowchart LR\n  a --> --> b",
                    "text": "Carbon dioxide goes round the cycle and leaves as sugar.",
                },
            ],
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

# One small note per kind of material. The word is looked for in the uploaded
# text, and the rest is what the model would make of that section.
KIND_SAMPLES = {
    "math": {
        "word": "quadratic",
        "title": "Solving quadratics",
        "content": "Factor $x^2 - 5x + 6 = 0$ into $(x - 2)(x - 3) = 0$, so $x = 2$ or $x = 3$.",
        "card": ("Solve $x^2 - 5x + 6 = 0$", "Factor into $(x - 2)(x - 3) = 0$, so $x = 2$ or $x = 3$"),
        "quiz": ("What are the roots of $x^2 - 4 = 0$?", ["$2$ and $-2$", "$4$", "$2$", "$0$"]),
        "pairs": [("$x = 3$", "$2x = 6$"), ("$x = 5$", "$x - 1 = 4$"), ("$x = 4$", "$3x = 12$")],
    },
    "programming": {
        "word": "python",
        "title": "Loops in Python",
        "content": "A loop repeats its body.\n\n```python\nfor i in range(3):\n    print(i)\n```",
        "card": ("What does this print?\n\n```python\nfor i in range(3):\n    print(i)\n```", "`0`, `1` and `2`, each on its own line"),
        "quiz": ("What does this code print?\n\n```python\nprint(len([4, 5]))\n```", ["`2`", "`4`", "`5`", "`9`"]),
        "pairs": [("2", "`print(1 + 1)`"), ("ab", "`print('a' + 'b')`"), ("3", "`print(len('cat'))`")],
    },
    "history": {
        "word": "treaty",
        "title": "The Peace of Westphalia",
        "content": "The treaty of 1648 ended the Thirty Years' War.",
        "card": ("What did the Peace of Westphalia end?", "The Thirty Years' War, in 1648"),
        "quiz": ("What did the treaties of 1648 lead to?", ["Peace in the Empire", "A new war", "A famine", "A union"]),
        "pairs": [("Peace of Westphalia", "1648"), ("Start of the war", "1618"), ("Battle of Lutzen", "1632")],
    },
    "language": {
        "word": "vocabulary",
        "title": "At the market",
        "content": "**la manzana** means the apple. *Compro una manzana.*",
        "card": ("Compro una **manzana** en el mercado.", "apple. I buy an apple at the market."),
        "quiz": ("Compro una ____ roja.", ["manzana", "comer", "rojo", "mercado"]),
        "pairs": [("manzana", "Como una ____. (apple)"), ("leche", "Bebo ____. (milk)"), ("pan", "Corto el ____. (bread)")],
    },
    "business": {
        "word": "margin",
        "title": "Profit margin",
        "content": "Margin is profit divided by revenue.",
        "card": ("What is a profit margin?", "Profit divided by revenue, so 20 on 100 is 20 percent"),
        "quiz": ("A stall sells 200 and keeps 50. What is its margin?", ["25 percent", "50 percent", "4 percent", "150 percent"]),
        "pairs": [("Revenue", "All the money a shop takes in"), ("Profit", "What is left after costs"), ("Margin", "Profit as a share of revenue")],
    },
    "procedure": {
        "word": "recipe",
        "title": "Baking bread",
        "content": "1. Mix the dough\n2. Let it rise\n3. Shape the loaf\n4. Bake it",
        "card": ("What comes after mixing the dough?", "Let it rise, so the loaf is light"),
        "quiz": ("What must happen before the loaf is shaped?", ["The dough rises", "The loaf bakes", "The loaf cools", "The crust browns"]),
        # The labels are wrong on purpose. The backend numbers the steps itself.
        "pairs": [("Mix the dough", "first"), ("Let it rise", "first"), ("Shape the loaf", "later"), ("Bake it", "last")],
    },
}

CHAT_DIAGRAM = "Here is the idea.\n\n```mermaid\nflowchart TD\n  water[\"Water\"] --> oxygen[\"Oxygen\"]\n```"
CHAT_ANSWER = "The Calvin cycle uses the ATP and NADPH that the light reactions make."


def kind_of(prompt: str) -> str:
    """The kind of material a study prompt names, or the kind of the text in a sectioning prompt."""
    if "structured study sections" in prompt:
        # The instructions name every kind, so only the document itself counts.
        quoted = re.search(r'"""(.*?)"""', prompt, flags=re.DOTALL)
        text = (quoted.group(1) if quoted else "").lower()
        return next((kind for kind, sample in KIND_SAMPLES.items() if sample["word"] in text), "")
    named = re.search(r"^Kind of material: (.+?)\. Difficulty:", prompt, flags=re.MULTILINE)
    return next((kind for kind in KIND_SAMPLES if named and study_kinds.KINDS[kind] == named.group(1)), "")


def sample_reply(sample: dict, kind: str, p: str) -> str:
    """The reply for one kind of material, or an empty string when the general one will do."""
    if "structured study sections" in p:
        return json.dumps({
            "title": sample["title"], "summary": sample["content"], "kind": kind,
            "sections": [{
                "title": sample["title"], "content": f"## {sample['title']}\n\n{sample['content']}",
                "concepts": [], "prerequisites": [], "estimated_read_min": 3, "kind": kind, "level": "intro",
            }],
            "knowledge_graph": {"concepts": []},
        })
    if "flashcards" in p:
        return json.dumps([{"front": sample["card"][0], "back": sample["card"][1]}])
    if "comprehension quiz" in p:
        question, options = sample["quiz"]
        return json.dumps([{"question": question, "options": options, "correctOptionIndex": 0, "explanation": sample["content"]}])
    if "mini-game" in p:
        challenges = [{"task": task, "solution": solution, "uiType": "drag-drop"} for task, solution in sample["pairs"]]
        return json.dumps({"id": "g", "type": "mini-game", "data": {"title": sample["title"], "challenges": challenges}})
    return ""


def reply_for(prompt: str) -> str:
    """The canned reply for one prompt."""
    p = prompt.lower()
    kind = kind_of(prompt)
    if kind:
        reply = sample_reply(KIND_SAMPLES[kind], kind, p)
        if reply:
            return reply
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
    if "mermaid" in p:
        return CHAT_DIAGRAM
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
