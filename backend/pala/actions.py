"""Deterministic action selection. The agent may only choose a subset of what this returns.
Field-level reality encoded here (each rule is a design decision, see docs/DECISIONS.md):
- irrigation is not on-demand everywhere: tube-well yes; canal-command areas run on a fixed turn (warabandi / बारी);
  rain-fed has none. So we only offer irrigation when water is actually available tonight.
- covering is for young plants and nurseries, not for a flowering field crop.
- smoke is the fallback when irrigation is impossible, and is added at RED.
- RED always carries the KVK referral (the only place sprays are mentioned)."""
from __future__ import annotations
from .guard import PLAYBOOK

YOUNG_STAGES = {"seedling", "vegetative", "tillering"}


def water_available_tonight(water: str | None, canal_turn_tonight: bool | None) -> bool:
    if water == "tubewell":
        return True
    if water == "canal":
        return bool(canal_turn_tonight)
    return False  # rainfed / unknown -> assume no


def default_actions(level: str, stage: str, water: str | None = None,
                    canal_turn_tonight: bool | None = None, has_cattle: bool = False) -> list[str]:
    if level == "GREEN":
        return []
    ids: list[str] = []
    water_ok = water_available_tonight(water, canal_turn_tonight)
    if water_ok:
        ids.append("evening_light_irrigation")
    if stage in YOUNG_STAGES:
        ids.append("cover_young_plants")
    if level == "RED" or not water_ok:
        ids.append("light_smoke_on_bunds")
    if has_cattle:
        ids.append("shelter_cattle")
    core = [i for i in dict.fromkeys(ids) if i in PLAYBOOK]
    if level == "RED":
        return core[:3] + ["ask_kvk_for_sprays"]   # the KVK referral must never be capped away
    return core[:4]
