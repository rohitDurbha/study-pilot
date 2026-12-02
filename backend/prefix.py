"""Serve the Flask app under a path prefix, the way the Vercel site mounts it.

vercel.json rewrites every /backend/... request to the Python function in
api/index.py, and the function still sees the original path. StripPrefix
turns /backend/upload back into the /upload route the app defines, so the
same routes work locally at the root and on the site under /backend.
"""


class StripPrefix:
    def __init__(self, app, prefix: str):
        self.app = app
        self.prefix = "/" + prefix.strip("/")

    def __call__(self, environ, start_response):
        path = environ.get("PATH_INFO", "")
        if path == self.prefix or path.startswith(self.prefix + "/"):
            environ = dict(environ)
            environ["PATH_INFO"] = path[len(self.prefix):] or "/"
            environ["SCRIPT_NAME"] = environ.get("SCRIPT_NAME", "") + self.prefix
        return self.app(environ, start_response)
