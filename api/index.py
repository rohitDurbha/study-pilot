"""Vercel entry point for the StudyPilot Flask backend.

vercel.json rewrites every /backend/... request on the site to this function,
and the frontend is built with NEXT_PUBLIC_BACKEND_URL=/backend, so the site
and its API share one origin and one free Vercel project. The app lives in
backend/. Only /tmp can be written inside a function, so the SQLite file, the
speech audio and the downloaded embedding model all go there (see
backend/web_config.py), and they last only as long as the function instance.
"""
import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
sys.path.insert(0, str(BACKEND_DIR))

# huggingface_hub, which fastembed uses to fetch the model, writes its cache
# and lock files under HOME unless told otherwise.
os.environ.setdefault("HF_HOME", "/tmp/huggingface")
os.environ.setdefault("EMBEDDING_CACHE_DIR", "/tmp/fastembed")

from main import app  # noqa: E402
from prefix import StripPrefix  # noqa: E402

PREFIX = "/backend"
app.wsgi_app = StripPrefix(app.wsgi_app, PREFIX)
