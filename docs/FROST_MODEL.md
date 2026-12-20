# Frost model

**Idea.** A forecast gives 2 m air temperature. On clear, calm, dry nights the crop canopy radiates
heat to the sky and can be colder than the air at 2 m. We estimate that drop with a transparent
formula and compare the estimated canopy temperature with crop-and-stage thresholds.

```
clear = 1 - cloud/100
calm  = clamp(1 - wind_kmh / wind_mixing_kmh, 0, 1)      # strong wind mixes the air, little gradient
dry   = clamp((rh_ref - rh) / rh_span, 0, 1)
depression_c = max_depression_c * clear * (0.3 + 0.7*calm) * (0.5 + 0.5*dry)
canopy_c = air_c - depression_c
```

Level per field = worst hour of the night window (18:00 → 08:00):
`RED` if canopy ≤ `danger_c`, `AMBER` if ≤ `watch_c`, else `GREEN`.

`act_before` = first risk hour − 3 h, not earlier than 15:00 on the evening before, and never in
the past relative to the assessment time.

## Status of every constant

`max_depression_c = 3.0`, `wind_mixing_kmh = 15`, `rh_ref = 90`, `rh_span = 50`, every stage boundary
(days after sowing) and every `watch_c` / `danger_c` in `backend/pala/crops.json` are **PROVISIONAL**.
They are shaped by general agrometeorology (clear / calm / dry nights cool most) and by IMD and ICAR
advisories that name mustard, gram, rajmah and potato as cold-sensitive. They are **not validated**
and are not agronomic recommendations. The UI shows a "Provisional thresholds: being calibrated"
badge until each value has a cited source.

## What would make it defensible

1. For each crop and stage, find a published critical low temperature (ICAR crop pages, state
   agricultural university package of practices, IMD agromet bulletins). Put the value, the source
   URL and `provisional: false` in `crops.json`.
2. Cross-check the depression constant against published canopy-versus-screen temperature
   differences; cite it or keep it provisional.
3. Calibrate against observations: a nearby automatic weather station, a grass-minimum thermometer
   or a canopy sensor in a KVK pilot.

If a value has no source, it stays provisional and the badge stays on screen. A visible
"provisional" label is better than a fake citation.

## What the engine shows on the demo night (20 Dec 2026)

| Case | Result |
|---|---|
| Real forecast, Hisar (min air 11.0 °C, saved from Open-Meteo) | all 16 fields GREEN → **0 alerts, 16 farmers left undisturbed** |
| SCENARIO: −10 °C and clear, calm | **14 alerts, 2 left undisturbed** — mustard (flowering, podding), gram (flowering, podding), potato and heading wheat turn RED; the two wheat fields still at tillering stay GREEN |
| HINDCAST: 8 Jan 2006 (ERA5 replay) | gram RED at podding stage, mustard and potato AMBER, wheat GREEN; 14 of 16 field copies would get an advisory |

The wheat-at-tillering fields staying quiet while everything around them turns red is the product
in one picture: targeting, not broadcasting.

## Known blind spots

Forecast cells are coarse (kilometres), not fields. Microclimate, low-lying frost pockets, ridge
positions, irrigation state and crop variety are not modelled. There is no calibration against
observations yet. See `docs/LIMITATIONS.md`.
