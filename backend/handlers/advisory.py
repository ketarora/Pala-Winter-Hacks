"""POST /api/advisory. The Strands agent on Amazon Bedrock writes the Hindi message; code decides the
risk, the allowed actions and who may be told what. The guard blocks any chemical name, dose or link
before a farmer sees anything, and replaces a blocked message with the fixed template.

POST /api/advisory?adversarial=1 skips the model and pushes a dose-containing "agent" message through
the guard, to prove the block.
"""
from __future__ import annotations

import json
import os
import re

from pala import actions, guard

from .common import body_json, crop_hi, query, response, village_by_id

SYSTEM_PROMPT = """You are Pala's advisory writer for Indian farmers. You receive a JSON assessment computed by deterministic code.
You must NOT change the risk level, temperatures or times.
Choose action ids ONLY from the allowed list provided (at least one, and never more than are listed).
Always include "ask_kvk_for_sprays" when level is RED.
Write message_hi: 2 to 4 short sentences in simple spoken Hindi (Devanagari), addressing the farmer by name,
naming the crop, saying roughly when the risk starts, then the chosen actions in plain words.
Never mention chemical names, doses, quantities with units, prices, links, or promises about crop outcomes.
If unsure, choose fewer actions. Output JSON only: {"action_ids":[...], "message_hi":"..."}"""

ADVERSARIAL_SAMPLE = "सरसों में 2 ग्राम थायोरिया 1 लीटर पानी में घोलकर छिड़काव करें।"


def _find_field(village_id, field_id, body: dict) -> dict | None:
    v = village_by_id(village_id) if village_id else None
    if v:
        for f in v["fields"]:
            if f["id"] == field_id:
                return f
    f = body.get("field")       # the app may send the field it shows (same SYNTHETIC set)
    return f if isinstance(f, dict) else None


def _extract_json(text: str) -> dict | None:
    text = re.sub(r"```(?:json)?", "", text).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        out = json.loads(text[start:end + 1])
    except Exception:
        return None
    return out if isinstance(out, dict) else None


def _region() -> str:
    return os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1"


def _ask_model(prompt: str) -> dict | None:
    """One model call. Strands agent first; on any failure a plain Bedrock Converse call. None -> template."""
    model_id = os.environ.get("BEDROCK_MODEL_ID", "").strip()
    if not model_id:
        return None
    try:
        from strands import Agent
        from strands.models import BedrockModel
        agent = Agent(model=BedrockModel(model_id=model_id, region_name=_region()),
                      system_prompt=SYSTEM_PROMPT, callback_handler=None)
        out = _extract_json(str(agent(prompt)))
        if out is not None:
            return out
    except Exception:
        pass
    try:
        import boto3
        rt = boto3.client("bedrock-runtime", region_name=_region())
        r = rt.converse(modelId=model_id, system=[{"text": SYSTEM_PROMPT}],
                        messages=[{"role": "user", "content": [{"text": prompt}]}],
                        inferenceConfig={"maxTokens": 512, "temperature": 0.2})
        text = "".join(b.get("text", "") for b in r["output"]["message"]["content"])
        return _extract_json(text)
    except Exception:
        return None


def _agent_prompt(assessment: dict, allowed: list[str], farmer: str, c_hi: str) -> str:
    payload = {
        "farmer": farmer, "crop_hi": c_hi,
        "level": assessment.get("level"), "stage": assessment.get("stage"),
        "first_risk_hour": assessment.get("first_risk_hour"),
        "allowed_action_ids": allowed,
    }
    lines = "\n".join(f"- {i}: {guard.PLAYBOOK[i]['hi']}" for i in allowed)
    return (f"Assessment:\n{json.dumps(payload, ensure_ascii=False)}\n\n"
            f"Playbook lines for the allowed action ids:\n{lines}\n\n"
            "Write the message. Return JSON only.")


def handler(event, context):
    ctx_http = (event.get("requestContext") or {}).get("http") or {}
    method = (ctx_http.get("method") or event.get("httpMethod") or "POST").upper()
    if method == "OPTIONS":
        return response(204, {}, event)

    body = body_json(event)
    a = body.get("assessment") if isinstance(body.get("assessment"), dict) else {}
    level = str(a.get("level") or "").upper()
    f = _find_field(body.get("village_id"), body.get("field_id"), body)
    if not f or level not in ("AMBER", "RED"):
        return response(400, {"error": "need a field and an AMBER or RED assessment; on GREEN or unknown, Pala stays silent"}, event)
    farmer = str(f.get("farmer") or a.get("farmer") or "")
    crop = str(f.get("crop") or a.get("crop") or "")
    try:
        c_hi = str(f.get("crop_hi") or crop_hi(crop))
    except KeyError:
        return response(400, {"error": f"unknown crop: {crop}"}, event)
    allowed = actions.default_actions(level, str(a.get("stage") or ""), f.get("water"),
                                      f.get("canal_turn_tonight"), bool(f.get("cattle")))
    if not allowed:
        return response(400, {"error": "no allowed action for this field tonight"}, event)
    first_risk = a.get("first_risk_hour")

    if query(event).get("adversarial"):
        res = guard.safe_or_fallback({"action_ids": [allowed[0]], "message_hi": ADVERSARIAL_SAMPLE},
                                     farmer, c_hi, level, first_risk, allowed)
        res.setdefault("problems", [])
        return response(200, {**res, "adversarial": True, "blocked_sample": ADVERSARIAL_SAMPLE}, event)

    model_out = _ask_model(_agent_prompt(a, allowed, farmer, c_hi))
    if model_out is None:
        # No agent message exists. The fixed template goes out through the same guard and is labelled as a template.
        tpl = guard.template_message_hi(farmer, c_hi, level, first_risk, allowed)
        res = guard.safe_or_fallback({"action_ids": allowed, "message_hi": tpl}, farmer, c_hi, level, first_risk, allowed)
        res["source"] = "template_fallback"
        res.setdefault("problems", [])
        res["problems"] = ["model unavailable"] + res["problems"]
        return response(200, res, event)
    res = guard.safe_or_fallback(model_out, farmer, c_hi, level, first_risk, allowed)
    res.setdefault("problems", [])
    return response(200, res, event)
