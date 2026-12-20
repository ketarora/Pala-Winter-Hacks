"""Pala frost engine. Pure, deterministic, no network, no clock.
The LLM never computes risk. It only phrases what this module decided."""
from __future__ import annotations
import json
from datetime import date, datetime, timedelta
from pathlib import Path

_DIR = Path(__file__).parent
CONFIG = json.loads((_DIR / "crops.json").read_text(encoding="utf-8"))
LEVELS = ("GREEN", "AMBER", "RED")


def clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, x))


def canopy_depression(cloud_pct: float, wind_kmh: float, rh_pct: float) -> float:
    """Heuristic drop of canopy temperature below screen (2 m) air temperature.
    Largest on clear, calm, dry nights (radiative cooling). Constants are PROVISIONAL."""
    m = CONFIG["model"]
    clear = 1 - clamp(cloud_pct, 0, 100) / 100
    calm = clamp(1 - wind_kmh / m["wind_mixing_kmh"], 0, 1)
    dry = clamp((m["rh_ref"] - rh_pct) / m["rh_span"], 0, 1)
    return round(m["max_depression_c"] * clear * (0.3 + 0.7 * calm) * (0.5 + 0.5 * dry), 2)


def crop_stage(crop: str, sowing: date, today: date) -> dict:
    if crop not in CONFIG["crops"]:
        raise KeyError(f"unknown crop: {crop}")
    das = (today - sowing).days
    if das < 0:
        raise ValueError("sowing date is in the future")
    stages = CONFIG["crops"][crop]["stages"]
    for st in stages:
        if das <= st["to_das"]:
            return {**st, "das": das}
    return {**stages[-1], "das": das, "name": "past_last_stage"}


def apply_scenario(hours: list[dict], delta_c: float = 0.0, clear_calm: bool = False) -> list[dict]:
    """What-if for the demo slider. Output is always tagged SCENARIO by the caller."""
    out = []
    for h in hours:
        h2 = dict(h)
        h2["temp_c"] = h["temp_c"] + delta_c
        if clear_calm:
            h2["cloud_pct"], h2["wind_kmh"] = 0.0, min(h["wind_kmh"], 3.0)
        out.append(h2)
    return out


def night_window(hours: list[dict], night_date: date, start_hour: int = 18, end_hour: int = 8) -> list[dict]:
    """Keep exactly ONE night: night_date at start_hour .. next day at end_hour (inclusive).
    hours: [{'time': naive local ISO, ...}], may span several days."""
    start = datetime.combine(night_date, datetime.min.time()).replace(hour=start_hour)
    end = datetime.combine(night_date + timedelta(days=1), datetime.min.time()).replace(hour=end_hour)
    return [h for h in hours if start <= datetime.fromisoformat(h["time"]) <= end]


def assess_field(crop: str, sowing: date, today: date, night: list[dict], now: datetime | None = None) -> dict:
    if not night:
        raise ValueError("empty night window")
    st = crop_stage(crop, sowing, today)
    trace, below = [], []
    for h in night:
        dep = canopy_depression(h["cloud_pct"], h["wind_kmh"], h["rh_pct"])
        canopy = round(h["temp_c"] - dep, 2)
        trace.append({"time": h["time"], "air_c": round(h["temp_c"], 2), "depression_c": dep, "canopy_c": canopy})
        if canopy <= st["watch_c"]:
            below.append(h["time"])
    worst = min(trace, key=lambda t: t["canopy_c"])
    if worst["canopy_c"] <= st["danger_c"]:
        level = "RED"
    elif worst["canopy_c"] <= st["watch_c"]:
        level = "AMBER"
    else:
        level = "GREEN"
    m = CONFIG["model"]
    act_before = None
    if below:
        first = datetime.fromisoformat(below[0])
        cand = first - timedelta(hours=m["action_lead_hours"])
        floor = first.replace(hour=m["earliest_action_hour"], minute=0)
        if floor > first:  # first risk hour after midnight -> floor belongs to previous day
            floor -= timedelta(days=1)
        act = max(cand, floor)
        if now is not None and act < now:      # never tell a farmer to act in the past
            act = min(now, first)
        act_before = act.isoformat()
    reasons = [
        f"stage={st['name']} (day {st['das']} after sowing), sensitivity={st['sensitivity']}",
        f"coldest estimated canopy temp {worst['canopy_c']} C at {worst['time']} (air {worst['air_c']} C, depression {worst['depression_c']} C)",
        f"thresholds: watch<={st['watch_c']} C, danger<={st['danger_c']} C (PROVISIONAL)",
    ]
    return {
        "level": level, "crop": crop, "stage": st["name"], "das": st["das"],
        "sensitivity": st["sensitivity"], "min_canopy_c": worst["canopy_c"],
        "min_air_c": min(t["air_c"] for t in trace), "worst_hour": worst["time"],
        "first_risk_hour": below[0] if below else None, "hours_below_watch": len(below),
        "act_before": act_before,
        "risk_already_started": bool(now is not None and below and now >= datetime.fromisoformat(below[0])),
        "thresholds": {"watch_c": st["watch_c"], "danger_c": st["danger_c"]},
        "provisional": True, "reasons": reasons, "trace": trace,
    }


def should_alert(level: str, last_level: str | None, last_alert_at: datetime | None,
                 now: datetime, cooldown_h: int = 20) -> tuple[bool, str]:
    """Restraint rule: stay quiet on GREEN, never repeat inside the cooldown, but always escalate."""
    if level == "GREEN":
        return False, "quiet: no risk for this crop at this stage"
    if last_alert_at is None or last_level is None:
        return True, "first alert for this risk"
    if LEVELS.index(level) > LEVELS.index(last_level):
        return True, "escalation"
    if now - last_alert_at >= timedelta(hours=cooldown_h):
        return True, "cooldown elapsed"
    return False, "suppressed: already alerted within cooldown"
