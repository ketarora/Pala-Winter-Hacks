# MODEL CARD — Pala frost engine v0.1

**Intended use:** advisory nudges to farmers and village coordinators about possible ground-frost risk for specific crop stages, always alongside local extension advice.
**Not for:** insurance claims, crop-loss estimation, chemical/dose recommendations, any decision without a human (KVK/agronomist) available to ask.

## Method (summary; full in FROST_MODEL.md)
Forecast (air temp, humidity, cloud, wind) → heuristic canopy-temperature estimate → compare with crop-and-stage thresholds → GREEN/AMBER/RED → restraint rule → playbook actions chosen by `actions.py` (water- and stage-aware) → agent phrases Hindi → guard validates.

## Evaluation (measured on this repo, 20 Dec 2026)

| Check | How | Result |
|---|---|---|
| Unit + property + handler tests | `cd backend && python -m pytest` | **37 passed** in 0.65 s |
| Hindcast, Jan 2006 cold wave (Hisar belt, 29.15 N 75.72 E, ERA5, 92 nights) | `python scripts/hindcast.py --preset jan2006 --out ../data/hindcast.jan2006.json` | mustard RED 0 / AMBER 4 / alerts 4 · gram RED 2 / AMBER 2 / alerts 4 · potato AMBER 3 / alerts 3 · wheat 0 alerts. Cold nights at this grid cell: **6, 7, 8 Jan 2006** (min air 2.2, 1.1, 1.9 °C). The rest of the documented 8–15 Jan damage week is **not** cold in ERA5 at this cell. |
| Restraint ratio against a broadcast-style rule | same JSON: `broadcast_style_alert_nights` = 4 (illustrative: min air ≤ 4 °C; **not** an IMD criterion) | mustard alerted on 4 nights, gram 4, potato 3, wheat 0 — every crop is alerted on at most the 4 cold nights, never on the other 88 |
| Tonight's real forecast (20 Dec 2026, Open-Meteo, both villages) | saved in `data/forecast.cache.json` | min air 11.0 °C → all 16 Hisar fields GREEN → 0 alerts. What-if −10 °C and clear/calm → 14 alerts, 2 undisturbed (wheat tillering stays GREEN). |
What the hindcast does and does not show: ERA5 reanalysis (~25 km) replayed through the same engine. It shows how often Pala would speak and on which nights. It does **not** test forecast error, does **not** validate damage, and at this coarse grid cell it misses colder pocket nights inside the Jan 2006 cold wave (a real limitation, not a win to hide).

## Known failure modes
1. Coarse grid: a low-lying field can be much colder than the cell mean; ridge fields warmer.
2. Canopy-cooling constant and all thresholds are provisional.
3. Stage comes from an assumed sowing date; wrong date → wrong stage → wrong verdict.
4. Forecast errors propagate; cloud-cover forecasts are the weakest input for radiative frost.
5. Water availability (tube-well / canal turn) is self-reported in the demo data.
6. Advice language and dialect not field-tested.
## Safety design
Chemical names/doses can never be emitted (guard + tests). Smoke advice excludes stubble burning and defers to local rules. Referral to KVK on every RED.
## Versioning
Any change to `crops.json` or the model constants bumps the engine version shown in the Under-the-hood panel.
