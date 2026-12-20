"""LLM proposes, code disposes. Validates agent output; falls back to fixed Hindi templates."""
from __future__ import annotations
import json, re
from datetime import datetime
from pathlib import Path

PLAYBOOK = json.loads((Path(__file__).parent / "playbook.json").read_text(encoding="utf-8"))["actions"]
NUM = r"[0-9\u0966-\u096F]+(?:[.,][0-9\u0966-\u096F]+)?"
UNITS = r"(?:ml|mg|gm|g|kg|l|ltr|litres?|liters?|ppm|%|percent|ग्राम|मिली|लीटर|किलो|प्रतिशत|पीपीएम)"
END = r"(?![\w\u0900-\u097F])"   # \b is wrong for Devanagari matras (they are not \w)
# number + unit, e.g. "5 मिली", "५ ग्राम", "500 ppm"
DOSE_NUM_RE = re.compile(rf"{NUM}\s*{UNITS}{END}", re.I)
# quantity words even without a number, e.g. "आधा किलो", "एक चम्मच"
DOSE_WORD_RE = re.compile(r"(?<![\w\u0900-\u097F])(?:ग्राम|मिली|लीटर|किलो|पीपीएम|चम्मच|ml|mg|kg|ppm|litres?|liters?|grams?|spoons?|teaspoons?|tablespoons?)" + END, re.I)
CHEM_RE = re.compile(r"thiourea|sulph?uric|acid|urea|pesticide|fungicide|insecticide|थायो|सल्फ्यूरिक|एसिड|तेज़ाब|तेजाब|यूरिया|कीटनाशक|फफूंदनाशी|दवाई डाल|स्प्रे", re.I)
URL_RE = re.compile(r"https?://", re.I)


def validate(output: dict, allowed: set[str] | None = None) -> tuple[bool, list[str]]:
    problems = []
    ids = output.get("action_ids")
    msg = output.get("message_hi")
    if not isinstance(ids, list) or not ids:
        problems.append("action_ids missing")
    else:
        for i in ids:
            if i not in PLAYBOOK:
                problems.append(f"unknown action id: {i}")
            elif allowed is not None and i not in allowed:
                problems.append(f"action not allowed for this field tonight: {i}")
    if not isinstance(msg, str) or not msg.strip():
        problems.append("message_hi missing")
    else:
        if DOSE_NUM_RE.search(msg) or DOSE_WORD_RE.search(msg) or CHEM_RE.search(msg):
            problems.append("message contains a chemical name or dose")
        if URL_RE.search(msg):
            problems.append("message contains a link")
        if len(msg) > 600:
            problems.append("message too long")
    return (not problems), problems


def hour_hi(iso: str | None) -> str:
    if not iso:
        return ""
    s = str(iso).strip()
    if "T" in s or " " in s:
        h = datetime.fromisoformat(s).hour
    elif ":" in s and s.split(":", 1)[0].isdigit():
        h = int(s.split(":", 1)[0]) % 24
    else:
        return ""
    if h >= 18:
        return f"रात {h - 12} बजे"
    if h <= 5:
        return f"रात {12 if h == 0 else h} बजे"
    return f"सुबह {h} बजे"


def template_message_hi(farmer: str, crop_hi: str, level: str, first_risk_hour: str | None, action_ids: list[str]) -> str:
    word = "ज़्यादा खतरा" if level == "RED" else "संभावित खतरा"
    when = f", {hour_hi(first_risk_hour)} के आसपास से" if first_risk_hour else ""
    head = f"{farmer} जी, आज रात आपकी {crop_hi} में पाले का {word} है{when}।"
    body = " ".join(PLAYBOOK[i]["hi"] for i in action_ids)
    return f"{head} {body}"


def safe_or_fallback(output: dict, farmer: str, crop_hi: str, level: str,
                     first_risk_hour: str | None, default_ids: list[str]) -> dict:
    ok, problems = validate(output, allowed=set(default_ids))
    if ok:
        return {"source": "agent", "action_ids": output["action_ids"], "message_hi": output["message_hi"], "guard": "passed"}
    return {"source": "template_fallback", "action_ids": default_ids,
            "message_hi": template_message_hi(farmer, crop_hi, level, first_risk_hour, default_ids),
            "guard": "blocked", "problems": problems}
