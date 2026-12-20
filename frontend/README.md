# Pala frontend (3D night village)

Vite + React + TypeScript + three.js (`@react-three/fiber`, `@react-three/drei`).

```bash
npm install
npm run dev       # http://localhost:3000
npm run build     # tsc --noEmit && vite build  -> dist/
```

When the dev server runs behind a preview proxy, allow the exact preview hostname per process:

```bash
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=<preview-host> npm run dev
```

## What runs where (honest status)

| Piece | Offline (default build) | With `VITE_API_BASE` set |
|---|---|---|
| Forecast | `src/data/forecast.cache.json` — real Open-Meteo call saved 20 Dec 2026, 4:55 pm IST (`CACHED`) | Calls `POST /api/assess` on Lambda (`LIVE` or `CACHED`), falling back cleanly to the saved forecast |
| Frost engine | TypeScript port of `backend/pala/engine.py` (`src/engine.ts`), same formulas and thresholds | Same numbers computed on Lambda |
| Actions + template + guard | TypeScript port of `actions.py` / `guard.py` (`src/guard.ts`): fixed template | `POST /api/advisory` → Strands agent on Bedrock → Python guard; fixed template on any failure |
| Voice | Browser `speechSynthesis` (hi-IN), labelled SIMULATED | `POST /api/voice` → Amazon Polly mp3, labelled LIVE; browser TTS stays as fallback |
| Alert state | Stateless demo (first alert for every non-green field) | DynamoDB `pala_alert_state` in `/api/assess` (20 h cooldown, escalation) |
| Time Machine | `src/data/hindcast.jan2006.json` — real ERA5 replay through the Python engine | same static file |
| Farmers & fields | `SYNTHETIC` seed + deterministic expansion to 16 / 14 fields per village | same seed data |

All thresholds are PROVISIONAL (badge shown in the UI). No chemical name or dose can be emitted.

## Controls

- Click / tap a field (or **Next at-risk field →**) → smooth camera focus + Field Dossier. Drag to orbit. Keys `1` `2` `3` → camera presets.
- Night chronometer (`Space` / **Play night** or `←` `→` keys): sweep 6 pm → 8 am. Instanced crops frost over and sway with wind; sky, moon, stars, and canal water follow the hour.
- Temp offset (`−12…+2 °C`), **Clear & calm night**, **Cold wave (−10°C)** → re-assesses every field as a labelled `SCENARIO`.
- **Dispatch Hindi advisory →** → WhatsApp/IVR voice card + 3D signal beam, porch beacon, and bund smoke.
- **Engine & Guard** → hourly trace, interactive **Guardrail Lab** (presets + custom validator), and AWS status.
- **Time machine** → 92-night Jan 2006 ERA5 severity barcode (`HINDCAST`).
- Header **3D Village / 2D Grid** toggle (or `?lite=1`) switches to the 2D grid. It also switches on automatically when WebGL is missing or fps < 18.

## Source map

```
src/engine.ts        frost engine port (canopy depression, stages, assessment, restraint rule)
src/guard.ts         playbook, action selection, guard validation, Hindi template, guard self-test
src/api.ts           live path: POST /api/assess, /api/advisory, and /api/voice (when VITE_API_BASE is set)
src/data.ts          villages (SYNTHETIC), saved forecast, hindcast loader
src/store.ts         zustand UI state
src/scene/Village.tsx  3D village: instanced crops, sky, stars, moon, hills, canal, pump huts, houses, hub,
                        fields (custom shader), mist, sparkles, selection beam, alert packet, camera rig, fps probe
src/components/Ui.tsx  top bar, HUD, controls + canopy chart, 92-night barcode, inspector rail, phone card, Guardrail Lab, 2D grid
src/App.tsx          assessment wiring, Time Machine, keyboard, Canvas
public/logo.svg      Pala mark
```

## Connecting the AWS backend

The step-by-step runbook is in [`../docs/DEPLOY_AWS.md`](../docs/DEPLOY_AWS.md). In short: deploy the
API (`sam build && sam deploy`), then host `frontend/` on Render as a static site with
`VITE_API_BASE=<api url>` set at build time (publish directory `frontend/dist`), or build locally
with `VITE_API_BASE=<api url> npm run build` and upload `dist/` to AWS Amplify Hosting. Add the live
site URL to the `AllowedOrigin` stack parameter. The live path is already implemented in `src/api.ts`:
"Send advisory" posts to `/api/advisory` and the play button posts to `/api/voice`. Every call falls
back to the offline template + browser voice on any error. Labels follow the real call: `LIVE` for
Polly audio, "Strands agent on Amazon Bedrock (guard passed)" only when the API returns
`source: agent`, and `template_fallback` when the guard blocked the agent message or the model was
unavailable.
