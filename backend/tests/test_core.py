import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from datetime import date, datetime, timedelta
from pala import engine, guard


def night(temp, cloud=0.0, wind=2.0, rh=45.0, base="2026-12-20"):
    d = datetime.fromisoformat(base + "T18:00")
    return [{"time": (d + timedelta(hours=i)).isoformat(), "temp_c": temp, "cloud_pct": cloud,
             "wind_kmh": wind, "rh_pct": rh} for i in range(15)]  # 18:00 .. 08:00


def test_depression_clear_calm_dry_beats_cloudy_windy_humid():
    a = engine.canopy_depression(0, 2, 40)
    b = engine.canopy_depression(100, 25, 95)
    assert a > 2.0 and b == 0.0


def test_stage_lookup_and_future_sowing_rejected():
    st = engine.crop_stage("mustard", date(2026, 10, 30), date(2026, 12, 20))
    assert st["name"] == "flowering" and st["das"] == 51
    try:
        engine.crop_stage("mustard", date(2027, 1, 1), date(2026, 12, 20)); assert False
    except ValueError:
        pass


def test_same_night_different_crops_different_verdicts():
    n = night(temp=4.0)
    mustard = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), n)
    wheat = engine.assess_field("wheat", date(2026, 11, 20), date(2026, 12, 20), n)
    assert mustard["level"] in ("AMBER", "RED")
    assert wheat["level"] == "GREEN"


def test_scenario_slider_is_monotonic():
    base = night(temp=8.0)
    rank = []
    for d in (0, -3, -6, -9):
        r = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), engine.apply_scenario(base, d))
        rank.append(engine.LEVELS.index(r["level"]))
    assert rank == sorted(rank) and rank[-1] == 2


def test_act_before_is_before_first_risk_and_not_earlier_than_floor():
    r = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), night(temp=1.0))
    first = datetime.fromisoformat(r["first_risk_hour"]); act = datetime.fromisoformat(r["act_before"])
    assert act <= first and (act.hour >= 15 or act.date() == first.date())


def test_clouds_and_wind_reduce_risk():
    clear = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), night(5.0, 0, 2, 40))
    cloudy = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), night(5.0, 100, 20, 90))
    assert clear["min_canopy_c"] < cloudy["min_canopy_c"]


def test_should_alert_restraint():
    now = datetime(2026, 12, 20, 16, 0)
    assert engine.should_alert("GREEN", None, None, now)[0] is False
    assert engine.should_alert("AMBER", None, None, now)[0] is True
    assert engine.should_alert("AMBER", "AMBER", now - timedelta(hours=5), now)[0] is False
    assert engine.should_alert("RED", "AMBER", now - timedelta(hours=5), now)[0] is True
    assert engine.should_alert("AMBER", "AMBER", now - timedelta(hours=21), now)[0] is True


def test_guard_blocks_doses_chemicals_and_unknown_ids():
    ok, _ = guard.validate({"action_ids": ["evening_light_irrigation"], "message_hi": "शाम को हल्की सिंचाई करें।"})
    assert ok
    for bad in ("1 लीटर सल्फ्यूरिक एसिड 1000 लीटर पानी में", "थायोयूरिया 500 ppm छिड़कें", "spray 5 g thiourea"):
        ok, _ = guard.validate({"action_ids": ["evening_light_irrigation"], "message_hi": bad}); assert not ok
    ok, p = guard.validate({"action_ids": ["spray_acid"], "message_hi": "ठीक है"}); assert not ok


def test_guard_allows_clock_times_and_falls_back():
    ok, _ = guard.validate({"action_ids": ["cover_young_plants"], "message_hi": "रात 2 बजे से पहले ढकें।"}); assert ok
    out = guard.safe_or_fallback({"action_ids": ["x"], "message_hi": "5 ग्राम डालें"}, "रामलाल", "सरसों", "RED",
                                 "2026-12-21T01:00", ["evening_light_irrigation", "ask_kvk_for_sprays"])
    assert out["source"] == "template_fallback" and "KVK" in out["message_hi"] and "ग्राम" not in out["message_hi"]


def _multi_day(start="2026-12-20T00:00", n=48, temp=5.0):
    d0 = datetime.fromisoformat(start)
    return [{"time": (d0 + timedelta(hours=i)).isoformat(), "temp_c": temp, "cloud_pct": 0.0,
             "wind_kmh": 2.0, "rh_pct": 40.0} for i in range(n)]


def test_night_window_picks_exactly_one_night_from_48h():
    w = engine.night_window(_multi_day(), date(2026, 12, 20))
    assert len(w) == 15
    assert w[0]["time"] == "2026-12-20T18:00:00" and w[-1]["time"] == "2026-12-21T08:00:00"
    assert all("2026-12-20T09" > h["time"] or h["time"] >= "2026-12-20T18" for h in w)  # no morning-of leftovers


def test_assessment_ignores_other_nights():
    hrs = _multi_day()
    for h in hrs:  # make *this morning* freezing; tonight mild
        if datetime.fromisoformat(h["time"]).date() == date(2026, 12, 20) and datetime.fromisoformat(h["time"]).hour < 9:
            h["temp_c"] = -5.0
        elif datetime.fromisoformat(h["time"]).hour >= 18 or datetime.fromisoformat(h["time"]).hour <= 8:
            h["temp_c"] = 15.0
    n = engine.night_window(hrs, date(2026, 12, 20))
    r = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), n)
    assert r["level"] == "GREEN" and r["first_risk_hour"] is None


def test_act_before_is_never_in_the_past():
    n = night(temp=0.0)  # risk starts at 18:00
    now = datetime(2026, 12, 20, 16, 41)
    r = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), n, now=now)
    assert datetime.fromisoformat(r["act_before"]) >= now and r["risk_already_started"] is False
    r2 = engine.assess_field("mustard", date(2026, 10, 30), date(2026, 12, 20), n, now=datetime(2026, 12, 20, 19, 0))
    assert r2["risk_already_started"] is True


def test_guard_devanagari_matras_digits_and_bare_quantities():
    blocked = ["5 मिली पानी में", "2 किलो डालें", "५ मिली पानी", "आधा किलो डालें", "एक चम्मच मिलाएँ",
               "500 ppm घोल", "यूरिया डालें", "कीटनाशक का स्प्रे करें"]
    for t in blocked:
        ok, _ = guard.validate({"action_ids": ["cover_young_plants"], "message_hi": t}); assert not ok, t


def test_every_template_combination_passes_its_own_guard():
    import itertools
    ids = list(guard.PLAYBOOK)
    for k in range(1, len(ids) + 1):
        for combo in itertools.combinations(ids, k):
            msg = guard.template_message_hi("रामलाल", "सरसों", "RED", "2026-12-21T01:00", list(combo))
            ok, p = guard.validate({"action_ids": list(combo), "message_hi": msg}); assert ok, (combo, p)


# ---------- actions (field reality) ----------
from pala import actions


def test_actions_green_is_silent():
    assert actions.default_actions("GREEN", "tillering", "tubewell") == []


def test_actions_respect_water_and_stage():
    red = actions.default_actions("RED", "flowering", "tubewell")
    assert red == ["evening_light_irrigation", "light_smoke_on_bunds", "ask_kvk_for_sprays"]  # no covering of a flowering crop
    amber_young = actions.default_actions("AMBER", "seedling", "tubewell")
    assert amber_young == ["evening_light_irrigation", "cover_young_plants"]
    canal_not_tonight = actions.default_actions("AMBER", "flowering", "canal", canal_turn_tonight=False)
    assert "evening_light_irrigation" not in canal_not_tonight and "light_smoke_on_bunds" in canal_not_tonight
    canal_tonight = actions.default_actions("AMBER", "flowering", "canal", canal_turn_tonight=True)
    assert "evening_light_irrigation" in canal_tonight
    assert "evening_light_irrigation" not in actions.default_actions("RED", "flowering", "rainfed")


def test_actions_always_in_playbook_and_red_has_kvk_and_cap_of_four():
    for lv in ("AMBER", "RED"):
        for st in ("seedling", "flowering", "heading"):
            for w in ("tubewell", "canal", "rainfed", None):
                ids = actions.default_actions(lv, st, w, True, True)
                assert ids and len(ids) <= 4 and all(i in guard.PLAYBOOK for i in ids)
                assert lv != "RED" or "ask_kvk_for_sprays" in ids


def test_guard_rejects_actions_outside_tonights_allowed_set():
    ok, p = guard.validate({"action_ids": ["evening_light_irrigation"], "message_hi": "ठीक है"},
                           allowed={"light_smoke_on_bunds"})
    assert not ok and any("not allowed" in x for x in p)


# ---------- properties (seeded random, no extra deps) ----------
import random


def test_property_colder_never_lowers_risk_and_cloud_wind_never_raise_it():
    rnd = random.Random(7)
    for _ in range(300):
        crop = rnd.choice(list(engine.CONFIG["crops"]))
        sow = date(2026, 12, 20) - timedelta(days=rnd.randint(0, 140))
        t, c, w, r = rnd.uniform(-2, 14), rnd.uniform(0, 100), rnd.uniform(0, 30), rnd.uniform(20, 100)
        base = night(t, c, w, r)
        lv = lambda n: engine.LEVELS.index(engine.assess_field(crop, sow, date(2026, 12, 20), n)["level"])
        assert lv(night(t - 1.5, c, w, r)) >= lv(base)
        assert engine.canopy_depression(min(100, c + 20), w, r) <= engine.canopy_depression(c, w, r)
        assert engine.canopy_depression(c, w + 5, r) <= engine.canopy_depression(c, w, r)
        assert engine.canopy_depression(c, w, min(100, r + 10)) <= engine.canopy_depression(c, w, r)


# ---------- hindcast plumbing (offline, synthetic series; proves the script runs, not any result) ----------
def test_hindcast_runs_offline_on_synthetic_series():
    import importlib.util
    spec = importlib.util.spec_from_file_location("hc", pathlib.Path(__file__).resolve().parents[1] / "scripts" / "hindcast.py")
    hc = importlib.util.module_from_spec(spec); spec.loader.exec_module(hc)
    d0 = datetime.fromisoformat("2026-12-01T00:00"); hrs = []
    for i in range(24 * 30):
        day = i // 24
        hrs.append({"time": (d0 + timedelta(hours=i)).isoformat(), "temp_c": 12 - (6 if day in (10, 11) else 0),
                    "cloud_pct": 0.0, "wind_kmh": 2.0, "rh_pct": 45.0})
    res = hc.run(hrs, date(2026, 12, 2), date(2026, 12, 28))
    assert res["kind"] == "HINDCAST" and res["nights_assessed"] > 20
    assert all(set(v) == {"RED", "AMBER", "GREEN", "alerts"} for v in res["per_crop"].values())


def test_hour_hi_accepts_both_iso_and_hhmm():
    assert guard.hour_hi("2026-12-20T21:00") == "रात 9 बजे"
    assert guard.hour_hi("21:00") == "रात 9 बजे"
    assert guard.hour_hi("04:00") == "रात 4 बजे"
    assert guard.hour_hi("07:00") == "सुबह 7 बजे"
