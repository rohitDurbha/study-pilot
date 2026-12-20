"""Import every backend module once to catch missing packages early.

Run it from a fresh virtual environment after installing requirements.txt.

    python3 check_imports.py

Importing the modules creates the local SQLite file and the static audio
folder, both of which are ignored by git. No network calls are made and no
API key is needed, because llm.py only reads its keys when a request is sent.

Every package in requirements.txt is light enough to install everywhere, so
a normal run should report every module as ok. The --allow-missing flag is
still there for the rare case where you deliberately leave a package out
while debugging, and it reports the affected modules as skipped.
"""

import argparse
import importlib
import os
import sys
import traceback

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))

# Ordered so that shared modules are reported before the ones that use them.
MODULES = [
    "llm",
    "model_budget",
    "embeddings",
    "study_kinds",
    "study_prompts",
    "database",
    "focus_choice",
    "agent_engine",
    "document_processor",
    "knowledge_graph",
    "rag_pipeline",
    "study_agent",
    "eval_harness",
    "json_reply",
    "routes.common",
    "routes.generation",
    "routes.documents",
    "routes.sessions",
    "routes.agent",
    "routes.media",
    "routes.evaluation",
    "main",
    "smoke_llm",
    "reindex_rag",
]


def check(modules, allow_missing):
    """Return a list of (module, reason, allowed) for every failed import."""
    failures = []
    for name in modules:
        try:
            importlib.import_module(name)
        except ModuleNotFoundError as exc:
            missing = (exc.name or "").split(".")[0]
            failures.append((name, f"missing package {missing}", missing in allow_missing))
        except Exception:  # noqa: BLE001 - report anything that breaks an import
            failures.append((name, traceback.format_exc(limit=3).strip(), False))
    return failures


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--allow-missing",
        action="append",
        default=[],
        metavar="PACKAGE",
        help="top-level package that may be absent without failing the run",
    )
    args = parser.parse_args(argv)

    sys.path.insert(0, BACKEND_DIR)

    failures = check(MODULES, set(args.allow_missing))
    failed = {name for name, _, _ in failures}
    for name in MODULES:
        if name not in failed:
            print(f"ok       {name}")
    for name, reason, allowed in failures:
        label = "skipped" if allowed else "FAILED"
        print(f"{label:8} {name}  ({reason})")

    return 1 if any(not allowed for _, _, allowed in failures) else 0


if __name__ == "__main__":
    sys.exit(main())
