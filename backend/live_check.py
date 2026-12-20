"""Check that the StudyPilot site and its API answer, without calling a model.

The site and the backend share one Vercel project. The pages are served by
Next.js and the Flask API by the Python function in api/index.py, mounted
under /backend. The deploy workflow and the daily Live check workflow run

    python live_check.py site     # load the pages, then call the API under SITE_URL/backend
    python live_check.py api      # call the API at BACKEND_URL (CI uses it on a local copy)
    python live_check.py upload   # upload a short note to SITE_URL/backend and read it back
    python live_check.py study    # upload the note, then generate each study format and chat about it

SITE_URL is the address of the site, such as https://study-pilot.vercel.app.
When it is empty the check asks the Vercel API for the production address of
the VERCEL_PROJECT project (default "study-pilot") with VERCEL_TOKEN.
The site and api checks call no route that reaches a language model, so they
spend none of the Groq or Gemini free tier quota. The site check also asks the
backend to read one short sentence aloud through Edge TTS, which is free and
needs no key. The upload check runs once
after each deploy and costs one model call of about 2,000 tokens, because a
text upload is split into sections by a single prompt. It also loads the
embedding model inside the function, which nothing else exercises. The study
check runs the upload and then the four study formats and one agent question
for the first section, then uploads the note once more, about eight model
calls paced 40 seconds apart.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

BACKEND_PREFIX = "/backend"
DEFAULT_VERCEL_PROJECT = "study-pilot"

# Paths the check loads on the site, with text each page must contain.
SITE_PAGES = (("/", "StudyPilot"), ("/dashboard", ""))


def http_request(url, method="GET", headers=None, timeout=60, body=None):
    """Return (status, headers, parsed JSON or None) without raising on HTTP errors.

    body, when given, is sent as JSON.
    """
    headers = {"User-Agent": "study-pilot-live-check", **(headers or {})}
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", "replace")
            status, resp_headers = resp.status, dict(resp.headers)
    except urllib.error.HTTPError as exc:
        # Error answers carry the backend's reason, which the checks report.
        status, resp_headers = exc.code, dict(exc.headers or {})
        try:
            body = exc.read().decode("utf-8", "replace")
        except (OSError, ValueError):
            body = ""
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        return None, {}, None
    try:
        return status, resp_headers, json.loads(body)
    except ValueError:
        return status, resp_headers, None


def fetch_page(url, timeout=30):
    """Return (status, text) for a page, with status None when it cannot be reached."""
    req = urllib.request.Request(url, headers={"User-Agent": "study-pilot-live-check"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, ""
    except (urllib.error.URLError, TimeoutError, ConnectionError):
        return None, ""


def production_site(project: dict) -> str:
    """The shortest production address of a Vercel project, from GET /v9/projects/{name}."""
    production = (project.get("targets") or {}).get("production") or {}
    aliases = [a for a in (production.get("alias") or []) if isinstance(a, str) and a]
    if not aliases:
        aliases = [a.get("domain") for a in (project.get("alias") or []) if isinstance(a, dict) and a.get("domain")]
    if not aliases:
        return ""
    host = sorted(aliases, key=lambda a: (len(a), a))[0]
    return host if host.startswith("https://") else f"https://{host}"


def find_site(environ, request=http_request) -> str:
    """SITE_URL, or the production address Vercel lists for the project."""
    site_url = (environ.get("SITE_URL") or "").strip().rstrip("/")
    if site_url:
        return site_url
    token = (environ.get("VERCEL_TOKEN") or "").strip()
    if not token:
        return ""
    project = (environ.get("VERCEL_PROJECT") or "").strip() or DEFAULT_VERCEL_PROJECT
    status, _, body = request(
        f"https://api.vercel.com/v9/projects/{project}",
        headers={"Authorization": f"Bearer {token}"},
    )
    if status != 200 or not isinstance(body, dict):
        print(f"Vercel answered {status} when asked for the project {project}")
        return ""
    return production_site(body)


OVERSIZED_CHAT_CHARS = 20000


def check_api(base, environ=None, request=http_request) -> list[str]:
    """Call real routes on the backend at base and return what went wrong."""
    environ = os.environ if environ is None else environ
    base = base.strip().rstrip("/")
    problems = []

    status, _, body = request(base + "/health")
    providers = (body or {}).get("llm_providers") or []
    if status != 200 or not providers:
        problems.append(f"GET {base}/health answered {status} with {body}, expected at least one provider")

    storage = (body or {}).get("storage")
    if (environ.get("TURSO_DATABASE_URL") or "").strip() and storage != "durable":
        problems.append(f"TURSO_DATABASE_URL is set but GET /health reports storage {storage!r}, expected 'durable'")

    status, _, body = request(base + "/api/documents")
    if status != 200 or not isinstance(body, (list, dict)):
        problems.append(f"GET {base}/api/documents answered {status} with {body}")

    # A chat message far over the cap must be refused before any model call,
    # so this costs no quota and proves the prompt caps are deployed.
    status, _, body = request(
        base + "/api/agent/chat", method="POST", body={"message": "x" * OVERSIZED_CHAT_CHARS}
    )
    if status != 400 or (body or {}).get("reason") != "too_long":
        problems.append(
            f"POST {base}/api/agent/chat with a {OVERSIZED_CHAT_CHARS} character message answered "
            f"{status} with {str(body)[:200]}, expected 400 with reason 'too_long'"
        )

    # The dashboard sends what helped this student before and the route weighs
    # it against the section kind. A game that clearly helped must beat the
    # quiz a math section would otherwise get.
    # This is deterministic and costs no model call.
    status, _, body = request(
        base + "/api/agent/decide/focus-drop",
        method="POST",
        body={
            "document_id": "live-check",
            "section_id": "s1",
            "content_type": "text",
            "section_kind": "math",
            "options": [{"type": "mini-game", "gain": 20, "tries": 4}, {"type": "quiz", "gain": -5, "tries": 3}],
            "trend": "steady",
            "trend_per_min": 0,
            "study_min": 6,
        },
    )
    offered = ((body or {}).get("buttons") or [{}])[0].get("content_type")
    if status != 200 or offered != "mini-game":
        problems.append(
            f"POST {base}/api/agent/decide/focus-drop where a game helped most answered {status} "
            f"offering {offered!r}, expected 200 offering 'mini-game'"
        )

    origin = (environ.get("FRONTEND_ORIGIN") or "").split(",")[0].strip().rstrip("/")
    if origin:
        status, headers, _ = request(
            base + "/upload",
            method="OPTIONS",
            headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
        )
        allowed = {k.lower(): v for k, v in headers.items()}.get("access-control-allow-origin")
        if allowed != origin:
            problems.append(f"CORS preflight from {origin} got Access-Control-Allow-Origin {allowed!r}")
    return problems


# Read aloud calls Edge TTS from the function, which needs no key and no
# model quota. The site falls back to the browser's own voice when this fails,
# so a broken backend voice is easy to miss without asking for it here.
SPEECH_TEXT = "StudyPilot live check."
MIN_AUDIO_CHARS = 400  # base64 of about 300 bytes, far less than a second of mp3


def check_speech(base, request=http_request) -> list[str]:
    """Ask the backend to read a short sentence and expect audio back."""
    url = base.rstrip("/") + "/api/tts"
    status, _, body = request(url, method="POST", body={"text": SPEECH_TEXT}, timeout=120)
    audio = (body or {}).get("url") or ""
    if status != 200:
        return [f"POST {url} answered {status} with {str(body)[:300]}"]
    payload = audio.split(",", 1)[1] if audio.startswith("data:") and "," in audio else audio
    if len(payload) < MIN_AUDIO_CHARS and audio.startswith("data:"):
        return [f"POST {url} answered 200 with no audio ({len(payload)} base64 characters)"]
    if not audio:
        return [f"POST {url} answered 200 with no audio url"]
    print(f"Read aloud answered 200 with {len(payload)} characters of audio")
    return []


def wait_for_api(base, request=http_request, sleep=time.sleep, attempts=6, pause=20) -> bool:
    """Give a cold function a few tries to answer /health before checking it."""
    for attempt in range(1, attempts + 1):
        status, _, _ = request(base.rstrip("/") + "/health", timeout=120)
        print(f"Attempt {attempt}: GET /health -> {status}")
        if status == 200:
            return True
        if attempt < attempts:
            sleep(pause)
    return False


def api(environ=None, request=http_request) -> int:
    """Check the backend at BACKEND_URL."""
    environ = os.environ if environ is None else environ
    base = (environ.get("BACKEND_URL") or "").strip().rstrip("/")
    if not base:
        print("Set BACKEND_URL to the backend to check.")
        return 2
    problems = check_api(base, environ, request=request)
    return report(problems, f"API check passed at {base}")


def site(environ=None, request=http_request, fetch=fetch_page, sleep=time.sleep) -> int:
    """Load the pages at SITE_URL and check the API mounted under it."""
    environ = os.environ if environ is None else environ
    site_url = find_site(environ, request=request)
    if not site_url:
        print("No site to check. Set SITE_URL, or VERCEL_TOKEN once the project is deployed.")
        return 2
    output = environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"site_url={site_url}\n")
    problems = []
    for path, needle in SITE_PAGES:
        status, text = fetch(site_url + path)
        if status != 200 or (needle and needle not in text):
            problems.append(f"GET {site_url}{path} answered {status}" + (f" without {needle!r}" if status == 200 else ""))

    backend = site_url + BACKEND_PREFIX
    if not wait_for_api(backend, request=request, sleep=sleep):
        problems.append(f"the API at {backend} never answered /health")
    else:
        # The site and the API share an origin, and FRONTEND_ORIGIN on the
        # function is set to the site, so the preflight must name it.
        problems += check_api(backend, {**environ, "FRONTEND_ORIGIN": site_url}, request=request)
        problems += check_speech(backend, request=request)

    summary = environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"Site {site_url}, API {backend}, " + ("failing" if problems else "healthy") + "\n")
    return report(problems, f"Live check passed for {site_url} and {backend}")


# A short note, so the section prompt stays small. It ends up as one or two
# sections and a few RAG chunks.
UPLOAD_NAME = "live-check-note.md"
UPLOAD_TEXT = """# Photosynthesis

Plants turn light into chemical energy through photosynthesis. Chlorophyll in
the chloroplasts absorbs mostly red and blue light. The light reactions split
water, release oxygen and make ATP and NADPH. The Calvin cycle then uses that
ATP and NADPH to fix carbon dioxide into sugar. One glucose costs 18 ATP and
12 NADPH.

| Stage | Where | Makes |
| --- | --- | --- |
| Light reactions | Thylakoid | ATP, NADPH, oxygen |
| Calvin cycle | Stroma | Sugar |
"""


def extras_line(sections) -> str:
    """What the model added to the sections, for the workflow log.

    Only printed, because a model may fairly leave a visual out of a short note.
    """
    with_ideas = sum(1 for s in sections if s.get("key_ideas"))
    tables = sum(1 for s in sections if "| ---" in (s.get("content") or "") or "|---" in (s.get("content") or ""))
    visuals = [v.get("type", "?") for s in sections for v in s.get("visuals") or []]
    return (
        f"Of {len(sections)} sections, {with_ideas} have key ideas and {tables} kept a table. "
        f"Visuals: {', '.join(visuals) or 'none'}"
    )


def multipart_upload(url, name, data: bytes, timeout=300):
    """POST one file as multipart form data and return (status, parsed JSON or None)."""
    boundary = "studypilot-live-check-boundary"
    body = (
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
        "Content-Type: text/markdown\r\n\r\n"
    ).encode() + data + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "User-Agent": "study-pilot-live-check"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status, text = resp.status, resp.read().decode("utf-8", "replace")
            spent = _usage_header(dict(resp.headers))
            print(f"{name} cost {spent or 'an unknown number of tokens'}")
    except urllib.error.HTTPError as exc:
        status, text = exc.code, exc.read().decode("utf-8", "replace")
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        return None, {"error": str(exc)}
    try:
        return status, json.loads(text)
    except ValueError:
        return status, {"error": text[:300]}


def upload_note(base, request=http_request, post_file=multipart_upload, clock=time.monotonic):
    """Upload the short note, read it back and index it. Return (problems, doc_id, sections)."""
    problems = []
    start = clock()
    status, body = post_file(base + "/upload", UPLOAD_NAME, UPLOAD_TEXT.encode("utf-8"))
    print(f"POST /upload answered {status} in {clock() - start:.1f}s")
    sections = ((body or {}).get("data") or {}).get("sections") or []
    doc_id = (body or {}).get("id")
    if status != 200 or not doc_id or not sections:
        problems.append(f"POST {base}/upload answered {status} with {str(body)[:300]}")
        return problems, None, []
    print(f"Stored {doc_id} with {len(sections)} sections")
    print(extras_line(sections))

    status, _, stored = request(f"{base}/api/sections/{doc_id}")
    if status != 200:
        problems.append(
            f"GET /api/sections/{doc_id} answered {status} right after the upload. The function keeps "
            "SQLite in /tmp, so a request that reaches another instance cannot see the document "
            "until Turso is set up."
        )
    else:
        kinds = [s.get("kind") for s in (stored or {}).get("sections") or []]
        print(f"Section kinds {kinds}")
        if not kinds or not all(kinds):
            problems.append(f"GET /api/sections/{doc_id} gave the section kinds {kinds}, so the study tools lose the kind of material")

    start = clock()
    status, _, indexed = request(f"{base}/api/rag/reindex/{doc_id}", method="POST", timeout=300)
    print(f"POST /api/rag/reindex answered {status} in {clock() - start:.1f}s with {indexed}")
    if status != 200 or not (indexed or {}).get("chunks_indexed"):
        problems.append(f"POST /api/rag/reindex/{doc_id} answered {status} with {indexed}, so embeddings fail on the site")
    return problems, doc_id, sections


def upload(environ=None, request=http_request, post_file=multipart_upload, clock=time.monotonic) -> int:
    """Upload a short note, then read its sections back and index it for RAG."""
    environ = os.environ if environ is None else environ
    site_url = find_site(environ, request=request)
    if not site_url:
        print("No site to check. Set SITE_URL, or VERCEL_TOKEN once the project is deployed.")
        return 2
    base = site_url + BACKEND_PREFIX
    problems, _, _ = upload_note(base, request=request, post_file=post_file, clock=clock)
    problems += clean_up(base, request=request)
    return report(problems, f"Upload check passed at {base}")


# Pause between the routes that call a model. Groq lists 8K tokens per minute
# for openai/gpt-oss-120b and each generation prompt here is about 500 tokens
# in and at most a few thousand out, so 40 seconds keeps two calls well under
# a minute's allowance even when a reply runs long.
DEFAULT_STUDY_PAUSE_SECONDS = 40.0


def add_usage(totals, header):
    """Add one X-Model-Usage header ("groq calls=1 in=512 out=900, ...") to totals."""
    for part in (header or "").split(","):
        words = part.split()
        if not words:
            continue
        counts = dict(word.split("=", 1) for word in words[1:] if "=" in word)
        spent = totals.setdefault(words[0], [0, 0, 0])
        for i, key in enumerate(("calls", "in", "out")):
            try:
                spent[i] += int(counts.get(key, 0))
            except ValueError:
                pass
    return totals


def _usage_header(headers):
    for name, value in (headers or {}).items():
        if name.lower() == "x-model-usage":
            return value
    return ""


def _shape_problem(kind, body):
    """Return why a generated study format cannot be drawn, or "" when it can."""
    data = (body or {}).get("data") if isinstance(body, dict) else None
    if not isinstance(data, dict):
        return f"{kind} reply has no data object"
    if kind == "flashcards":
        cards = data.get("cards")
        if not cards or not all(isinstance(c, dict) and c.get("front") and c.get("back") for c in cards):
            return "flashcards reply has no cards with a front and a back"
    elif kind == "quiz":
        questions = data.get("questions")
        ok = bool(questions) and all(
            isinstance(q, dict)
            and q.get("question")
            and isinstance(q.get("options"), list)
            and len(q["options"]) >= 2
            and isinstance(q.get("correctOptionIndex"), int)
            and 0 <= q["correctOptionIndex"] < len(q["options"])
            for q in questions
        )
        if not ok:
            return "quiz reply has no questions with options and a valid correctOptionIndex"
    elif kind == "mindmap":
        root = data.get("root")
        if not isinstance(root, dict) or not root.get("title") or not isinstance(root.get("children"), list):
            return "mind map reply has no root with a title and children"
    elif kind == "mini game":
        challenges = data.get("challenges")
        if not challenges or not all(isinstance(c, dict) and c.get("task") and c.get("solution") for c in challenges):
            return "mini game reply has no challenges with a task and a solution"
    return ""


STUDY_FORMATS = (
    ("flashcards", "/generate-flashcards"),
    ("quiz", "/generate-quiz"),
    ("mindmap", "/generate-mindmap"),
    ("mini game", "/generate-mini-game"),
)


SESSION_READINGS = {
    "events": [{"score": 80, "contentType": "text"}, {"score": 60, "contentType": "quiz"}],
    "switches": [{"from": "text", "to": "quiz", "focus": 80}],
}


def _check_session_report(request, base, session_id):
    """Send what the dashboard sends during a session, end it and check the report.

    The dashboard posts focus readings, content switches and distractions,
    then ends the session from the End session button and again when the page
    closes, so the second end has to return the same report.
    """
    problems = []
    session = f"{base}/api/sessions/{session_id}"
    status, _, focus = request(session + "/focus", method="POST", body=SESSION_READINGS)
    print(f"POST /api/sessions/{{id}}/focus answered {status} with {focus}")
    if status != 200 or (focus or {}).get("recorded") != 2 or (focus or {}).get("switches") != 1:
        problems.append(f"POST /api/sessions/{session_id}/focus answered {status} with {focus}, expected 2 readings and 1 switch")
    status, _, away = request(session + "/distraction", method="POST", body={"duration_sec": 5})
    if status != 200:
        problems.append(f"POST /api/sessions/{session_id}/distraction answered {status} with {away}")

    status, _, report = request(session + "/end", method="POST", body={})
    print(f"POST /api/sessions/{{id}}/end answered {status} with {report}")
    if status != 200:
        problems.append(f"POST /api/sessions/{session_id}/end answered {status} with {report}")
        return problems
    expected = {"avg_focus_score": 70, "distraction_count": 1, "content_switches": 1}
    wrong = {key: (report or {}).get(key) for key, value in expected.items() if (report or {}).get(key) != value}
    if wrong:
        problems.append(f"The session report has {wrong}, expected {expected}, so the session report would be wrong")
    status, _, again = request(session + "/end", method="POST", body={})
    if status != 200 or again != report:
        problems.append(f"Ending the session a second time answered {status} with {again}, not the first report")
    return problems


def study(environ=None, request=http_request, post_file=multipart_upload, clock=time.monotonic, sleep=time.sleep) -> int:
    """Walk a student's path on the live backend.

    Upload the note, start a study session, generate each study format for
    the first section, ask the agent a question through RAG, end the session
    upload the note a second time and restore it under a new id the way the
    dashboard does after an instance loses it. That is eight model calls (two uploads,
    four formats and one chat, plus a possible fallback), paced by
    STUDY_PAUSE_SECONDS.
    """
    environ = os.environ if environ is None else environ
    site_url = find_site(environ, request=request)
    if not site_url:
        print("No site to check. Set SITE_URL, or VERCEL_TOKEN once the project is deployed.")
        return 2
    base = site_url + BACKEND_PREFIX
    try:
        pause = float(environ.get("STUDY_PAUSE_SECONDS") or DEFAULT_STUDY_PAUSE_SECONDS)
    except ValueError:
        pause = DEFAULT_STUDY_PAUSE_SECONDS

    problems, doc_id, sections = upload_note(base, request=request, post_file=post_file, clock=clock)
    if not doc_id:
        return report(problems + clean_up(base, request=request), "")
    section = sections[0]

    status, _, started = request(f"{base}/api/sessions", method="POST", body={"document_id": doc_id})
    session_id = (started or {}).get("id")
    print(f"POST /api/sessions answered {status}")
    if status != 200 or not session_id:
        problems.append(f"POST /api/sessions answered {status} with {started}")

    usage = {}
    payload = {"text": section.get("content", ""), "document_id": doc_id, "section_id": section.get("id")}
    for kind, path in STUDY_FORMATS:
        sleep(pause)
        start = clock()
        status, headers, body = request(base + path, method="POST", body=payload, timeout=120)
        spent = _usage_header(headers)
        add_usage(usage, spent)
        print(f"POST {path} answered {status} in {clock() - start:.1f}s" + (f", {spent}" if spent else ""))
        if status != 200:
            problems.append(f"POST {path} answered {status} with {str(body)[:300]}")
            continue
        problem = _shape_problem(kind, body)
        if problem:
            problems.append(f"POST {path}: {problem}. Reply was {str(body)[:300]}")

    sleep(pause)
    chat = {
        "message": "What does the Calvin cycle use from the light reactions?",
        "sessionId": session_id,
        "pipeline": "rag",
        "context": {"documentTitle": UPLOAD_NAME},
    }
    start = clock()
    status, headers, answer = request(base + "/api/agent/chat", method="POST", body=chat, timeout=120)
    spent = _usage_header(headers)
    add_usage(usage, spent)
    print(
        f"POST /api/agent/chat answered {status} in {clock() - start:.1f}s with "
        f"{len((answer or {}).get('sources') or [])} sources" + (f", {spent}" if spent else "")
    )
    if status != 200 or not (answer or {}).get("response"):
        problems.append(f"POST /api/agent/chat answered {status} with {str(answer)[:300]}")
    elif session_id and not (answer or {}).get("sources"):
        problems.append("POST /api/agent/chat with the RAG pipeline answered without any sources from the note")

    if session_id:
        problems.extend(_check_session_report(request, base, session_id))

    # A second upload on a warm instance used to fail, because every document
    # numbered its sections section-1, section-2 and the table keys on that id.
    sleep(pause)
    start = clock()
    status, again = post_file(base + "/upload", UPLOAD_NAME, UPLOAD_TEXT.encode("utf-8"))
    print(f"Second POST /upload answered {status} in {clock() - start:.1f}s")
    second = ((again or {}).get("data") or {}).get("sections") or []
    if status != 200 or not second:
        problems.append(f"A second POST {base}/upload answered {status} with {str(again)[:300]}")
    elif {s.get("id") for s in second} & {s.get("id") for s in sections}:
        problems.append("The second upload reused the section ids of the first, so the two documents share progress")

    problems += restore_check(base, doc_id, sections, request=request)
    problems += clean_up(base, request=request)

    for provider, (calls, tokens_in, tokens_out) in sorted(usage.items()):
        print(f"Model usage after the upload: {provider} {calls} calls, {tokens_in} input and {tokens_out} output tokens")
    if not usage:
        print("No X-Model-Usage header came back, so the model usage after the upload is unknown")
    return report(problems, f"Study check passed at {base}")


def restore_check(base, old_id, sections, request=http_request, new_id=None) -> list[str]:
    """Restore the note under a fresh id, the way the dashboard does when the
    instance it reaches has lost a document. It spends no model quota."""
    doc_id = new_id or f"doc-{uuid.uuid4()}"
    prefix = f"{old_id}-"
    copied = [
        {**section, "id": doc_id + "-" + (section["id"][len(prefix):] if section["id"].startswith(prefix) else section["id"])}
        for section in sections
    ]
    body = {"filename": UPLOAD_NAME, "summary": "", "knowledge_graph": None, "sections": copied}
    status, _, reply = request(f"{base}/api/documents/{doc_id}/restore", method="POST", body=body, timeout=300)
    print(f"POST /api/documents/{{id}}/restore answered {status} with {reply}")
    if status != 200 or not (reply or {}).get("restored") or (reply or {}).get("sections") != len(copied):
        return [f"POST /api/documents/{doc_id}/restore answered {status} with {str(reply)[:300]}, so a lost document cannot come back"]
    return []


def clean_up(base, request=http_request) -> list[str]:
    """Delete every copy of the check's note, including any left by earlier runs.

    With durable storage the notes would otherwise pile up in the document
    list that every visitor to the public site sees.
    """
    status, _, listed = request(f"{base}/api/documents")
    if status != 200:
        return [f"GET /api/documents answered {status}, so the check's notes could not be cleaned up"]
    notes = [d["id"] for d in (listed or {}).get("documents") or [] if d.get("filename") == UPLOAD_NAME and d.get("id")]
    problems = []
    for doc_id in notes:
        status, _, reply = request(f"{base}/api/documents/{doc_id}", method="DELETE")
        if status not in (200, 404):
            problems.append(f"DELETE /api/documents/{doc_id} answered {status} with {str(reply)[:200]}")
    print(f"Deleted {len(notes) - len(problems)} of {len(notes)} copies of {UPLOAD_NAME}")
    if notes and not problems:
        problems += deleted_stays_deleted(base, notes[0], request=request)
    return problems


def deleted_stays_deleted(base, doc_id, request=http_request) -> list[str]:
    """A browser that still holds a copy of a deleted note must not bring it back."""
    status, _, reply = request(f"{base}/api/documents/{doc_id}/restore", method="POST", body={"sections": []})
    print(f"POST /api/documents/{{id}}/restore for a deleted note answered {status}")
    if status != 410 or (reply or {}).get("reason") != "deleted":
        return [f"Restoring the deleted {doc_id} answered {status} with {str(reply)[:200]}, so another browser could bring it back"]
    return []


def report(problems, success) -> int:
    if problems:
        print("Live check failed:\n  " + "\n  ".join(problems))
        return 1
    print(success)
    return 0


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    commands = {"site": site, "api": api, "upload": upload, "study": study}
    if command not in commands:
        print(__doc__)
        sys.exit(2)
    sys.exit(commands[command]())
