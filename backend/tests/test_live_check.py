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
        if url.endswith(prefix + "/api/documents"):
            return 200, {}, []
        if method == "OPTIONS":
            return 200, {"Access-Control-Allow-Origin": cors_origin}, None
        return 404, {}, None

    request.calls = calls
    return request


HEALTHY = {"status": "ok", "llm_providers": ["groq"], "storage": "container"}


def healthy_pages(url, timeout=30):
    return 200, "<title>StudyBuddy</title>"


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
        return (500, "") if url.endswith("/dashboard") else (200, "StudyBuddy")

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


def upload_backend(upload_status=200, sections_status=200, reindex=None):
    reindex = {"chunks_indexed": 2, "sections": 1} if reindex is None else reindex
    posted = []

    def post_file(url, name, data, timeout=300):
        posted.append((url, name, data))
        if upload_status != 200:
            return upload_status, {"error": "No model could reply", "reason": "model_unavailable"}
        return 200, {"id": "doc-1", "data": {"sections": [{"id": "section-1"}]}}

    def request(url, method="GET", headers=None, timeout=60, body=None):
        if url.endswith("/api/sections/doc-1"):
            return sections_status, {}, {"sections": []}
        if url.endswith("/api/rag/reindex/doc-1") and method == "POST":
            return (200 if reindex.get("chunks_indexed") else 500), {}, reindex
        return 404, {}, None

    post_file.posted = posted
    return request, post_file


def test_upload_check_stores_a_note_reads_it_back_and_indexes_it(capsys):
    request, post_file = upload_backend()
    env = {"SITE_URL": "https://site.vercel.app"}

    assert live_check.upload(env, request=request, post_file=post_file) == 0
    url, name, data = post_file.posted[0]
    assert url == "https://site.vercel.app/backend/upload"
    assert name.endswith(".md") and len(data) < 1000
    assert "Upload check passed" in capsys.readouterr().out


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
