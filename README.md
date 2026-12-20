<p align="center">
  <img src="brand/logo-lockup.svg" alt="Pala — quiet frost guardian" width="680">
</p>

<h3 align="center">A frost warning goes to a whole district.<br/>Pala tells only the one field that needs it.</h3>

<p align="center">
  <b>Winter Hacks 2026</b> · WeMakeDevs × AWS Builder Center · Team Homosapiens<br/>
  <b>Live demo:</b> <a href="https://pala-winter-hacks.onrender.com">https://pala-winter-hacks.onrender.com</a> · <b>Demo video:</b> <a href="https://youtu.be/ZlNeev-rVcI">https://youtu.be/ZlNeev-rVcI</a><br/>
  38 tests passing (engine, guard &amp; Lambda handlers) · TypeScript strict · builds clean
</p>

![A frost-covered mustard field at first light](brand/images/hero-cover.jpg)

> पाला (pāla) is ground frost. **Pala** is a frost guardian that stays quiet unless tonight's cold
> will hurt the crop that is actually in the field.

## The problem

On a clear, calm December night in north India, the leaves of a crop get colder than the air in the
weather forecast. Rabi crops at sensitive stages — mustard in flower, gram at podding, potato, wheat
at heading — can be lost overnight.

Official advisories exist (IMD and ICAR name evening irrigation, covering young plants, smoke
screens). The gap is **who and when**. A district-level warning reaches every farmer in the district,
so it gets ignored: the farmer whose mustard is flowering tonight and the farmer whose wheat is still
tillering hear the same thing.

Past cold waves were expensive. A Lok Sabha answer (20 Feb 2006) reports that Haryana saw up to 50%
damage in mustard and 30% in gram after the January 2006 cold wave. *(A historical figure for one
event. It is context, not a claim about Pala.)*

<table>
<tr>
<td width="50%"><img src="brand/images/frost-flower.jpg" alt="Frost on mustard flowers at dawn"></td>
<td width="50%"><img src="brand/images/farmer-voice-note.jpg" alt="A farmer listening to a voice note at night"></td>
</tr>
</table>

## What Pala does

- Reads tonight's forecast for each village and checks **every field by crop and growth stage**.
- Estimates the canopy temperature the crop will feel, hour by hour, from air temperature, cloud,
  wind and humidity.
- Alerts a farmer **only if their crop at its current stage is actually at risk**.
- Chooses actions only from a fixed, sourced playbook: light evening irrigation (only when water is
  available tonight), covering young plants, shelter for cattle, smoke on bunds with conditions. For
  any spray it says "ask your KVK" and never names a chemical or a dose.
- Speaks the message in Hindi as a voice note (Amazon Polly) and shows a village coordinator the
  whole night as a 3D village where frost visibly creeps across the fields.
- On a safe night it sends **nothing**, and shows it: "0 alerts · 16 farmers left undisturbed".

## One night, three screens

<table>
<tr>
<td width="33%"><img src="docs/screenshots/01-tonight-baseline-narrow.png" alt="Tonight's real forecast: no alerts"></td>
<td width="33%"><img src="docs/screenshots/02-coldwave-card-phone-narrow.png" alt="Cold wave what-if: field card and phone message"></td>
<td width="33%"><img src="docs/screenshots/03-time-machine-narrow.png" alt="Time machine: 8 January 2006 replayed"></td>
</tr>
<tr>
<td valign="top"><b>Tonight — real forecast (CACHED).</b> Min air 11.0 °C at Hisar. All 16 fields are safe. 0 alerts. The quiet night is the product working.</td>
<td valign="top"><b>What-if −10 °C, clear and calm (SCENARIO).</b> 14 alerts, 2 fields left undisturbed. A red mustard field: canopy −0.29 °C at 07:00, risk starts 21:00, act before 18:00 — then the Hindi message and its voice note.</td>
<td valign="top"><b>Time machine (HINDCAST, ERA5).</b> The same engine over 8 January 2006, with the whole season (Nov 2005 – Feb 2006, 92 nights) in the repo.</td>
</tr>
</table>

Also in the live app: press **Play night** (`Space`) or scrub the canopy envelope chart (6 pm → 8 am) to watch frost grow hour by hour; trigger **Cold wave (−10°C)** or **Next at-risk field →**; open **Engine & Guard → Guardrail Lab** to test adversarial payloads live; switch **3D Village / 2D Grid** right in the header (or `?lite=1`); press `1` `2` `3` for camera presets.

## How it works

```mermaid
flowchart LR
  subgraph Phone["Village coordinator / farmer"]
    UI["3D night village<br/>static host (Render)"]
  end

  subgraph AWS["AWS · ap-south-1"]
    APIGW["API Gateway<br/>HTTP API"]
    ASSESS["Lambda: assess"]
    ADV["Lambda: advisory"]
    VOICE["Lambda: voice"]
    DDB[("DynamoDB<br/>pala_alert_state")]
    ST["Strands agent"]
    BR["Amazon Bedrock"]
    POL["Amazon Polly<br/>hi-IN"]
    EB["EventBridge<br/>16:00 IST daily (planned)"]
  end

  OM[("Open-Meteo forecast")]
  ENG{{"Frost engine<br/>deterministic Python"}}
  PB[["Sourced playbook"]]
  G{{"Guard<br/>ids + no dose / chemical"}}
  T["Fixed Hindi template"]

  EB -.-> ASSESS
  UI -->|"HTTPS + CORS"| APIGW
  APIGW --> ASSESS
  APIGW --> ADV
  APIGW --> VOICE
  ASSESS --> OM
  ASSESS --> ENG
  ASSESS --> DDB
  ADV --> ST
  ST --> BR
  ST --> PB
  ADV --> G
  G -->|"blocked"| T
  T --> UI
  G -->|"passed"| UI
  VOICE --> POL
  POL --> UI
```

**Who gets a message, and why.**

```mermaid
flowchart TD
  F["Field: crop · sowing date · water · cattle"] --> ST["Stage today<br/>days after sowing"]
  W["Night forecast 18:00 → 08:00<br/>air temp · humidity · cloud · wind"] --> D["Canopy estimate, hour by hour<br/>air − depression"]
  ST --> L{"Worst hour vs thresholds"}
  D --> L
  L -->|"≤ danger_c"| R["RED · danger"]
  L -->|"≤ watch_c"| A["AMBER · watch"]
  L -->|"> watch_c"| G["GREEN · safe"]
  R --> Q{"Restraint rule<br/>alert state in DynamoDB"}
  A --> Q
  G --> SIL["Silent. Nothing is sent."]
  Q -->|"first alert · escalation · cooldown elapsed"| SEND["Build advisory"]
  Q -->|"same level inside 20 h"| SIL
```

**One advisory, end to end.** The LLM proposes; code disposes.

```mermaid
sequenceDiagram
  actor C as Coordinator
  participant UI as 3D village
  participant AGG as API Gateway
  participant A as Lambda: advisory
  participant S as Strands agent on Bedrock
  participant G as Guard
  participant V as Lambda: voice
  participant P as Amazon Polly

  C->>UI: Click a RED field → Send advisory
  UI->>AGG: POST /api/advisory {village_id, field_id, assessment}
  AGG->>A: invoke
  A->>A: allowed_action_ids = default_actions(level, stage, water, canal turn)
  A->>S: assessment + allowed ids + playbook
  S-->>A: {action_ids, message_hi}
  A->>G: validate ids, units, chemicals, links
  alt guard passes
    G-->>A: agent message
  else guard blocks
    G-->>A: fixed Hindi template (template_fallback)
  end
  A-->>UI: {source, action_ids, message_hi, guard, problems}
  UI->>AGG: POST /api/voice {text_hi}
  AGG->>V: invoke
  V->>P: SynthesizeSpeech (hi-IN)
  P-->>V: MP3
  V-->>UI: {audio_base64, mime, voice, label}
  UI-->>C: Phone simulator plays the voice note (SIMULATED delivery)
```

### Why the model never decides who gets warned

| Layer | Lives in | Job | Can it be wrong in a way that hurts? |
|---|---|---|---|
| Frost engine | `backend/pala/engine.py` | canopy estimate → level per field → `act_before` | yes, thresholds are provisional. It is plain, readable code with tests, so a wrong number can be traced and fixed. |
| Action rules | `backend/pala/actions.py` | which actions are physically possible for this field tonight | no model involved |
| Strands agent + Bedrock | one Lambda step | choose from the allowed action ids, phrase the Hindi message | yes, so the guard checks its output before anyone sees it |
| Guard | `backend/pala/guard.py` | reject unknown ids, doses, units, chemical names, links | rule-based net, not a proof (see limits) |
| Restraint rule | `engine.should_alert` + DynamoDB | GREEN → silent, same level inside 20 h → silent, escalation → always send | plain code |

## What is real, and what is labelled

Every number on screen carries its source. Nothing simulated is ever shown as live.

| Label | Meaning | Where it appears |
|---|---|---|
| `CACHED` | a real Open-Meteo call, saved to `data/forecast.cache.json` on 20 Dec 2026, 4:55 pm IST | tonight's forecast in the offline demo |
| `LIVE` | a real API call made in this session | `/api/voice` (Polly), `/api/advisory` (agent message), badge when `/api/assess` answers on Lambda |
| `SCENARIO` | a what-if the person created with the slider | cold slider, "Cold-wave what-if" preset |
| `HINDCAST` | real ERA5 reanalysis replayed through the same engine | Time Machine (`data/hindcast.jan2006.json`) |
| `SYNTHETIC` | demo farmers and fields | seed data, expanded deterministically to 16 / 14 fields per village |
| `SIMULATED` | delivery to the phone and browser voice | phone simulator |
| `PROVISIONAL` | thresholds and the canopy constant are not yet calibrated | badge in HUD and under-the-hood |

## Built on AWS

| Service | What it does | Why it is load-bearing |
|---|---|---|
| Lambda + API Gateway (HTTP API) | `assess`, `advisory`, `voice` | the whole backend |
| Strands Agents + Amazon Bedrock | picks actions from the playbook and writes the Hindi message | the only LLM step; constrained by an allowlist, then guarded |
| Amazon Polly | Hindi voice note (`hi-IN`) | many farmers will listen, not read |
| DynamoDB (`pala_alert_state`) | last level and last alert time per field | enforces the quiet rule across runs |
| Static hosting (Render, or Amplify Hosting) | the 3D village | the live link judges open |
| EventBridge Scheduler | daily 16:00 IST trigger (`DailySchedule` in `template.yaml`) | Pala speaks first; nobody has to ask it |
| Open-Meteo | hourly forecast + ERA5 archive | input data, no key required |

**What runs where (honest).** The engine, guard, actions and playbook are Python, with tests. The three
Lambda handlers are in `backend/handlers/` and the SAM template is `template.yaml`: DynamoDB alert state,
Strands agent on Bedrock, Polly voice, and a daily 16:00 IST schedule. All of it is tested locally with
mocked AWS calls. When the front end is built with `VITE_API_BASE`, it calls `/api/assess` for live
Open-Meteo forecasts and DynamoDB restraint state, `/api/advisory` for Strands + Bedrock phrasing, and
`/api/voice` for Amazon Polly audio; without `VITE_API_BASE` (or on any network/API error), the app falls
back seamlessly to the local TypeScript mirror, saved Open-Meteo cache (`CACHED`), fixed Hindi template,
and browser Hindi voice (`SIMULATED`). Runbook: [docs/DEPLOY_AWS.md](docs/DEPLOY_AWS.md).

## Results

Measured on this repository — no hand-edited numbers.

| Check | Command | Result |
|---|---|---|
| Engine, guard and handler tests | `cd backend && python -m pytest` | **38 passed** in 0.30 s |
| Tonight, real forecast (both villages) | `data/forecast.cache.json` | min air 11.0 °C → all 16 Hisar fields GREEN → **0 alerts, 16 undisturbed** |
| What-if −10 °C, clear and calm | cold-wave preset | **14 alerts, 2 undisturbed** (the two wheat-at-tillering fields stay GREEN) |
| ERA5 replay, Nov 2005 – Feb 2006, Hisar (92 nights) | `python scripts/hindcast.py --preset jan2006 --out ../data/hindcast.jan2006.json` | mustard 4 alerts (AMBER ×4) · gram 4 (RED ×2, AMBER ×2) · potato 3 · wheat 0 — against 4 broadcast-style cold nights |

What the hindcast does **not** show: it is ERA5 reanalysis (~25 km) replayed through the same
thresholds. It shows how often Pala would speak and on which nights. It does not test forecast error
and does not validate crop damage. At this grid cell only 6–8 January 2006 turn cold; the rest of
the documented damage week does not — a reminder that a 25 km cell is not a field.

Full method and status: [docs/MODEL_CARD.md](docs/MODEL_CARD.md) · [docs/FROST_MODEL.md](docs/FROST_MODEL.md).

## Run it locally

```bash
# engine, guard, playbook and Lambda handlers — 38 tests, no AWS account needed
cd backend && python -m pytest

# 3D night village
cd frontend && npm install && npm run dev     # http://localhost:3000
npm run build                                  # typecheck + production build in dist/

# 2D lite map
open http://localhost:3000/?lite=1

# replay the past through the same engine (needs internet, writes the JSON)
cd backend && python scripts/hindcast.py --preset jan2006 --out ../data/hindcast.jan2006.json
```

If a preview proxy fronts the dev server, allow its hostname for that process only:
`__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=<host> npm run dev`.

### Controls

| Input | What happens |
|---|---|
| Click / tap a field (or **Next at-risk field →**) | smoothly focuses camera and opens the Field Dossier (canopy vs Watch/Danger gauge, timing, reasons) |
| **Play night** (`Space`), chart click, or `←` `→` | sweeps 18:00 → 08:00; crops frost over, moon arcs across the sky, stars rotate and horizon shifts dusk → dawn |
| Temp offset (`−12…+2 °C`), **Clear & calm night**, **Cold wave (−10°C)** | re-assesses every field as a labelled `SCENARIO` |
| **Dispatch Hindi advisory →** | Hindi WhatsApp/IVR voice card + Polly/TTS playback + 3D signal beam, porch beacon, and bund smoke |
| **Engine & Guard → Guardrail Lab** | test preset chemical/dose attacks or custom strings live against the deterministic guard |
| **Time machine** | 92-night ERA5 severity barcode (Nov 2005 – Feb 2006) with quick jumps to the Jan 2006 cold wave |
| **3D Village / 2D Grid**, **Plot tags**, `1` `2` `3` | toggle 3D/2D map, spatial crop tags, and camera presets |

## Deploy on AWS

Step-by-step runbook for the AWS backend and the Render front end: [docs/DEPLOY_AWS.md](docs/DEPLOY_AWS.md).

Short version:

```bash
# 1. backend (handlers in backend/handlers/, template.yaml at the root)
sam build && sam deploy --guided                       # stack: pala, region: ap-south-1

# 2. front end on Render (static site from this repo)
#    build command:     cd frontend && npm ci && npm run build
#    publish directory: frontend/dist
#    env var:           VITE_API_BASE = https://<api-id>.execute-api.ap-south-1.amazonaws.com

# 3. allow the Render URL in CORS, then redeploy
sam deploy --parameter-overrides BedrockModelId=<id-or-none> AllowedOrigin=https://<your-site>.onrender.com
```

## Project layout

```
backend/
  pala/engine.py        frost model: canopy estimate, stages, verdicts, restraint rule
  pala/guard.py         validates agent output, template fallback
  pala/actions.py       which actions a field may receive tonight
  pala/crops.json       crop stages and thresholds (PROVISIONAL, editable)
  pala/playbook.json    the five allowed actions, Hindi lines, sources
  pala/expand.py        deterministic 6+4 -> 16+14 field expansion (same as data.ts)
  handlers/             assess.py · advisory.py · voice.py · common.py (Lambda)
  requirements.txt      strands-agents (bundled by sam build)
  scripts/hindcast.py   replay past winters through the engine
  tests/                38 tests: test_core.py (engine, guard), test_handlers.py (handlers, guard, Polly fallback)
  data/                 copies of the three data files bundled into the Lambda
template.yaml           SAM template: HTTP API, 3 Lambdas, DynamoDB, daily 16:00 IST schedule
data/
  villages.seed.json    SYNTHETIC farmers and fields
  villages.expanded.json  the 16 + 14 fields the UI and the API both use
  forecast.cache.json   real Open-Meteo call, 20 Dec 2026
  hindcast.jan2006.json 92 nights of ERA5 replayed
frontend/
  src/engine.ts         TypeScript mirror of the engine
  src/guard.ts          playbook, actions, guard, template, self-test
  src/api.ts            live AWS path: POST /api/assess, /api/advisory, and /api/voice (when VITE_API_BASE is set)
  src/data.ts           villages, forecast, hindcast
  src/scene/Village.tsx 3D village: instanced crops, frost shader, irrigation canal, bunds, pins, camera rig
  src/components/Ui.tsx observatory top bar, HUD, canopy chart, 92-night barcode, inspector rail, phone card, Guardrail Lab
brand/                  logo, lockup, three photos
docs/                   architecture, frost model, playbook and guardrails, decisions, model card, limits, screenshots
```

## Sources

- **Playbook lines and cold-wave practices:** IMD cold-wave advisory (agriculture dos and don'ts);
  IMD press release 2022-01-01; IMD press release 2021-12-30 (livestock); ICAR-CRIDA NAAS bulletin
  13 Jan 2023 (smoke screens); Lok Sabha answer 20.02.2006 (losses in the January 2006 cold wave;
  smoke screens). Exact references are kept next to each line in `backend/pala/playbook.json`.
- **Weather and reanalysis:** [Open-Meteo](https://open-meteo.com) forecast API and ERA5 archive API.
- **Thresholds:** provisional placeholders shaped by the advisories above. Each one still needs a
  cited ICAR / IMD / state agricultural university value — see `docs/FROST_MODEL.md`.

## Honest limits

| Area | Status |
|---|---|
| Frost model | transparent heuristic for canopy cooling; **not validated** against observations |
| Thresholds and stage boundaries | **provisional**, uncalibrated |
| Weather data | grid cell (kilometres), not field-level; frost pockets and ridges not modelled |
| Farmers and fields | synthetic demo data |
| Delivery (SMS / WhatsApp / IVR) | simulated in the phone screen; real delivery needs consent and registration |
| Voice | Amazon Polly (`hi-IN`) through `/api/voice` when `VITE_API_BASE` is set; browser Hindi voice offline, labelled SIMULATED |
| Agent | allowed action ids only, guarded; no field trial |
| Advice | general cold-wave practice, not a replacement for a KVK or agronomist; smoke must follow local burning rules |
| Impact | unmeasured. Next step: a KVK pilot with station and canopy observations |

More in [docs/LIMITATIONS.md](docs/LIMITATIONS.md) and [docs/MODEL_CARD.md](docs/MODEL_CARD.md).

## Responsible use and data

- **Synthetic demo data.** No real farmer names, phone numbers, or personal locations are stored in this repository.
- **Real deployment requires consent.** Before messaging any farmer in production: explicit opt-in, an opt-out mechanism in every message, minimal data fields (`village`, `crop`, `sowing date`, `water access`), compliance with India's Digital Personal Data Protection (DPDP) Act, and formal SMS/WhatsApp sender registration.
- **Not a substitute for agronomists.** Pala provides general cold-wave preventive practices; any spray or chemical question is redirected to the nearest Krishi Vigyan Kendra (KVK).
- **Clean-air compliance.** Light bund smoke guidance explicitly prohibits crop-residue burning and defers to local air-quality rules.
- **Voice-first accessibility.** Spoken Hindi is treated as a primary interface so non-literate farmers can act on alerts directly.

## Team and license

**Team Homosapiens** — Winter Hacks 2026 (17–20 December 2026).

| Member | Institution | Role |
|---|---|---|
| **Ketan Arora** | IIIT Kota | Lead engineer — frost engine, deterministic safety guardrails, backend Lambdas & AWS SAM pipeline, 3D scene & frontend UI |
| **Prachi** | NSUT | Product testing, farmer user flow & UX feedback |
| **Deepali Kumari** | IIT Patna | Agronomy references, playbook verification & documentation |

**License:** [MIT License](LICENSE)

**Acknowledgements:** IMD and ICAR for public agricultural advisories, Open-Meteo for open forecast and ERA5 reanalysis APIs, and WeMakeDevs × AWS Builder Center for hosting Winter Hacks 2026.

<p align="center"><img src="brand/logo-mark.svg" alt="" width="56"></p>
