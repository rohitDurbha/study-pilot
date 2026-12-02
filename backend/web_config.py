"""Settings and checks that keep the public backend safe to expose.

    FRONTEND_ORIGIN    origins allowed by CORS, comma separated,
                       default "http://localhost:3000"
    MAX_UPLOAD_MB      largest request body in megabytes, default 10, or 4
                       on Vercel, which refuses request bodies over 4.5 MB
    DATA_DIR           folder for the SQLite file and the speech audio,
                       default backend/, or /tmp/studypilot on Vercel, where
                       /tmp is the only writable folder

Only PDF, plain text and Markdown files are accepted, and the content has to
match the extension, so a renamed binary is refused before it reaches the
document processor or a language model.
"""

from __future__ import annotations

import os
from typing import Mapping, Optional

DEFAULT_FRONTEND_ORIGIN = "http://localhost:3000"
DEFAULT_MAX_UPLOAD_MB = 10.0
# Vercel answers a request body over 4.5 MB with its own 413 before Flask sees
# it, so the hosted limit stays below that and the refusal comes back as JSON.
SERVERLESS_MAX_UPLOAD_MB = 4.0
BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
SERVERLESS_DATA_DIR = "/tmp/studypilot"

PDF_EXTENSIONS = (".pdf",)
TEXT_EXTENSIONS = (".txt", ".md", ".markdown")
ALLOWED_EXTENSIONS = PDF_EXTENSIONS + TEXT_EXTENSIONS


class UploadRejected(ValueError):
    """An uploaded file has a type or content the backend does not accept."""


# System variables Vercel sets inside a function, holding host names without
# a scheme. The site is served from the same project as the API, so these are
# allowed too, which saves the deploy from knowing its own address in advance.
VERCEL_HOST_VARIABLES = ("VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_BRANCH_URL", "VERCEL_URL")


def allowed_origins(env: Optional[Mapping[str, str]] = None) -> list[str]:
    """Origins from FRONTEND_ORIGIN and, on Vercel, the site's own addresses."""
    env = os.environ if env is None else env
    raw = env.get("FRONTEND_ORIGIN", "") or DEFAULT_FRONTEND_ORIGIN
    origins = [part.strip().rstrip("/") for part in raw.split(",")]
    if is_serverless(env):
        for name in VERCEL_HOST_VARIABLES:
            host = (env.get(name) or "").strip().rstrip("/")
            if host:
                origins.append(host if host.startswith("https://") else f"https://{host}")
    unique = []
    for origin in origins:
        if origin and origin not in unique:
            unique.append(origin)
    return unique or [DEFAULT_FRONTEND_ORIGIN]


def is_serverless(env: Optional[Mapping[str, str]] = None) -> bool:
    """True inside a Vercel function, where only /tmp can be written."""
    env = os.environ if env is None else env
    return bool((env.get("VERCEL") or "").strip())


def data_dir(env: Optional[Mapping[str, str]] = None) -> str:
    """Folder that holds the SQLite file and the generated speech audio."""
    env = os.environ if env is None else env
    explicit = (env.get("DATA_DIR") or "").strip()
    if explicit:
        return explicit
    return SERVERLESS_DATA_DIR if is_serverless(env) else BACKEND_DIR


def max_upload_bytes(env: Optional[Mapping[str, str]] = None) -> int:
    """Largest request body in bytes, from MAX_UPLOAD_MB."""
    env = os.environ if env is None else env
    raw = (env.get("MAX_UPLOAD_MB") or "").strip()
    default = SERVERLESS_MAX_UPLOAD_MB if is_serverless(env) else DEFAULT_MAX_UPLOAD_MB
    try:
        megabytes = float(raw) if raw else default
    except ValueError as exc:
        raise ValueError(f"MAX_UPLOAD_MB must be a number, got {raw!r}") from exc
    if megabytes <= 0:
        raise ValueError(f"MAX_UPLOAD_MB must be above zero, got {raw!r}")
    return int(megabytes * 1024 * 1024)


def classify_upload(filename: str, data: bytes) -> str:
    """Return "pdf" or "text" for an accepted file, or raise UploadRejected."""
    name = (filename or "").lower()
    if not name.endswith(ALLOWED_EXTENSIONS):
        allowed = ", ".join(ALLOWED_EXTENSIONS)
        raise UploadRejected(f"Only {allowed} files can be uploaded.")

    if name.endswith(PDF_EXTENSIONS):
        if not data.lstrip()[:5].startswith(b"%PDF-"):
            raise UploadRejected("The file ends in .pdf but is not a PDF document.")
        return "pdf"

    if b"\x00" in data:
        raise UploadRejected("The file looks like binary data, not plain text or Markdown.")
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise UploadRejected("Text and Markdown files must be UTF-8 encoded.") from exc
    return "text"
