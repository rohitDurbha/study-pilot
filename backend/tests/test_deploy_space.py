"""Tests for the Hugging Face Space deploy script with the Hub and network faked."""

import deploy_space


class FakeApi:
    def __init__(self):
        self.calls = []
        self.uploaded = None

    def whoami(self):
        return {"name": "RohitD"}

    def create_repo(self, repo_id, **kwargs):
        self.calls.append(("create_repo", repo_id, kwargs))

    def add_space_secret(self, repo_id, key, value):
        self.calls.append(("secret", key))

    def add_space_variable(self, repo_id, key, value):
        self.calls.append(("variable", key, value))

    def upload_folder(self, repo_id, folder_path, **kwargs):
        from pathlib import Path

        self.uploaded = sorted(p.name for p in Path(folder_path).iterdir())
        self.card = (Path(folder_path) / "README.md").read_text(encoding="utf-8")


def test_space_host_follows_the_hugging_face_naming():
    assert deploy_space.space_host("Some_User/study.pilot") == "some-user-study-pilot.hf.space"


def test_deploy_refuses_without_the_needed_secrets(capsys):
    assert deploy_space.deploy({}, api=FakeApi()) == 1
    out = capsys.readouterr().out
    assert "HF_TOKEN" in out and "GROQ_API_KEY or GEMINI_API_KEY" in out


def test_deploy_copies_keys_and_uploads_the_backend_without_local_files(tmp_path):
    api = FakeApi()
    out_file = tmp_path / "out.txt"
    env = {
        "HF_TOKEN": "hf_x",
        "GROQ_API_KEY": "gsk_x",
        "FRONTEND_ORIGIN": "https://study-pilot.vercel.app",
        "GITHUB_OUTPUT": str(out_file),
    }

    assert deploy_space.deploy(env, api=api) == 0

    assert ("create_repo", "RohitD/study-pilot", {"repo_type": "space", "space_sdk": "docker", "exist_ok": True}) in api.calls
    assert ("secret", "GROQ_API_KEY") in api.calls
    assert ("secret", "GEMINI_API_KEY") not in api.calls
    assert ("variable", "FRONTEND_ORIGIN", "https://study-pilot.vercel.app") in api.calls
    assert not any(c[0] == "variable" and c[1] == "GEMINI_MODEL" for c in api.calls)
    assert {"Dockerfile", "main.py", "requirements.txt", "routes", "README.md"} <= set(api.uploaded)
    assert not {"tests", "deploy_space.py", ".env", "studybuddy.db"} & set(api.uploaded)
    assert "sdk: docker" in api.card and "app_port: 7860" in api.card
    assert "url=https://rohitd-study-pilot.hf.space" in out_file.read_text()


def test_wait_stops_on_a_build_error():
    result = deploy_space.wait(
        {"HF_SPACE_REPO_ID": "a/b"},
        sleep=lambda s: None,
        request=lambda *a, **k: (None, {}, None),
        stage_of=lambda rid: "BUILD_ERROR",
    )
    assert result == 1


def test_wait_returns_once_the_space_runs_and_answers():
    stages = iter(["BUILDING", "RUNNING"])
    statuses = iter([None, 200])
    result = deploy_space.wait(
        {"HF_SPACE_REPO_ID": "a/b"},
        sleep=lambda s: None,
        request=lambda *a, **k: (next(statuses), {}, None),
        stage_of=lambda rid: next(stages),
    )
    assert result == 0


def fake_backend(health, cors_origin="https://site.vercel.app"):
    def request(url, method="GET", headers=None, timeout=60):
        if url.endswith("/health"):
            return 200, {}, health
        if url.endswith("/api/documents"):
            return 200, {}, []
        if method == "OPTIONS":
            return 200, {"Access-Control-Allow-Origin": cors_origin}, None
        return 404, {}, None

    return request


def test_check_passes_on_a_healthy_backend(capsys):
    env = {"HF_SPACE_REPO_ID": "a/b", "FRONTEND_ORIGIN": "https://site.vercel.app"}
    assert deploy_space.check(env, request=fake_backend({"status": "ok", "llm_providers": ["groq"]})) == 0


def test_check_uses_backend_url_instead_of_the_space(capsys):
    seen = []
    inner = fake_backend({"status": "ok", "llm_providers": ["groq"]}, cors_origin="http://localhost:3000")

    def request(url, method="GET", headers=None, timeout=60):
        seen.append(url)
        return inner(url, method=method, headers=headers, timeout=timeout)

    env = {"BACKEND_URL": "http://localhost:7860/", "FRONTEND_ORIGIN": "http://localhost:3000"}
    assert deploy_space.check(env, request=request) == 0
    assert seen and all(url.startswith("http://localhost:7860/") for url in seen)
    assert "//health" not in "".join(seen)


def test_check_fails_without_providers_or_with_the_wrong_cors_origin(capsys):
    env = {"HF_SPACE_REPO_ID": "a/b", "FRONTEND_ORIGIN": "https://site.vercel.app"}
    request = fake_backend({"status": "ok", "llm_providers": []}, cors_origin="http://localhost:3000")

    assert deploy_space.check(env, request=request) == 1
    out = capsys.readouterr().out
    assert "provider" in out and "CORS" in out


class FakeVariable:
    def __init__(self, value):
        self.value = value


class OriginApi(FakeApi):
    def __init__(self, current=None):
        super().__init__()
        self.current = current

    def get_space_variables(self, repo_id):
        return {} if self.current is None else {"FRONTEND_ORIGIN": FakeVariable(self.current)}


def test_set_origin_writes_the_site_and_the_local_dev_server(tmp_path):
    api = OriginApi()
    out_file = tmp_path / "out.txt"
    env = {"HF_TOKEN": "hf_x", "SITE_URL": "https://study-pilot.vercel.app/", "GITHUB_OUTPUT": str(out_file)}

    assert deploy_space.set_origin(env, api=api) == 0

    assert ("variable", "FRONTEND_ORIGIN", "https://study-pilot.vercel.app,http://localhost:3000") in api.calls
    assert "changed=true" in out_file.read_text()


def test_set_origin_leaves_a_correct_value_alone_so_the_space_does_not_restart(tmp_path):
    api = OriginApi(current="https://study-pilot.vercel.app,http://localhost:3000")
    out_file = tmp_path / "out.txt"
    env = {"HF_TOKEN": "hf_x", "SITE_URL": "https://study-pilot.vercel.app", "GITHUB_OUTPUT": str(out_file)}

    assert deploy_space.set_origin(env, api=api) == 0

    assert not any(c[0] == "variable" for c in api.calls)
    assert "changed=false" in out_file.read_text()


def test_set_origin_needs_a_site_url():
    assert deploy_space.set_origin({"HF_TOKEN": "hf_x"}, api=OriginApi()) == 1


def test_deployed_site_skips_the_local_dev_server():
    assert deploy_space.deployed_site("http://localhost:3000, https://sp.vercel.app/") == "https://sp.vercel.app"
    assert deploy_space.deployed_site("http://localhost:3000") == ""
    assert deploy_space.deployed_site(None) == ""


def healthy_pages(url, timeout=30):
    return 200, "<title>StudyBuddy</title>"


def run_live(api, fetch=healthy_pages, cors_origin="https://site.vercel.app", waited=0, tmp_path=None):
    env = {"HF_TOKEN": "hf_x"}
    if tmp_path is not None:
        env["GITHUB_OUTPUT"] = str(tmp_path / "out.txt")
        env["GITHUB_STEP_SUMMARY"] = str(tmp_path / "summary.md")
    return deploy_space.live(
        env,
        api=api,
        request=fake_backend({"status": "ok", "llm_providers": ["groq"]}, cors_origin=cors_origin),
        fetch=fetch,
        wait_for_space=lambda e: waited,
    )


def test_live_finds_both_links_from_the_space_and_passes(tmp_path, capsys):
    api = OriginApi(current="https://site.vercel.app,http://localhost:3000")

    assert run_live(api, tmp_path=tmp_path) == 0

    out = (tmp_path / "out.txt").read_text()
    assert "site_url=https://site.vercel.app" in out
    assert "backend_url=https://rohitd-study-pilot.hf.space" in out
    assert "healthy" in (tmp_path / "summary.md").read_text()


def test_live_fails_when_a_page_breaks_or_cors_is_wrong(capsys):
    api = OriginApi(current="https://site.vercel.app,http://localhost:3000")

    def broken_dashboard(url, timeout=30):
        return (500, "") if url.endswith("/dashboard") else (200, "StudyBuddy")

    assert run_live(api, fetch=broken_dashboard) == 1
    assert "/dashboard answered 500" in capsys.readouterr().out

    assert run_live(api, cors_origin="https://other.example") == 1
    assert "CORS" in capsys.readouterr().out


def test_live_reports_a_missing_frontend_and_a_backend_that_never_wakes(capsys):
    assert run_live(OriginApi(current="http://localhost:3000")) == 1
    assert "frontend deploy has not run yet" in capsys.readouterr().out

    assert run_live(OriginApi(current="https://site.vercel.app"), waited=1) == 1
    assert "never came up" in capsys.readouterr().out


def test_live_needs_the_hf_token(capsys):
    assert deploy_space.live({}, api=OriginApi()) == 1
    assert "HF_TOKEN" in capsys.readouterr().out


def test_deploy_copies_the_turso_settings_as_space_secrets():
    api = FakeApi()
    env = {
        "HF_TOKEN": "hf_x",
        "GEMINI_API_KEY": "g_x",
        "TURSO_DATABASE_URL": "libsql://study-pilot-rohit.turso.io",
        "TURSO_AUTH_TOKEN": "tok",
    }

    assert deploy_space.deploy(env, api=api) == 0

    assert ("secret", "TURSO_DATABASE_URL") in api.calls
    assert ("secret", "TURSO_AUTH_TOKEN") in api.calls
    assert not any(c[0] == "variable" and c[1].startswith("TURSO") for c in api.calls)


def test_check_fails_when_turso_is_set_but_the_space_keeps_data_in_the_container(capsys):
    env = {"BACKEND_URL": "http://localhost:7860", "TURSO_DATABASE_URL": "libsql://db.turso.io"}
    container = fake_backend({"status": "ok", "llm_providers": ["groq"], "storage": "container"})
    durable = fake_backend({"status": "ok", "llm_providers": ["groq"], "storage": "durable"})

    assert deploy_space.check(env, request=container) == 1
    assert "expected 'durable'" in capsys.readouterr().out
    assert deploy_space.check(env, request=durable) == 0
    assert "durable storage" in capsys.readouterr().out
