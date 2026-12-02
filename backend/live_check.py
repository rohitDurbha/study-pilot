"""Check that the StudyPilot site and its API answer, without calling a model.

The site and the backend share one Vercel project. The pages are served by
Next.js and the Flask API by the Python function in api/index.py, mounted
under /backend. The deploy workflow and the daily Live check workflow run

    python live_check.py site     # load the pages, then call the API under SITE_URL/backend
    python live_check.py api      # call the API at BACKEND_URL (CI uses it on a local copy)

SITE_URL is the address of the site, such as https://study-pilot.vercel.app.
When it is empty the check asks the Vercel API for the production address of
the VERCEL_PROJECT project (default "study-pilot") with VERCEL_TOKEN.
No route that reaches a language model is called, so a check spends none of
the Groq or Gemini free tier quota.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request

BACKEND_PREFIX = "/backend"
DEFAULT_VERCEL_PROJECT = "study-pilot"

# Paths the check loads on the site, with text each page must contain.
SITE_PAGES = (("/", "StudyBuddy"), ("/dashboard", ""))


def http_request(url, method="GET", headers=None, timeout=60):
    """Return (status, headers, parsed JSON or None) without raising on HTTP errors."""
    req = urllib.request.Request(url, method=method, headers={"User-Agent": "study-pilot-live-check", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", "replace")
            status, resp_headers = resp.status, dict(resp.headers)
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers or {}), None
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

    summary = environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"Site {site_url}, API {backend}, " + ("failing" if problems else "healthy") + "\n")
    return report(problems, f"Live check passed for {site_url} and {backend}")


def report(problems, success) -> int:
    if problems:
        print("Live check failed:\n  " + "\n  ".join(problems))
        return 1
    print(success)
    return 0


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    commands = {"site": site, "api": api}
    if command not in commands:
        print(__doc__)
        sys.exit(2)
    sys.exit(commands[command]())
