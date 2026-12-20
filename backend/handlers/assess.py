"""GET /api/villages and POST /api/assess.

Deterministic: the frost engine decides who is at risk and who is left alone. No LLM runs here.
The restraint rule (20 h cooldown, escalation) reads DynamoDB `pala_alert_state` and only writes when a
real alert is sent. A what-if scenario never writes unless `commit` is true. A scheduled EventBridge call
(no HTTP request context, no village_id) runs every village and commits.
"""
from __future__ import annotations

import os
from datetime import date, datetime

from pala import engine

from .common import body_json, fetch_forecast, now_ist, response, village_by_id, villages


def _table():
    name = os.environ.get("ALERT_TABLE")
    if not name:
        return None
    try:
        import boto3
        return boto3.resource("dynamodb").Table(name)
    except Exception:
        return None


def _state(table, field_id: str):
    if table is None:
        return None
    try:
        item = table.get_item(Key={"field_id": field_id}).get("Item")
        if not item:
            return None
        return item.get("last_level"), datetime.fromisoformat(item["last_alert_at"])
    except Exception:
        return None


def _save_state(table, field_id: str, level: str, now: datetime, night_date: str) -> None:
    if table is None:
        return
    try:
        table.put_item(Item={"field_id": field_id, "last_level": level,
                             "last_alert_at": now.replace(microsecond=0).isoformat(), "night": night_date})
    except Exception:
        pass


def assess_village(village: dict, now: datetime, scenario: dict | None = None, commit: bool = False) -> dict:
    hours, meta = fetch_forecast(village, now)
    night_date = meta["night_date"]
    night = engine.night_window(hours, date.fromisoformat(night_date)) if night_date else []
    scenario_applied = bool(scenario)
    if scenario_applied:
        night = engine.apply_scenario(night, delta_c=float(scenario.get("delta_c") or 0),
                                      clear_calm=bool(scenario.get("clear_calm")))
    table = _table()
    fields = []
    summary = {"red": 0, "amber": 0, "green": 0, "alerts_to_send": 0, "left_undisturbed": 0}
    for f in village["fields"]:
        a = engine.assess_field(f["crop"], date.fromisoformat(f["sowing_date"]), date.fromisoformat(night_date),
                                night, now=now)
        st = _state(table, f["id"])
        send, why = engine.should_alert(a["level"], st[0] if st else None, st[1] if st else None, now)
        if a["level"] == "RED":
            summary["red"] += 1
        elif a["level"] == "AMBER":
            summary["amber"] += 1
        else:
            summary["green"] += 1
        if send:
            summary["alerts_to_send"] += 1
            if not scenario_applied or commit:
                _save_state(table, f["id"], a["level"], now, night_date)
        else:
            summary["left_undisturbed"] += 1
        fields.append({"field_id": f["id"], "assessment": a, "alert": {"send": send, "why": why}})
    return {"village_id": village["id"], "forecast": meta, "scenario_applied": scenario_applied,
            "provisional_thresholds": True, "fields": fields, "summary": summary}


def handler(event, context):
    ctx_http = (event.get("requestContext") or {}).get("http") or {}
    method = (ctx_http.get("method") or event.get("httpMethod") or "POST").upper()
    path = event.get("rawPath") or ""
    if method == "OPTIONS":
        return response(204, {}, event)
    if method == "GET" and path.endswith("/villages"):
        return response(200, {"labels": {"farmers": "SYNTHETIC"}, "villages": villages()}, event)

    body = body_json(event)
    if method == "GET":                       # EventBridge rule or curl GET: query string only
        body = dict(event.get("queryStringParameters") or {})
    scheduled = not ctx_http and not event.get("httpMethod")
    commit = bool(body.get("commit")) or scheduled
    scenario = body.get("scenario")
    scenario = scenario if isinstance(scenario, dict) else None
    now = now_ist()
    vid = body.get("village_id")

    targets = [village_by_id(vid)] if vid else villages()
    if any(t is None for t in targets):
        return response(404, {"error": f"unknown village_id: {vid}"}, event)
    try:
        results = [assess_village(v, now, scenario, commit) for v in targets]
    except (ValueError, KeyError) as exc:
        return response(422, {"error": str(exc)}, event)
    if vid:
        return response(200, results[0], event)
    return response(200, {"night": results[0]["forecast"]["night_date"], "villages": results}, event)
