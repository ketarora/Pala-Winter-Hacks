"""Shared pieces for Pala's Lambda handlers: JSON + CORS replies, IST clock, village data, forecast fetch."""
from __future__ import annotations

import base64
import json
import os
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from pala import engine

ROOT = Path(__file__).resolve().parents[1]      # backend/ inside the Lambda bundle
DATA = ROOT / "data"
IST = timezone(timedelta(hours=5, minutes=30))
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"


def now_ist() -> datetime:
    """Naive IST wall-clock time, the same convention as the engine."""
    return datetime.now(IST).replace(tzinfo=None)


def response(status: int, body: dict, event: dict | None = None) -> dict:
    allowed = [o.strip() for o in os.environ.get("ALLOWED_ORIGIN", "http://localhost:3000").split(",") if o.strip()]
    origin = (((event or {}).get("headers") or {}).get("origin") or "").lower()
    if origin and (origin in [a.lower() for a in allowed] or origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:")):
        allow = origin
    else:
        allow = allowed[0] if allowed else "*"
    return {
        "statusCode": status,
        "headers": {
            "content-type": "application/json; charset=utf-8",
            "access-control-allow-origin": allow,
            "access-control-allow-headers": "content-type",
            "access-control-allow-methods": "GET,POST,OPTIONS",
            "cache-control": "no-store",
        },
        "body": "" if status == 204 else json.dumps(body, ensure_ascii=False),
    }


def body_json(event: dict) -> dict:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except Exception:
            return {}
    try:
        data = json.loads(raw)
    except Exception:
        return {}
    return data if isinstance(data, dict) else {}


def query(event: dict) -> dict:
    return {k: ("" if v is None else v) for k, v in (event.get("queryStringParameters") or {}).items()}


def villages() -> list[dict]:
    """The 16 + 14 demo fields: seed data expanded exactly as the front end does (SYNTHETIC farmers)."""
    path = DATA / "villages.expanded.json"
    return json.loads(path.read_text(encoding="utf-8"))["villages"]


def village_by_id(village_id: str) -> dict | None:
    for v in villages():
        if v["id"] == village_id:
            return v
    return None


def crop_hi(crop: str) -> str:
    return engine.CONFIG["crops"][crop]["hi"]


# ------------------------------------------------------------------ forecast

def _to_hours(hourly: dict) -> list[dict]:
    cols = ("temperature_2m", "relative_humidity_2m", "cloud_cover", "wind_speed_10m")
    lists = [hourly.get(c) if isinstance(hourly.get(c), list) else [] for c in cols]
    out = []
    for i, t in enumerate(hourly.get("time") or []):
        if any(i >= len(col) or col[i] is None for col in lists):
            continue
        temp, rh, cloud, wind = (float(col[i]) for col in lists)
        out.append({"time": str(t)[:16], "temp_c": temp, "rh_pct": rh, "cloud_pct": cloud, "wind_kmh": wind})
    return out


def _complete_nights(hours: list[dict]) -> list[str]:
    times = {h["time"] for h in hours}
    dates = sorted({h["time"][:10] for h in hours})
    return [d for d in dates
            if f"{d}T18:00" in times and f"{(date.fromisoformat(d) + timedelta(days=1)).isoformat()}T08:00" in times]


def _pick_night(hours: list[dict], now: datetime) -> str | None:
    nights = _complete_nights(hours)
    if not nights:
        return None
    target = (now.date() if now.hour >= 8 else now.date() - timedelta(days=1)).isoformat()
    return target if target in nights else nights[0]


def _meta(source: str, fetched_at: str, village: dict, hours: list[dict], now: datetime) -> tuple[list[dict], dict]:
    nd = _pick_night(hours, now)
    nxt = (date.fromisoformat(nd) + timedelta(days=1)).isoformat() if nd else None
    return hours, {
        "source": source, "fetched_at": fetched_at, "lat": village["lat"], "lon": village["lon"],
        "night_date": nd,
        "night_start": f"{nd}T18:00" if nd else None,
        "night_end": f"{nxt}T08:00" if nxt else None,
    }


def cached_forecast(village: dict, now: datetime) -> tuple[list[dict], dict]:
    """Saved Open-Meteo call from data/forecast.cache.json, labelled CACHED."""
    box = json.loads((DATA / "forecast.cache.json").read_text(encoding="utf-8"))[village["id"]]
    return _meta("CACHED", box["fetched_at"], village, _to_hours(box["hourly"]), now)


def fetch_forecast(village: dict, now: datetime, timeout: float = 3.0) -> tuple[list[dict], dict]:
    """Live Open-Meteo hourly forecast for this village point; saved cache on any failure."""
    q = urllib.parse.urlencode({
        "latitude": village["lat"], "longitude": village["lon"],
        "hourly": "temperature_2m,relative_humidity_2m,cloud_cover,wind_speed_10m",
        "timezone": "Asia/Kolkata", "forecast_days": 2,
    })
    try:
        with urllib.request.urlopen(f"{OPEN_METEO}?{q}", timeout=timeout) as r:
            raw = json.loads(r.read().decode("utf-8"))
        hours = _to_hours(raw.get("hourly") or {})
        if _complete_nights(hours):
            return _meta("LIVE", now.replace(microsecond=0).isoformat() + "+05:30", village, hours, now)
    except Exception:
        pass
    return cached_forecast(village, now)
