"""Tests for the live check with the network faked."""

import live_check


def fake_backend(health, cors_origin="https://site.vercel.app", prefix=""):
    calls = []

    def request(url, method="GET", headers=None, timeout=60, body=None):
        calls.append(url)
        if url.endswith(prefix + "/api/tts") and method == "POST":
            return 200, {}, {"url": "data:audio/mpeg;base64," + "A" * 4000}
        if url.endswith(prefix + "/health"):
            return 200, {}, health
        if url.endswith(prefix + "/api/agent/chat") and method == "POST":
            if len((body or {}).get("message", "")) > 2000:
                return 400, {}, {"error": "too long", "reason": "too_long", "limit": 2000}
            return 200, {}, {"response": "Hi", "sources": []}
        if url.endswith(prefix + "/api/agent/decide/focus-drop") and method == "POST":
            options = (body or {}).get("options") or [{}]
            target = options[0].get("type") or "flipcard"
            return 200, {}, {"buttons": [{"action": "switch_content", "content_type": target}]}
        if url.endswith(prefix + "/api/documents"):
            return 200, {}, []
        if method == "OPTIONS":
            return 200, {"Access-Control-Allow-Origin": cors_origin}, None
        return 404, {}, None

    request.calls = calls
    return request


HEALTHY = {"status": "ok", "llm_providers": ["groq"], "storage": "container"}


def healthy_pages(url, timeout=30):
    return 200, "<title>StudyPilot</title>"


def test_api_check_passes_on_a_healthy_backend(capsys):
    env = {"BACKEND_URL": "http://localhost:5005/", "FRONTEND_ORIGIN": "http://localhost:3000"}
    request = fake_backend(HEALTHY, cors_origin="http://localhost:3000")

    assert live_check.api(env, request=request) == 0
    assert all(url.startswith("http://localhost:5005/") for url in request.calls)
    assert "//health" not in "".join(request.calls)


def test_api_check_fails_without_providers_or_with_the_wrong_cors_origin(capsys):
    env = {"BACKEND_URL": "http://localhost:5005", "FRONTEND_ORIGIN": "https://site.vercel.app"}
    request = fake_backend({"status": "ok", "llm_providers": []}, cors_origin="http://localhost:3000")

    assert live_check.api(env, request=request) == 1
    out = capsys.readouterr().out
    assert "provider" in out and "CORS" in out


def test_api_check_fails_when_a_long_chat_message_reaches_the_model(capsys):
    env = {"BACKEND_URL": "http://localhost:5005"}
    healthy = fake_backend(HEALTHY)

    def no_cap(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/agent/chat"):
            return 200, {}, {"response": "Spent a lot of tokens", "sources": []}
        return healthy(url, method, headers, timeout, body)

    assert live_check.api(env, request=no_cap) == 1
    assert "expected 400 with reason 'too_long'" in capsys.readouterr().out


def test_api_check_fails_when_the_focus_drop_route_ignores_the_suggestion(capsys):
    env = {"BACKEND_URL": "http://localhost:5005"}
    healthy = fake_backend(HEALTHY)

    def old_route(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/agent/decide/focus-drop"):
            return 200, {}, {"buttons": [{"action": "switch_content", "content_type": "flipcard"}]}
        return healthy(url, method, headers, timeout, body)

    assert live_check.api(env, request=old_route) == 1
    assert "expected 200 offering 'mini-game'" in capsys.readouterr().out


def test_api_check_needs_a_backend_url(capsys):
    assert live_check.api({}) == 2


def test_api_check_expects_durable_storage_once_turso_is_set(capsys):
    env = {"BACKEND_URL": "http://localhost:5005", "TURSO_DATABASE_URL": "libsql://db.turso.io"}

    assert live_check.api(env, request=fake_backend(HEALTHY)) == 1
    assert "expected 'durable'" in capsys.readouterr().out
    assert live_check.api(env, request=fake_backend({**HEALTHY, "storage": "durable"})) == 0


def test_site_check_loads_the_pages_and_the_api_under_backend(tmp_path, capsys):
    env = {"SITE_URL": "https://site.vercel.app/", "GITHUB_STEP_SUMMARY": str(tmp_path / "summary.md")}
    request = fake_backend(HEALTHY, prefix="/backend")

    assert live_check.site(env, request=request, fetch=healthy_pages, sleep=lambda s: None) == 0
    assert request.calls[0] == "https://site.vercel.app/backend/health"
    assert "https://site.vercel.app/backend/api/documents" in request.calls
    assert "healthy" in (tmp_path / "summary.md").read_text()


def test_site_check_asks_for_speech_and_expects_inline_audio(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}
    request = fake_backend(HEALTHY, prefix="/backend")

    assert live_check.site(env, request=request, fetch=healthy_pages, sleep=lambda s: None) == 0
    assert "https://site.vercel.app/backend/api/tts" in request.calls
    assert "Read aloud answered 200" in capsys.readouterr().out


def test_site_check_reports_speech_that_fails_or_comes_back_empty(capsys):
    inner = fake_backend(HEALTHY, prefix="/backend")
    env = {"SITE_URL": "https://site.vercel.app"}

    def tts_down(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/tts"):
            return 500, {}, {"error": "Cannot connect to host speech.platform.bing.com:443"}
        return inner(url, method=method, headers=headers, timeout=timeout, body=body)

    assert live_check.site(env, request=tts_down, fetch=healthy_pages, sleep=lambda s: None) == 1
    out = capsys.readouterr().out
    assert "POST https://site.vercel.app/backend/api/tts answered 500" in out
    assert "speech.platform.bing.com" in out

    def tts_empty(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/tts"):
            return 200, {}, {"url": "data:audio/mpeg;base64,"}
        return inner(url, method=method, headers=headers, timeout=timeout, body=body)

    assert live_check.site(env, request=tts_empty, fetch=healthy_pages, sleep=lambda s: None) == 1
    assert "no audio" in capsys.readouterr().out


def test_http_request_keeps_the_json_of_an_error_answer(monkeypatch):
    import io

    def urlopen(req, timeout):
        raise live_check.urllib.error.HTTPError(
            req.full_url, 410, "Gone", {"Content-Type": "application/json"},
            io.BytesIO(b'{"reason": "deleted"}'),
        )

    monkeypatch.setattr(live_check.urllib.request, "urlopen", urlopen)
    status, _, body = live_check.http_request("https://x/api/documents/d/restore", method="POST", body={})
    assert (status, body) == (410, {"reason": "deleted"})


def test_http_request_returns_no_body_for_an_error_that_is_not_json(monkeypatch):
    import io

    def urlopen(req, timeout):
        raise live_check.urllib.error.HTTPError(req.full_url, 502, "Bad Gateway", {}, io.BytesIO(b"<html>"))

    monkeypatch.setattr(live_check.urllib.request, "urlopen", urlopen)
    assert live_check.http_request("https://x/health")[::2] == (502, None)


def test_http_request_sends_a_json_body(monkeypatch):
    seen = {}

    class Reply:
        status = 200
        headers = {}

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self):
            return b'{"ok": true}'

    def urlopen(req, timeout):
        seen["data"], seen["type"] = req.data, req.get_header("Content-type")
        return Reply()

    monkeypatch.setattr(live_check.urllib.request, "urlopen", urlopen)
    status, _, body = live_check.http_request("https://x/api/tts", method="POST", body={"text": "hi"})

    assert (status, body) == (200, {"ok": True})
    assert seen == {"data": b'{"text": "hi"}', "type": "application/json"}


def test_site_check_reports_a_broken_page(capsys):
    def broken_dashboard(url, timeout=30):
        return (500, "") if url.endswith("/dashboard") else (200, "StudyPilot")

    env = {"SITE_URL": "https://site.vercel.app"}
    request = fake_backend(HEALTHY, prefix="/backend")
    assert live_check.site(env, request=request, fetch=broken_dashboard, sleep=lambda s: None) == 1
    assert "/dashboard answered 500" in capsys.readouterr().out


def test_site_check_waits_for_a_cold_api_then_gives_up(capsys):
    statuses = iter([None, 504, 200])
    inner = fake_backend(HEALTHY, prefix="/backend")

    def slow_start(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/health") and method == "GET":
            status = next(statuses, 200)
            if status != 200:
                return status, {}, None
        return inner(url, method=method, headers=headers, timeout=timeout, body=body)

    env = {"SITE_URL": "https://site.vercel.app"}
    assert live_check.site(env, request=slow_start, fetch=healthy_pages, sleep=lambda s: None) == 0

    def never_up(url, method="GET", headers=None, timeout=60):
        return None, {}, None

    assert live_check.site(env, request=never_up, fetch=healthy_pages, sleep=lambda s: None) == 1
    assert "never answered /health" in capsys.readouterr().out


def test_site_check_needs_a_site_url(capsys):
    assert live_check.site({}) == 2


def test_production_site_picks_the_short_vercel_alias():
    project = {"targets": {"production": {"alias": ["study-pilot-rohit.vercel.app", "study-pilot.vercel.app"]}}}
    assert live_check.production_site(project) == "https://study-pilot.vercel.app"
    assert live_check.production_site({"alias": [{"domain": "sp.vercel.app"}]}) == "https://sp.vercel.app"
    assert live_check.production_site({}) == ""


def test_site_check_finds_the_site_through_the_vercel_api(tmp_path, capsys):
    inner = fake_backend(HEALTHY, cors_origin="https://study-pilot.vercel.app", prefix="/backend")
    asked = []

    def request(url, method="GET", headers=None, timeout=60, body=None):
        if url.startswith("https://api.vercel.com/"):
            asked.append((url, headers))
            return 200, {}, {"targets": {"production": {"alias": ["study-pilot.vercel.app"]}}}
        return inner(url, method=method, headers=headers, timeout=timeout, body=body)

    env = {"VERCEL_TOKEN": "tok", "GITHUB_OUTPUT": str(tmp_path / "out.txt")}
    assert live_check.site(env, request=request, fetch=healthy_pages, sleep=lambda s: None) == 0
    assert asked == [("https://api.vercel.com/v9/projects/study-pilot", {"Authorization": "Bearer tok"})]
    assert "site_url=https://study-pilot.vercel.app" in (tmp_path / "out.txt").read_text()
    assert inner.calls[0] == "https://study-pilot.vercel.app/backend/health"


def test_site_check_without_a_project_on_vercel_says_so(capsys):
    def request(url, method="GET", headers=None, timeout=60, body=None):
        return 404, {}, {"error": {"code": "not_found"}}

    assert live_check.site({"VERCEL_TOKEN": "tok"}, request=request) == 2
    assert "answered 404" in capsys.readouterr().out


# What GET /api/documents answers in the fakes: two copies of the check's note,
# one left by an earlier run, and a student's own document that must stay.
LISTED = {"documents": [
    {"id": "doc-old", "filename": "live-check-note.md"},
    {"id": "doc-1", "filename": "live-check-note.md"},
    {"id": "doc-student", "filename": "biology.pdf"},
]}


def answer_clean_up(path, method):
    """Answer the clean-up calls, or None for any other path."""
    if path == "/api/documents" and method == "GET":
        return 200, {}, LISTED
    if path.startswith("/api/documents/") and method == "DELETE":
        return 200, {}, {"deleted": True}
    if path == "/api/documents/doc-old/restore" and method == "POST":
        return 410, {}, {"error": "This material was deleted", "reason": "deleted"}
    return None


def upload_backend(upload_status=200, sections_status=200, reindex=None, kind="science"):
    reindex = {"chunks_indexed": 2, "sections": 1} if reindex is None else reindex
    posted = []

    def post_file(url, name, data, timeout=300):
        posted.append((url, name, data))
        if upload_status != 200:
            return upload_status, {"error": "No model could reply", "reason": "model_unavailable"}
        return 200, {"id": "doc-1", "data": {"sections": [{"id": "section-1"}]}}

    def request(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/sections/doc-1"):
            return sections_status, {}, {"sections": [{"id": "section-1", "kind": kind}]}
        if url.endswith("/api/rag/reindex/doc-1") and method == "POST":
            return (200 if reindex.get("chunks_indexed") else 500), {}, reindex
        cleaned = answer_clean_up(url.split("/backend", 1)[-1], method)
        if cleaned:
            request.calls.append((method, url))
            return cleaned
        return 404, {}, None

    request.calls = []

    post_file.posted = posted
    return request, post_file


def test_upload_check_stores_a_note_reads_it_back_and_indexes_it(capsys):
    request, post_file = upload_backend()
    env = {"SITE_URL": "https://site.vercel.app"}

    assert live_check.upload(env, request=request, post_file=post_file) == 0
    url, name, data = post_file.posted[0]
    assert url == "https://site.vercel.app/backend/upload"
    assert name.endswith(".md") and len(data) < 1000
    # Every copy of the note is deleted afterwards, and nothing else.
    deleted = [url.rsplit("/", 1)[1] for method, url in request.calls if method == "DELETE"]
    assert deleted == ["doc-old", "doc-1"]
    assert "Upload check passed" in capsys.readouterr().out


def test_upload_check_fails_when_sections_come_back_without_a_kind(capsys):
    request, post_file = upload_backend(kind=None)

    assert live_check.upload({"SITE_URL": "https://site.vercel.app"}, request=request, post_file=post_file) == 1
    assert "section kinds [None]" in capsys.readouterr().out


def test_upload_check_reports_each_failure(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}

    request, post_file = upload_backend(upload_status=503)
    assert live_check.upload(env, request=request, post_file=post_file) == 1
    assert "model_unavailable" in capsys.readouterr().out

    request, post_file = upload_backend(sections_status=404)
    assert live_check.upload(env, request=request, post_file=post_file) == 1
    assert "until Turso is set up" in capsys.readouterr().out

    request, post_file = upload_backend(reindex={"error": "onnxruntime missing"})
    assert live_check.upload(env, request=request, post_file=post_file) == 1
    assert "embeddings fail" in capsys.readouterr().out


GOOD_FORMATS = {
    "/generate-flashcards": {"type": "flipcard", "data": {"cards": [{"id": "1", "front": "ATP", "back": "Energy"}]}},
    "/generate-quiz": {
        "type": "quiz",
        "data": {"questions": [{"question": "Why?", "options": ["a", "b", "c", "d"], "correctOptionIndex": 1, "explanation": "x"}]},
    },
    "/generate-mindmap": {"type": "mindmap", "data": {"title": "T", "root": {"title": "Root", "children": []}}},
    "/generate-mini-game": {"type": "mini-game", "data": {"challenges": [{"task": "ATP", "solution": "Energy"}]}},
}


def study_backend(formats=None, chat=None, session_status=200, reused_ids=None, restore=None, report=None):
    formats = {**GOOD_FORMATS, **(formats or {})}
    chat = chat if chat is not None else {"response": "ATP and NADPH", "sources": [{"chunk": 1}]}
    calls = []

    uploads = []

    def post_file(url, name, data, timeout=300):
        uploads.append(name)
        if len(uploads) > 1 and reused_ids is not None:
            return 200, {"id": "doc-2", "data": {"sections": [{"id": reused_ids, "content": "Plants make sugar."}]}}
        doc = f"doc-{len(uploads)}"
        section = "section-1" if len(uploads) == 1 else f"{doc}-section-1"
        return 200, {"id": doc, "data": {"sections": [{"id": section, "content": "Plants make sugar."}]}}

    def request(url, method="GET", headers=None, timeout=60, body=None):
        calls.append((method, url, body))
        path = url.split("/backend", 1)[1]
        if path == "/api/sections/doc-1":
            return 200, {}, {"sections": [{"id": "section-1", "kind": "science"}]}
        if path == "/api/rag/reindex/doc-1":
            return 200, {}, {"chunks_indexed": 3}
        if path == "/api/sessions":
            return session_status, {}, ({"id": "session-1"} if session_status == 200 else {"error": "Document not found"})
        if path in formats:
            reply = formats[path]
            return (reply if isinstance(reply, tuple) else (200, {}, reply))
        if path == "/api/agent/chat":
            return 200, {}, chat
        if path == "/api/sessions/session-1/focus":
            return 200, {}, {"recorded": len(body["events"]), "switches": len(body["switches"])}
        if path == "/api/sessions/session-1/distraction":
            return 200, {}, {"ok": True}
        if path == "/api/sessions/session-1/end":
            return 200, {}, report if report is not None else {
                "avg_focus_score": 70, "distraction_count": 1, "content_switches": 1,
            }
        cleaned = answer_clean_up(path, method)
        if cleaned:
            return cleaned
        if path.startswith("/api/documents/") and path.endswith("/restore"):
            return restore if restore is not None else (200, {}, {"restored": True, "sections": len(body["sections"])})
        return 404, {}, None

    request.calls = calls
    post_file.uploads = uploads
    return request, post_file


def test_study_check_walks_every_format_and_the_agent(capsys):
    request, post_file = study_backend()
    pauses = []
    env = {"SITE_URL": "https://site.vercel.app", "STUDY_PAUSE_SECONDS": "3"}

    assert live_check.study(env, request=request, post_file=post_file, sleep=pauses.append) == 0
    paths = [url.split("/backend", 1)[1] for method, url, _ in request.calls]
    # The check ends by listing documents and deleting every copy of its note.
    assert paths[-4:] == ["/api/documents", "/api/documents/doc-old", "/api/documents/doc-1", "/api/documents/doc-old/restore"]
    assert [m for m, _, _ in request.calls][-3:] == ["DELETE", "DELETE", "POST"]
    assert request.calls[-1][1].endswith("/api/documents/doc-old/restore")
    paths = paths[:-4]
    assert paths[-10:-1] == [
        "/generate-flashcards", "/generate-quiz", "/generate-mindmap", "/generate-mini-game",
        "/api/agent/chat", "/api/sessions/session-1/focus", "/api/sessions/session-1/distraction",
        "/api/sessions/session-1/end", "/api/sessions/session-1/end",
    ]
    # The last call restores the note under a new id after the second upload.
    assert paths[-1].startswith("/api/documents/doc-") and paths[-1].endswith("/restore")
    generate = [body for _, url, body in request.calls if "/generate-" in url]
    assert all(b == {"text": "Plants make sugar.", "document_id": "doc-1", "section_id": "section-1"} for b in generate)
    chat = next(body for _, url, body in request.calls if url.endswith("/api/agent/chat"))
    assert chat["sessionId"] == "session-1" and chat["pipeline"] == "rag"
    # One pause before each of the six model calls after the first upload.
    assert pauses == [3.0] * 6
    assert len(post_file.uploads) == 2
    assert "Study check passed" in capsys.readouterr().out


def test_study_check_reports_formats_the_dashboard_cannot_draw(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}
    broken = {
        "/generate-flashcards": {"data": {"cards": []}},
        "/generate-quiz": {"data": {"questions": [{"question": "Q", "options": ["a", "b"], "correctOptionIndex": 4}]}},
        "/generate-mindmap": {"id": "x", "title": "No wrapper"},
        "/generate-mini-game": (503, {}, {"error": "rate limited", "reason": "model_unavailable"}),
    }
    request, post_file = study_backend(formats=broken)

    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    out = capsys.readouterr().out
    assert "no cards with a front and a back" in out
    assert "valid correctOptionIndex" in out
    assert "no data object" in out
    assert "/generate-mini-game answered 503" in out


def test_study_check_expects_rag_sources_and_a_session(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}

    request, post_file = study_backend(chat={"response": "I am not sure", "sources": []})
    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    assert "without any sources" in capsys.readouterr().out

    request, post_file = study_backend(session_status=404)
    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    out = capsys.readouterr().out
    assert "POST /api/sessions answered 404" in out
    assert "/end" not in "".join(url for _, url, _ in request.calls)


def test_study_check_totals_the_model_usage_headers(capsys):
    request, post_file = study_backend()

    def with_usage(url, method="GET", headers=None, timeout=60, body=None):
        status, _, reply = request(url, method=method, headers=headers, timeout=timeout, body=body)
        if "/generate-" in url or url.endswith("/api/agent/chat"):
            return status, {"X-Model-Usage": "groq calls=1 in=500 out=700"}, reply
        return status, {}, reply

    env = {"SITE_URL": "https://site.vercel.app"}
    assert live_check.study(env, request=with_usage, post_file=post_file, sleep=lambda s: None) == 0
    assert "groq 5 calls, 2500 input and 3500 output tokens" in capsys.readouterr().out


def test_add_usage_parses_several_providers():
    totals = live_check.add_usage({}, "gemini calls=1 in=10 out=20, groq calls=2 in=5 out=x")
    assert totals == {"gemini": [1, 10, 20], "groq": [2, 5, 0]}


def test_study_check_fails_when_a_second_upload_reuses_section_ids(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}
    request, post_file = study_backend(reused_ids="section-1")

    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    assert "reused the section ids" in capsys.readouterr().out


def test_restore_check_copies_the_sections_under_a_new_document_id(capsys):
    sent = []

    def request(url, method="GET", headers=None, timeout=60, body=None):
        sent.append((method, url, body))
        return 200, {}, {"id": "doc-new", "restored": True, "sections": 2}

    sections = [{"id": "doc-old-section-1", "title": "A", "content": "a"}, {"id": "section-2", "title": "B", "content": "b"}]
    assert live_check.restore_check("https://site/backend", "doc-old", sections, request=request, new_id="doc-new") == []
    method, url, body = sent[0]
    assert (method, url) == ("POST", "https://site/backend/api/documents/doc-new/restore")
    assert [s["id"] for s in body["sections"]] == ["doc-new-section-1", "doc-new-section-2"]
    assert body["filename"] == live_check.UPLOAD_NAME


def test_restore_check_with_a_generated_id_matches_what_the_backend_accepts():
    import re
    from routes.documents import DOC_ID_PATTERN

    seen = []
    live_check.restore_check("https://site/backend", "doc-1", [{"id": "doc-1-section-1"}],
                             request=lambda url, **kw: seen.append(url) or (200, {}, {"restored": True, "sections": 1}))
    doc_id = re.search(r"/api/documents/([^/]+)/restore", seen[0]).group(1)
    assert DOC_ID_PATTERN.match(doc_id)


def test_study_check_fails_when_a_restore_is_refused(capsys):
    env = {"SITE_URL": "https://site.vercel.app"}
    request, post_file = study_backend(restore=(404, {}, None))

    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    assert "a lost document cannot come back" in capsys.readouterr().out


def test_clean_up_fails_when_a_deleted_note_can_be_restored(capsys):
    def request(url, method="GET", headers=None, timeout=60, body=None):
        path = url.split("/backend", 1)[1]
        if path.endswith("/restore"):
            return 200, {}, {"id": "doc-old", "restored": True}
        return answer_clean_up(path, method) or (404, {}, None)

    problems = live_check.clean_up("https://site/backend", request=request)
    assert len(problems) == 1 and "could bring it back" in problems[0]


def test_clean_up_with_no_notes_does_not_try_a_restore():
    calls = []

    def request(url, method="GET", headers=None, timeout=60, body=None):
        calls.append((method, url))
        return 200, {}, {"documents": []}

    assert live_check.clean_up("https://site/backend", request=request) == []
    assert calls == [("GET", "https://site/backend/api/documents")]


def test_study_check_fails_when_the_session_report_loses_the_readings(capsys):
    request, post_file = study_backend(report={"avg_focus_score": 0, "distraction_count": 1, "content_switches": 0})
    env = {"SITE_URL": "https://site.vercel.app", "STUDY_PAUSE_SECONDS": "0"}

    assert live_check.study(env, request=request, post_file=post_file, sleep=lambda s: None) == 1
    out = capsys.readouterr().out
    assert "session report would be wrong" in out
    assert "'avg_focus_score': 0" in out and "'content_switches': 0" in out


def test_the_log_says_what_the_model_added_to_the_sections():
    sections = [
        {"content": "| a |\n| --- |", "key_ideas": {"big_idea": "x"}, "visuals": [{"type": "diagram"}]},
        {"content": "text", "key_ideas": None, "visuals": None},
    ]
    assert live_check.extras_line(sections) == (
        "Of 2 sections, 1 have key ideas and 1 kept a table. Visuals: diagram"
    )
    assert live_check.extras_line([]).endswith("none")
