"""POST /api/voice. Amazon Polly speaks the Hindi message (mp3 returned as base64).
Tries the configured neural voice first, then Aditi (standard) as the documented fallback.
If Polly fails the reply says UNAVAILABLE and the app falls back to browser TTS (labelled SIMULATED).
"""
from __future__ import annotations

import base64
import os

from .common import body_json, response


def _region() -> str:
    return os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1"


def _synth(text: str, voice: str, engine: str) -> bytes:
    import boto3
    polly = boto3.client("polly", region_name=_region())
    r = polly.synthesize_speech(Text=text, VoiceId=voice, Engine=engine, OutputFormat="mp3", LanguageCode="hi-IN")
    return r["AudioStream"].read()


def handler(event, context):
    ctx_http = (event.get("requestContext") or {}).get("http") or {}
    method = (ctx_http.get("method") or event.get("httpMethod") or "POST").upper()
    if method == "OPTIONS":
        return response(204, {}, event)
    text = str(body_json(event).get("text_hi") or "").strip()
    if not text or len(text) > 1500:
        return response(400, {"error": "text_hi missing or longer than 1500 characters"}, event)
    voice = os.environ.get("POLLY_VOICE", "Kajal")
    engine = os.environ.get("POLLY_ENGINE", "neural")
    errors = []
    seen = set()
    for v, e in ((voice, engine), ("Aditi", "standard")):
        if (v, e) in seen:
            continue
        seen.add((v, e))
        try:
            audio = _synth(text, v, e)
            return response(200, {"audio_base64": base64.b64encode(audio).decode("ascii"), "mime": "audio/mpeg",
                                  "voice": v, "engine": e, "label": "LIVE"}, event)
        except Exception as exc:
            errors.append(f"{v}/{e}: {type(exc).__name__}")
    return response(200, {"label": "UNAVAILABLE", "errors": errors}, event)
