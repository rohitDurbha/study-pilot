"""Tests for the Vercel setup, which serves the backend as a Python function.

The entry point is imported in a child process with VERCEL set, the way the
function starts, so its settings never leak into the other tests.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

import web_config
from prefix import StripPrefix

REPO = Path(__file__).resolve().parents[2]
BACKEND = REPO / "backend"


def requirement_lines(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    return sorted(line.strip() for line in lines if line.strip() and not line.startswith("#"))


def test_root_requirements_match_the_backend_without_gunicorn():
    backend = [line for line in requirement_lines(BACKEND / "requirements.txt") if not line.startswith("gunicorn")]
    assert requirement_lines(REPO / "requirements.txt") == backend


def test_vercel_json_sends_backend_paths_to_the_function():
    config = json.loads((REPO / "vercel.json").read_text(encoding="utf-8"))
    assert "api/index.py" in config["functions"]
    assert (REPO / "api" / "index.py").exists()
    sources = {rule["source"]: rule["destination"] for rule in config["rewrites"]}
    assert sources == {"/backend": "/api/index", "/backend/:path*": "/api/index"}
    excluded = config["functions"]["api/index.py"]["excludeFiles"]
    assert "node_modules" in excluded and "backend/tests" in excluded


def test_strip_prefix_maps_site_paths_onto_the_app_routes():
    seen = []

    def app(environ, start_response):
        seen.append((environ["PATH_INFO"], environ.get("SCRIPT_NAME", "")))
        return []

    wrapped = StripPrefix(app, "/backend/")
    for path in ("/backend/upload", "/backend", "/backendish", "/api/tts"):
        wrapped({"PATH_INFO": path}, None)
    assert seen == [
        ("/upload", "/backend"),
        ("/", "/backend"),
        ("/backendish", ""),
        ("/api/tts", ""),
    ]


def test_serverless_settings_use_tmp_and_stay_under_the_vercel_body_limit():
    assert web_config.data_dir({}) == web_config.BACKEND_DIR
    assert web_config.data_dir({"VERCEL": "1"}) == "/tmp/studypilot"
    assert web_config.data_dir({"VERCEL": "1", "DATA_DIR": "/data"}) == "/data"
    assert web_config.max_upload_bytes({}) == 10 * 1024 * 1024
    assert web_config.max_upload_bytes({"VERCEL": "1"}) == 4 * 1024 * 1024
    assert web_config.max_upload_bytes({"VERCEL": "1", "MAX_UPLOAD_MB": "2"}) == 2 * 1024 * 1024


FUNCTION_PROBE = r"""
import json, sys
sys.path.insert(0, sys.argv[1])
import importlib.util
spec = importlib.util.spec_from_file_location("vercel_entry", sys.argv[2])
entry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(entry)
import database
client = entry.app.test_client()
out = {
    "health": client.get("/backend/health").get_json(),
    "documents": client.get("/backend/api/documents").status_code,
    "missing": client.get("/backend/nope").status_code,
    "db": str(database.engine.url),
    "limit": entry.app.config["MAX_CONTENT_LENGTH"],
}
print(json.dumps(out))
"""


def test_function_entry_serves_the_api_under_backend_with_data_in_tmp(tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "TURSO_DATABASE_URL", "MAX_UPLOAD_MB")}
    env.update({"VERCEL": "1", "DATA_DIR": str(tmp_path / "data"), "GROQ_API_KEY": "test-placeholder"})
    result = subprocess.run(
        [sys.executable, "-c", FUNCTION_PROBE, str(BACKEND), str(REPO / "api" / "index.py")],
        capture_output=True, text=True, env=env, cwd=tmp_path, timeout=120,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    out = json.loads(result.stdout.strip().splitlines()[-1])
    assert out["health"]["status"] == "ok" and out["health"]["storage"] == "container"
    assert out["documents"] == 200
    assert out["missing"] == 404
    assert out["db"] == f"sqlite:///{tmp_path / 'data' / 'studybuddy.db'}"
    assert (tmp_path / "data" / "studybuddy.db").exists()
    assert out["limit"] == 4 * 1024 * 1024


def test_cors_allows_the_sites_own_vercel_addresses():
    env = {
        "VERCEL": "1",
        "FRONTEND_ORIGIN": "https://study.example",
        "VERCEL_PROJECT_PRODUCTION_URL": "study-pilot.vercel.app",
        "VERCEL_URL": "study-pilot-abc123.vercel.app",
        "VERCEL_BRANCH_URL": "",
    }
    assert web_config.allowed_origins(env) == [
        "https://study.example",
        "https://study-pilot.vercel.app",
        "https://study-pilot-abc123.vercel.app",
    ]
    # Outside Vercel the same variables are ignored.
    assert web_config.allowed_origins({**env, "VERCEL": ""}) == ["https://study.example"]
