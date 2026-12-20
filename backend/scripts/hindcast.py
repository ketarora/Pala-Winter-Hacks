"""Replay a past winter through the SAME engine. Real data, no claims.

  python scripts/hindcast.py --preset jan2006 --out ../data/hindcast.jan2006.json
  python scripts/hindcast.py --lat 29.15 --lon 75.72 --start 2025-11-15 --end 2026-02-15 --out ../data/hindcast.winter2025.json
  python scripts/hindcast.py --fixture some_hours.json --start ... (offline)

Source: Open-Meteo archive (ERA5 reanalysis, ~25 km grid, hourly). This is a hindcast on reanalysis, NOT a test of
forecast skill and NOT validated against crop damage. Sowing dates are ASSUMPTIONS (see SOWING)."""
from __future__ import annotations
import argparse, json, sys, urllib.parse, urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pala import engine  # noqa: E402

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
VARS = "temperature_2m,relative_humidity_2m,cloud_cover,wind_speed_10m"
SOWING = {"mustard": (10, 20), "gram": (11, 1), "potato": (11, 1), "wheat": (11, 15)}  # ASSUMED (month, day)
PRESETS = {"jan2006": dict(lat=29.15, lon=75.72, start="2005-11-15", end="2006-02-15",
                           highlight=("2006-01-08", "2006-01-15"),
                           note="Lok Sabha answer 20.02.2006 reports cold-wave damage to mustard/gram in Haryana in the 2nd week of Jan 2006")}


def fetch_era5(lat: float, lon: float, start: str, end: str) -> list[dict]:
    q = urllib.parse.urlencode({"latitude": lat, "longitude": lon, "start_date": start, "end_date": end,
                                "hourly": VARS, "timezone": "Asia/Kolkata"})
    with urllib.request.urlopen(f"{ARCHIVE}?{q}", timeout=30) as r:
        return to_hours(json.load(r))


def to_hours(payload: dict) -> list[dict]:
    h = payload["hourly"]
    return [{"time": t, "temp_c": h["temperature_2m"][i], "rh_pct": h["relative_humidity_2m"][i],
             "cloud_pct": h["cloud_cover"][i], "wind_kmh": h["wind_speed_10m"][i]}
            for i, t in enumerate(h["time"]) if h["temperature_2m"][i] is not None]


def run(hours: list[dict], start: date, end: date, broadcast_c: float = 4.0, highlight=None) -> dict:
    last: dict[str, tuple[str, datetime]] = {}
    nights, tally = [], {c: {"RED": 0, "AMBER": 0, "GREEN": 0, "alerts": 0} for c in SOWING}
    broadcast_nights = 0
    d = start
    while d <= end:
        win = engine.night_window(hours, d)
        if len(win) >= 12:
            now = datetime.combine(d, datetime.min.time()).replace(hour=16)
            min_air = min(h["temp_c"] for h in win)
            broadcast = min_air <= broadcast_c
            broadcast_nights += broadcast
            row = {"date": d.isoformat(), "min_air_c": round(min_air, 2), "broadcast_style_alert": broadcast, "crops": {}}
            season_year = d.year if d.month >= 7 else d.year - 1
            for crop, (m, dd) in SOWING.items():
                a = engine.assess_field(crop, date(season_year, m, dd), d, win, now=now)
                lv, la = last.get(crop, (None, None))
                send, why = engine.should_alert(a["level"], lv, la, now)
                if send:
                    last[crop] = (a["level"], now)
                tally[crop][a["level"]] += 1
                tally[crop]["alerts"] += int(send)
                row["crops"][crop] = {"level": a["level"], "stage": a["stage"], "min_canopy_c": a["min_canopy_c"],
                                      "first_risk_hour": a["first_risk_hour"], "alert": send, "why": why}
            nights.append(row)
        d += timedelta(days=1)
    return {"source": "Open-Meteo archive (ERA5 reanalysis, ~25 km, hourly)", "kind": "HINDCAST",
            "assumptions": {"sowing_month_day": SOWING, "thresholds": "PROVISIONAL (crops.json)",
                            "broadcast_baseline_c": f"illustrative: any night with min air temp <= {broadcast_c} C; NOT an IMD criterion"},
            "highlight": highlight, "nights_assessed": len(nights), "broadcast_style_alert_nights": broadcast_nights,
            "per_crop": tally, "nights": nights}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", choices=PRESETS); ap.add_argument("--lat", type=float); ap.add_argument("--lon", type=float)
    ap.add_argument("--start"); ap.add_argument("--end"); ap.add_argument("--fixture"); ap.add_argument("--out", required=True)
    ap.add_argument("--broadcast-c", type=float, default=4.0)
    a = ap.parse_args()
    cfg = PRESETS.get(a.preset, {})
    lat, lon = a.lat or cfg.get("lat"), a.lon or cfg.get("lon")
    start, end = a.start or cfg.get("start"), a.end or cfg.get("end")
    if not (start and end) or (not a.fixture and (lat is None or lon is None)):
        ap.error("need --preset or --lat/--lon/--start/--end")
    hours = json.load(open(a.fixture)) if a.fixture else fetch_era5(lat, lon, start, end)
    res = run(hours, date.fromisoformat(start) + timedelta(days=0), date.fromisoformat(end) - timedelta(days=1),
              a.broadcast_c, cfg.get("highlight"))
    res.update({"lat": lat, "lon": lon, "range": [start, end], "note": cfg.get("note")})
    Path(a.out).write_text(json.dumps(res, ensure_ascii=False, indent=1))
    print(f"nights={res['nights_assessed']} broadcast-style={res['broadcast_style_alert_nights']}")
    for c, t in res["per_crop"].items():
        print(f"{c:8s} RED={t['RED']:3d} AMBER={t['AMBER']:3d} GREEN={t['GREEN']:3d} alerts_sent={t['alerts']}")


if __name__ == "__main__":
    main()
