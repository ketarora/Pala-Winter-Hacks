# Decisions

Each entry below is a real trade-off in this codebase. If you disagree with one, change the code or
change the text. The reasoning is part of the product.

## D1. Risk is plain code. The model never computes it.
An LLM that "estimates" frost will sometimes be confidently wrong, and wrong here costs a crop.
The frost engine (`backend/pala/engine.py`) decides the level from hourly numbers and a threshold
table. The LLM sits in exactly one step: choosing actions from the playbook and phrasing the Hindi
message. Trade-off: less flexible — a new crop needs a table row. Revisit if we can calibrate a
statistical model on observations.

## D2. Quiet by default.
No risk for this crop at this stage → no message. A repeat of the same level inside 20 hours → no
message. An escalation (AMBER → RED) always goes out. Alert fatigue kills trust: the first ignored
alert makes the second one useless. Trade-off: a real second-night risk can be suppressed unless
it escalates. Revisit after a farmer interview says repeats are wanted.

## D3. No chemical names or doses, ever.
Official bulletins do mention sprays (for example thiourea or acid solutions). A wrong dose or unsafe
handling harms people and crops, and a phone message cannot carry the safety context. Pala never
states them; on RED it says "ask your KVK" and stops. Trade-off: less "complete" advice.

## D4. Estimate canopy temperature instead of trusting the air reading.
Radiative frost happens at the leaf, on clear, calm, dry nights; the 2 m air reading in a forecast
can be warmer than the canopy. We estimate the drop with a transparent formula (see
`docs/FROST_MODEL.md`). Trade-off: the depression constant is a heuristic, not validated. Revisit
if we can compare it with canopy or grass-minimum observations.

## D5. Offer irrigation only when water is available tonight.
In canal-command areas water arrives on a fixed turn (warabandi / बारी); rain-fed fields have none.
Telling a farmer to irrigate when they cannot destroys credibility. Each field carries `water` and
`canal_turn_tonight`, and `actions.py` uses them. Trade-off: one more field attribute to collect.

## D6. Cover only young plants and nurseries.
Covering a flowering field crop at scale is not practical. The playbook offers covering only for
seedling / vegetative / tillering stages. Trade-off: fewer options at the sensitive stages.

## D7. Replay real past weather instead of claiming impact.
The Time Machine runs the same engine over ERA5 reanalysis for Nov 2005 – Feb 2006. It shows how
often Pala would have spoken and on which nights. It does not claim crops were saved, and it does
not test forecast skill. Trade-off: ERA5 at ~25 km is smoother than a real forecast and misses
colder pocket nights.

## D8. Truth labels on every number.
`LIVE`, `CACHED`, `SCENARIO`, `SYNTHETIC`, `SIMULATED`, `HINDCAST`, `PROVISIONAL`. Demos blur real
and fake; a farmer and a judge both deserve to know the difference. Trade-off: more badges on screen.

## D9. One scene, not a dashboard.
The whole product is a village at night. Frost grows on the fields as you scrub the hours. A
coordinator sees who needs a call tonight without reading a table. Trade-off: the 3D view has to
stay fast, so there is a 2D lite map (`?lite=1`) and an automatic switch if fps drops.

## D10. The front end can run the engine in the browser for the demo.
`frontend/src/engine.ts` and `guard.ts` are a close port of the Python modules, so the 3D night
village works without AWS, on a saved Open-Meteo forecast (`data/forecast.cache.json`, labelled
`CACHED`). The Python engine stays the source of truth; when the API is connected the front end
switches to `/api/assess`, `/api/advisory` and `/api/voice`. Trade-off: two copies of the logic to
keep in sync.

## D11. The what-if slider reaches −12 °C and has a one-click cold-wave preset.
On 20 Dec 2026 the real forecast for Hisar had a minimum air temperature of 11.0 °C — nobody is at
risk, and that quiet night is the point. To show how the product behaves in a cold wave we add a
labelled `SCENARIO`: −10 °C and a clear, calm night. The real forecast is never modified in place.

## D12. Smoke on bunds is advice with conditions, not a plain recommendation.
Light smoke from dry leaves and weeds is a known frost-protection practice, but stubble burning is
harmful and often banned. The playbook line itself says "do not burn crop residue; follow local
rules". Trade-off: a longer sentence in a short voice note.
