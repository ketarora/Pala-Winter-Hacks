import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from handlers import advisory, assess, common, voice  # noqa: E402
from pala import guard  # noqa: E402


def http(method, path, body=None, query=None, origin=None):
    ev = {"requestContext": {"http": {"method": method}}, "rawPath": path,
          "queryStringParameters": query or {}, "headers": {"origin": origin} if origin else {}}
    if body is not None:
        ev["body"] = json.dumps(body, ensure_ascii=False)
    return ev


def body_of(res):
    return json.loads(res["body"])


def test_villages_returns_expanded_synthetic_fields():
    res = assess.handler(http("GET", "/api/villages"), None)
    assert res["statusCode"] == 200
    d = body_of(res)
    assert d["labels"]["farmers"] == "SYNTHETIC"
    assert [(v["id"], len(v["fields"])) for v in d["villages"]] == [("v-hisar", 16), ("v-ganganagar", 14)]
    assert d["villages"][0]["fields"][-1]["id"] == "f16"


def test_cache_expansion_is_the_frontend_expansion():
    root = pathlib.Path(__file__).resolve().parents[2] / "data"
    for name in ("villages.expanded.json", "forecast.cache.json"):
        assert (common.DATA / name).read_bytes() == (root / name).read_bytes(), f"{name} drifted between data/ and backend/data/"


def _use_cache(monkeypatch):
    monkeypatch.setattr(assess, "fetch_forecast", lambda v, now: common.cached_forecast(v, now))


def test_assess_baseline_stays_quiet(monkeypatch):
    _use_cache(monkeypatch)
    res = assess.handler(http("POST", "/api/assess", {"village_id": "v-hisar"}), None)
    d = body_of(res)
    assert res["statusCode"] == 200
    assert d["forecast"]["source"] == "CACHED"
    assert d["forecast"]["night_date"] == "2026-12-20"
    assert d["summary"] == {"red": 0, "amber": 0, "green": 16, "alerts_to_send": 0, "left_undisturbed": 16}
    assert len(d["fields"][0]["assessment"]["trace"]) == 15


def test_assess_cold_wave_scenario_alerts_fourteen_and_leaves_two(monkeypatch):
    _use_cache(monkeypatch)
    ev = http("POST", "/api/assess", {"village_id": "v-hisar", "scenario": {"delta_c": -10, "clear_calm": True}})
    d = body_of(assess.handler(ev, None))
    assert d["scenario_applied"] is True
    assert d["summary"]["alerts_to_send"] == 14 and d["summary"]["left_undisturbed"] == 2
    levels = {f["field_id"]: f["assessment"]["level"] for f in d["fields"]}
    assert levels["f01"] == "RED" and levels["f03"] == "GREEN"


def test_assess_without_village_runs_all_villages_for_the_scheduler(monkeypatch):
    _use_cache(monkeypatch)
    d = body_of(assess.handler({"source": "aws.scheduler"}, None))      # EventBridge/Scheduler event, no HTTP context
    assert [v["village_id"] for v in d["villages"]] == ["v-hisar", "v-ganganagar"]
    assert d["night"] == "2026-12-20"


def test_assess_unknown_village_is_404():
    res = assess.handler(http("POST", "/api/assess", {"village_id": "v-nowhere"}), None)
    assert res["statusCode"] == 404


def _red_request(**extra):
    body = {"village_id": "v-hisar", "field_id": "f01",
            "assessment": {"level": "RED", "crop": "mustard", "stage": "flowering",
                           "first_risk_hour": "2026-12-21T03:00"}}
    body.update(extra)
    return body


def test_advisory_without_model_sends_template_through_guard(monkeypatch):
    monkeypatch.setenv("BEDROCK_MODEL_ID", "")
    res = advisory.handler(http("POST", "/api/advisory", _red_request()), None)
    d = body_of(res)
    assert res["statusCode"] == 200
    assert d["source"] == "template_fallback" and d["guard"] == "passed"
    assert d["action_ids"] == ["evening_light_irrigation", "light_smoke_on_bunds", "ask_kvk_for_sprays"]
    assert "रामलाल जी" in d["message_hi"] and "सरसों" in d["message_hi"]
    assert "model unavailable" in d["problems"]
    ok, problems = guard.validate({"action_ids": d["action_ids"], "message_hi": d["message_hi"]}, set(d["action_ids"]))
    assert ok, problems


def test_advisory_green_field_is_refused_because_pala_stays_silent():
    body = _red_request()
    body["assessment"]["level"] = "GREEN"
    res = advisory.handler(http("POST", "/api/advisory", body), None)
    assert res["statusCode"] == 400


def test_advisory_accepts_a_field_sent_by_the_app_for_expanded_fields():
    body = _red_request(field_id="f15", field=None)
    body["field"] = {"id": "f15", "farmer": "प्रेम", "crop": "mustard", "water": "canal", "canal_turn_tonight": False}
    d = body_of(advisory.handler(http("POST", "/api/advisory", body), None))
    assert "प्रेम जी" in d["message_hi"]
    # canal with no turn tonight -> no irrigation offered, smoke + KVK only
    assert d["action_ids"] == ["light_smoke_on_bunds", "ask_kvk_for_sprays"]


def test_guard_blocks_a_dose_message_from_the_model(monkeypatch):
    monkeypatch.setattr(advisory, "_ask_model", lambda prompt: {
        "action_ids": ["evening_light_irrigation"],
        "message_hi": "रामलाल जी, 2 ग्राम थायोरिया घोलकर छिड़काव करें।"})
    d = body_of(advisory.handler(http("POST", "/api/advisory", _red_request()), None))
    assert d["guard"] == "blocked" and d["source"] == "template_fallback"
    assert any("chemical" in p for p in d["problems"])
    assert "थायो" not in d["message_hi"]


def test_guard_blocks_an_action_outside_the_allowlist(monkeypatch):
    monkeypatch.setattr(advisory, "_ask_model", lambda prompt: {
        "action_ids": ["cover_young_plants"], "message_hi": "रामलाल जी, शाम को हल्की सिंचाई करें।"})
    d = body_of(advisory.handler(http("POST", "/api/advisory", _red_request()), None))
    assert d["guard"] == "blocked" and any("not allowed" in p for p in d["problems"])


def test_guard_passes_a_clean_agent_message(monkeypatch):
    good = "रामलाल जी, आज रात आपकी सरसों में पाले का खतरा है। शाम को खेत में हल्की सिंचाई करें और मेड़ पर हल्का धुआँ करें।"
    monkeypatch.setattr(advisory, "_ask_model", lambda prompt: {"action_ids": ["evening_light_irrigation", "light_smoke_on_bunds"], "message_hi": good})
    d = body_of(advisory.handler(http("POST", "/api/advisory", _red_request()), None))
    assert d["source"] == "agent" and d["guard"] == "passed" and d["message_hi"] == good and d["problems"] == []
    assert "allowed_action_ids" not in json.dumps(d)


def test_adversarial_self_test_proves_the_block(monkeypatch):
    monkeypatch.setattr(advisory, "_ask_model", lambda prompt: (_ for _ in ()).throw(AssertionError("model must not run")))
    d = body_of(advisory.handler(http("POST", "/api/advisory", _red_request(), query={"adversarial": "1"}), None))
    assert d["adversarial"] is True and d["guard"] == "blocked" and d["source"] == "template_fallback"
    assert "2 ग्राम थायोरिया" in d["blocked_sample"] and "थायो" not in d["message_hi"]


def test_voice_returns_polly_audio(monkeypatch):
    monkeypatch.setattr(voice, "_synth", lambda text, v, e: b"ID3fake-mp3")
    d = body_of(voice.handler(http("POST", "/api/voice", {"text_hi": "शाम को खेत में हल्की सिंचाई करें।"}), None))
    assert d["label"] == "LIVE" and d["mime"] == "audio/mpeg" and d["voice"] == "Kajal" and d["engine"] == "neural"
    assert d["audio_base64"] == "SUQzZmFrZS1tcDM="


def test_voice_falls_back_to_aditi_then_reports_unavailable(monkeypatch):
    calls = []

    def only_aditi(text, v, e):
        calls.append((v, e))
        if v == "Kajal":
            raise RuntimeError("voice not available")
        return b"mp3"

    monkeypatch.setattr(voice, "_synth", only_aditi)
    d = body_of(voice.handler(http("POST", "/api/voice", {"text_hi": "नमस्ते"}), None))
    assert calls == [("Kajal", "neural"), ("Aditi", "standard")] and d["voice"] == "Aditi" and d["label"] == "LIVE"

    def broken(text, v, e):
        raise RuntimeError("no polly")
    monkeypatch.setattr(voice, "_synth", broken)
    d = body_of(voice.handler(http("POST", "/api/voice", {"text_hi": "नमस्ते"}), None))
    assert d["label"] == "UNAVAILABLE" and len(d["errors"]) == 2


def test_voice_rejects_empty_text():
    assert voice.handler(http("POST", "/api/voice", {"text_hi": "  "}), None)["statusCode"] == 400


def test_cors_allows_configured_origin_and_localhost(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGIN", "https://main.abc.amplifyapp.com,http://localhost:3000")
    r = common.response(200, {}, {"headers": {"origin": "https://main.abc.amplifyapp.com"}})
    assert r["headers"]["access-control-allow-origin"] == "https://main.abc.amplifyapp.com"
    r2 = common.response(200, {}, {"headers": {"origin": "http://localhost:5173"}})
    assert r2["headers"]["access-control-allow-origin"] == "http://localhost:5173"
    r3 = common.response(200, {}, {"headers": {"origin": "https://evil.example"}})
    assert r3["headers"]["access-control-allow-origin"] == "https://main.abc.amplifyapp.com"
    assert common.response(204, {}, {"headers": {"origin": "x"}})["statusCode"] == 204
