# Architecture

## Where Pala runs

```mermaid
flowchart LR
  subgraph Phone["Village coordinator / farmer"]
    UI["3D night village<br/>Amplify Hosting"]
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
    EB["EventBridge Scheduler<br/>16:00 IST daily"]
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

## Trust boundaries

Engine and guard are pure code with tests. The LLM sits in the middle of exactly one step — choosing
action ids from the allowlist and phrasing the Hindi message. Its output is validated before any
person sees it. Risk levels, temperatures, times and the choice of who gets a message are never made
by the model.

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

## One advisory, end to end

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

## AWS usage

| Service | Job | Why it is not decoration |
|---|---|---|
| Lambda + API Gateway (HTTP API) | assess / advisory / voice handlers | the whole backend |
| Strands Agents + Amazon Bedrock | pick actions from the playbook, write the Hindi message | the only LLM step, constrained by an allowlist and a guard |
| Amazon Polly | Hindi voice note | many farmers will listen, not read |
| DynamoDB (`pala_alert_state`) | alert state per field: last level, last alert time | enforces the quiet rule across runs (20 h cooldown, escalation) |
| Static hosting (Render, or Amplify Hosting) | the 3D village | the live link judges open |
| EventBridge Scheduler | daily 16:00 IST trigger (`DailySchedule`) | Pala speaks first; the farmer does not have to ask |
| Open-Meteo | hourly forecast + ERA5 archive | external data, no key, replaced by IMD if available |

## Status today (honest)

| Layer | State in this repository |
|---|---|
| Frost engine, actions, guard | done and tested in Python — `20 passed` |
| Front end (3D village, card, phone sim, guard test, Time Machine) | done; runs on a TypeScript mirror of the engine and a **saved** Open-Meteo forecast (`CACHED`). With `VITE_API_BASE` it calls `/api/advisory` and `/api/voice`; on any error it falls back to the template and browser voice |
| Lambda handlers + SAM template | **written and tested locally** (`backend/handlers/`, `template.yaml`, 37 tests with mocked AWS calls); deploy with `docs/DEPLOY_AWS.md` |
| DynamoDB alert state | created by `template.yaml`; read and written by the assess handler and the daily schedule |
| Static hosting | Render builds `frontend/` with `VITE_API_BASE=<api url>` and publishes `frontend/dist` (Amplify Hosting works too) |

When the API is not deployed (or `VITE_API_BASE` is not set) the app runs the offline path and says so on screen.
The UI does not call `/api/assess` yet, so the forecast pill stays `CACHED` even on the live deploy.

## API contract (do not rename fields)

### `GET /api/villages`

```json
{"labels":{"farmers":"SYNTHETIC"},"villages":[{"id":"v-hisar","name_hi":"…","name_en":"…","lat":29.15,"lon":75.72,
 "fields":[{"id":"f01","farmer":"रामलाल","crop":"mustard","crop_hi":"सरसों","sowing_date":"2026-10-30","water":"tubewell|canal|rainfed","canal_turn_tonight":true,"grid":{"x":0,"z":0}}]}]}
```

### `POST /api/assess`

Request: `{"village_id":"v-hisar","scenario":{"delta_c":-10,"clear_calm":true},"commit":false}`

Steps: load village → fetch hourly forecast (`temperature_2m, relative_humidity_2m, cloud_cover,
wind_speed_10m`, timezone `Asia/Kolkata`, 2 days, 3 s timeout, fall back to
`data/forecast.cache.json` and label `CACHED`) → map to engine hours → `night_window` for exactly
one night → apply scenario if present and tag `scenario_applied: true` → `assess_field` per field
with `now` = current IST time so `act_before` is never in the past → `should_alert` with DynamoDB
state (never mutate state when `scenario_applied` is true unless `commit: true`) → summary.

Response:

```json
{"village_id":"v-hisar","forecast":{"source":"LIVE|CACHED","fetched_at":"ISO","night_start":"ISO","night_end":"ISO"},
 "scenario_applied":true,"provisional_thresholds":true,
 "fields":[{"field_id":"f01","assessment":{"level":"RED","crop":"mustard","stage":"flowering","das":51,"sensitivity":"high",
   "min_canopy_c":-0.2,"min_air_c":3.0,"worst_hour":"ISO","first_risk_hour":"ISO","hours_below_watch":9,"act_before":"ISO",
   "thresholds":{"watch_c":3.0,"danger_c":0.5},"reasons":["…"],"trace":[{"time":"ISO","air_c":3.0,"depression_c":1.3,"canopy_c":1.7}]},
   "alert":{"send":true,"why":"first alert for this risk"}}],
 "summary":{"red":6,"amber":8,"green":2,"alerts_to_send":14,"left_undisturbed":2}}
```

### `POST /api/advisory`

Request: `{"village_id":"…","field_id":"f01","assessment":{…}}`. The handler computes
`allowed_action_ids = actions.default_actions(level, stage, water, canal_turn_tonight)`; the agent
may choose only a subset; `guard.safe_or_fallback` rejects anything else.

Response: `{"source":"agent|template_fallback","action_ids":["evening_light_irrigation"],"message_hi":"…","guard":"passed|blocked","problems":[]}`

Self-test: `POST /api/advisory?adversarial=1` feeds an agent-style message containing a dose and
returns the guard block plus the template that replaces it.

### `POST /api/voice`

Request: `{"text_hi":"…"}` → `{"audio_base64":"…","mime":"audio/mpeg","voice":"Kajal|Aditi","label":"LIVE"}`

## DynamoDB

Table `pala_alert_state`, on-demand. Item:

| Attribute | Type | Meaning |
|---|---|---|
| `field_id` | S (partition key) | `f01`, `g03`, … |
| `last_level` | S | last level sent to this field (`AMBER` / `RED`) |
| `last_alert_at` | S (ISO) | when the last advisory was sent |
| `night` | S | night the state belongs to |

The restraint rule reads this item before deciding `alert.send`. `should_alert` uses it; a what-if
request never writes to it.

## Fallbacks

- Strands packaging fails or Bedrock model access is blocked → the agent returns the deterministic
  template; the guard story still runs. Label `template_fallback`.
- Polly unavailable → pre-generate three MP3s once, label `CACHED`.
- Open-Meteo unreachable → `data/forecast.cache.json`, label `CACHED`.
- Host issues → any static host with a public URL (Render is the default runbook; AWS Amplify Hosting also works).
- 3D too heavy or WebGL missing → `?lite=1` 2D map (also automatic below 18 fps).

## CORS

Allow the live front-end origin (the Render URL) and `http://localhost:3000` through the `AllowedOrigin` stack parameter.

## Repository map

```
backend/pala/        engine.py · guard.py · actions.py · expand.py · crops.json · playbook.json
backend/handlers/    common.py · assess.py · advisory.py · voice.py — AWS Lambda entry points
backend/data/        copies of villages.seed.json · villages.expanded.json · forecast.cache.json bundled into Lambda
backend/scripts/     hindcast.py — replay past winters through the same engine
backend/tests/       test_core.py · test_handlers.py — 37 tests
template.yaml        SAM template: HTTP API, 3 Lambdas, DynamoDB, daily 16:00 IST schedule
data/                villages.seed.json · villages.expanded.json · forecast.cache.json · hindcast.jan2006.json
frontend/src/        engine.ts · guard.ts · api.ts · data.ts · store.ts · scene/Village.tsx · components/Ui.tsx
frontend/src/data/   copies of the three data files for the Vite build
brand/               logo-mark.svg · logo-lockup.svg · images/
docs/                this file and the other design notes + screenshots
```
