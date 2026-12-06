"""The fake model server must answer the backend's real prompts with replies it can use."""

import io
import json

import pytest
from sqlalchemy.orm import sessionmaker

import database
import embeddings
import fake_model_server
import llm
import main
from conftest import fresh_engine


@pytest.fixture
def client(monkeypatch):
    engine = fresh_engine()
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine))

    def fake_generate(prompt=None, **kwargs):
        text = fake_model_server.completion({"messages": [{"content": prompt or ""}]})["choices"][0]["message"]["content"]
        return llm.LLMResponse(text=text, provider="groq", model="fake")

    class TinyEmbedder:
        def embed(self, texts, batch_size=256):
            for text in texts:
                yield [float(len(text)), 1.0]

    monkeypatch.setattr(llm, "generate", fake_generate)
    embeddings.set_embedder(TinyEmbedder())
    main.app.config["TESTING"] = True
    with main.app.test_client() as test_client:
        yield test_client
    embeddings.set_embedder(None)
    engine.dispose()


def test_upload_and_every_study_format_get_usable_replies(client):
    resp = client.post(
        "/upload",
        data={"file": (io.BytesIO(b"# Photosynthesis\n\nPlants use light."), "note.md")},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 200
    body = resp.get_json()
    sections = body["data"]["sections"]
    assert [s["title"] for s in sections] == ["Light reactions", "Calvin cycle"]

    payload = {"text": sections[0]["content"], "document_id": body["id"], "section_id": sections[0]["id"]}
    cards = client.post("/generate-flashcards", json=payload).get_json()["data"]["cards"]
    assert cards[0]["front"] and cards[0]["back"]
    questions = client.post("/generate-quiz", json=payload).get_json()["data"]["questions"]
    assert all(0 <= q["correctOptionIndex"] < len(q["options"]) for q in questions)
    assert client.post("/generate-mindmap", json=payload).get_json()["data"]["root"]["children"]
    assert client.post("/generate-mini-game", json=payload).get_json()["data"]["challenges"]


def test_the_server_answers_in_the_chat_completions_shape():
    reply = fake_model_server.completion({"messages": [{"role": "user", "content": "What is ATP?"}]})
    assert reply["choices"][0]["message"]["content"] == fake_model_server.CHAT_ANSWER
    assert reply["usage"]["completion_tokens"] > 0
    json.dumps(reply)
