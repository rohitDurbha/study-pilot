"""Text to speech and the static audio files it writes.

Locally the audio is written to DATA_DIR/static and served from /static. On
Vercel every request may land on a different function instance with its own
/tmp, so a file written by one request can be missing for the next. There the
audio comes back inline as a data URL instead, with the text capped so the
reply stays under Vercel's 4.5 MB response limit.
"""

import asyncio
import base64
import logging
import os
import tempfile

from flask import Blueprint, jsonify, send_from_directory

from routes.common import json_body
from web_config import data_dir, is_serverless

media_bp = Blueprint("media", __name__)

STATIC_DIR = os.path.join(data_dir(), "static")
TTS_MAX_CHARS = 8000
# Edge TTS writes about 6 KB of mp3 per second of speech, roughly 15 characters.
# 4000 characters is about 1.6 MB of audio, or 2.2 MB once base64 encoded.
INLINE_TTS_MAX_CHARS = 4000
DEFAULT_VOICE = "en-US-JennyNeural"


def synthesize_speech(text: str, voice: str, directory: str) -> str:
    """Write the spoken text to an mp3 file in directory and return its path."""
    import edge_tts

    async def generate():
        communicate = edge_tts.Communicate(text, voice, rate="-10%", pitch="-2Hz", volume="-10%")
        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".mp3", dir=directory)
        tmp.close()
        await communicate.save(tmp.name)
        return tmp.name

    loop = asyncio.new_event_loop()
    try:
        return loop.run_until_complete(generate())
    finally:
        loop.close()


@media_bp.route("/api/tts", methods=["POST"])
def text_to_speech():
    """Generate natural-sounding speech from text using Edge TTS."""
    data = json_body()
    text = data.get("text", "")
    voice = data.get("voice", DEFAULT_VOICE)
    if not text or not isinstance(text, str):
        return jsonify({"error": "No text provided"}), 400
    inline = is_serverless()
    text = text[:INLINE_TTS_MAX_CHARS if inline else TTS_MAX_CHARS]

    try:
        os.makedirs(STATIC_DIR, exist_ok=True)
        filepath = synthesize_speech(text, voice, STATIC_DIR)
        if inline:
            with open(filepath, "rb") as fh:
                audio = base64.b64encode(fh.read()).decode("ascii")
            os.remove(filepath)
            return jsonify({"url": f"data:audio/mpeg;base64,{audio}"})
        return jsonify({"url": f"/static/{os.path.basename(filepath)}"})
    except Exception as e:
        logging.exception("Error generating TTS")
        return jsonify({"error": str(e)}), 500


@media_bp.route("/static/<path:filename>")
def serve_static(filename):
    return send_from_directory(STATIC_DIR, filename)
