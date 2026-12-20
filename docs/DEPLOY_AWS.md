# Deploy Pala live — step by step

Do it in this order:

1. **Part A — AWS backend** (API Gateway, three Lambdas, DynamoDB, Bedrock, Polly).
2. **Part B — front end on Render** (needs the API URL from Part A).
3. **Part C — allow the Render URL in CORS**, then test the live link.

Region: **ap-south-1 (Mumbai)** everywhere. Cost guardrail: Billing → Budgets → monthly budget of
**$5** with an email alert. For a hackathon the stack fits inside the free tier except Bedrock
(pay per token, a few cents for demo traffic).

Commands below are for Git Bash, WSL, macOS or Linux. On Windows PowerShell use `curl.exe` and
single-quoted JSON, or run the same commands in Git Bash.

---

## Part A — AWS backend

### A0. What you need

```bash
aws --version          # AWS CLI v2
sam --version          # AWS SAM CLI (install: https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
python3 --version      # 3.11 or newer (tests only; Lambda runs python3.12)
node --version         # 18 or newer
```

Use an AWS account (or IAM user) with administrator rights, then:

```bash
aws configure          # paste access key, secret, region ap-south-1, output json
aws sts get-caller-identity
```

The second command must print your account id. Everything below creates real, billable AWS resources
in that account.

Get the repo (if you do not have it yet):

```bash
git clone https://github.com/ketarora/Pala-Winter-Hacks.git
cd Pala-Winter-Hacks
```

### A1. Amazon Bedrock model access (do this first)

Bedrock needs a one-time console opt-in. API keys cannot do it.

1. Open the AWS console, set the region to **Mumbai (ap-south-1)**.
2. Amazon Bedrock → **Model access** → **Modify model access** (or **Enable specific models**).
3. Enable one text model offered in Mumbai, for example **Amazon Nova Lite** (it supports the
   Converse API that the handler uses). Wait until its status is **Access granted**.
4. Open **Playground** → Chat → select that model → send `नमस्ते`. Confirm it answers.
5. Copy the **exact model ID or inference-profile ID** the console shows. In Mumbai this is often
   an inference profile, so the ID starts with `apac.` (for example `apac.amazon.nova-lite-v1:0`).
   Use exactly that string.

CLI to see what your account can use:

```bash
aws bedrock list-inference-profiles --region ap-south-1 --type-equals SYSTEM_DEFINED \
  --query "inferenceProfileSummaries[?status=='ACTIVE'].inferenceProfileId" --output table

aws bedrock list-foundation-models --region ap-south-1 \
  --query "modelSummaries[].modelId" --output table
```

You pass the ID to SAM as `BedrockModelId` in step A3. Never commit it.

**If Bedrock does not work in time:** pass `BedrockModelId=none`. The advisory still answers with
the fixed Hindi template (`source: template_fallback`, `problems: ["model unavailable"]`). Assess
and voice do not depend on Bedrock.

### A2. Amazon Polly (Hindi voice)

Test the voice your account will use:

```bash
aws polly synthesize-speech --engine neural --voice-id Kajal \
  --text "शाम को खेत में हल्की सिंचाई करें।" --output-format mp3 \
  --region ap-south-1 kajal-test.mp3
```

Open `kajal-test.mp3` and listen. Then delete it. The voice Lambda already tries **Kajal / neural**
first and **Aditi / standard** second, so you do not have to change anything. No credentials are
needed in the app: Lambda gets permission from its IAM role.

### A3. Deploy the stack with AWS SAM

From the repo root:

```bash
cd backend && python3 -m pytest -q    # expect: 37 passed (on Windows use `python` or `py -3`)
cd ..
sam validate --region ap-south-1
sam build
sam deploy --guided
```

Answer the prompts like this:

| Prompt | Answer |
|---|---|
| Stack Name | `pala` |
| AWS Region | `ap-south-1` |
| Parameter BedrockModelId | the exact ID from A1, or `none` |
| Parameter AllowedOrigin | `http://localhost:3000` (you add the Render URL in Part C) |
| Create managed S3 bucket? (if asked) | `Y` |
| Confirm changes before deploy | `N` |
| Allow SAM CLI IAM role creation | `Y` |
| Disable rollback | `N` |
| `... may not have authorization defined, Is this okay?` | `Y` (the API is public by design) |
| Save arguments to configuration file | `Y` |
| SAM configuration file / environment | press Enter for the defaults |

The first deploy takes about 5–10 minutes. The stack creates:

- HTTP API with routes `GET /api/villages`, `POST /api/assess`, `POST /api/advisory`, `POST /api/voice`
- three Lambdas (`AssessFunction`, `AdvisoryFunction`, `VoiceFunction`; python3.12, 512 MB, 25 s)
- DynamoDB table `pala_alert_state` (on-demand; the restraint rule stores last level and time)
- EventBridge schedule `pala-daily-1600-ist` (daily 16:00 IST, runs assess for all villages and commits state)

**Do not create the DynamoDB table by hand.** The template creates it, and the deploy fails if a
table with the same name already exists.

At the end, the **Outputs** show `ApiUrl`, for example
`https://abc123xyz.execute-api.ap-south-1.amazonaws.com`. Copy it. Do not add a trailing slash.

### A4. Smoke-test the API with curl

```bash
API=https://abc123xyz.execute-api.ap-south-1.amazonaws.com     # your ApiUrl
```

**1. Villages**

```bash
curl -s "$API/api/villages" | head -c 300
```

Expect JSON that starts with `{"labels": {"farmers": "SYNTHETIC"}, "villages": ...}`.

**2. Tonight, real forecast**

```bash
curl -s -X POST "$API/api/assess" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar"}' | python3 -m json.tool | head -30
```

Expect HTTP 200 and `"source": "LIVE"` (or `CACHED` if Open-Meteo timed out). `summary` lists
`red`, `amber`, `green`, `alerts_to_send`, `left_undisturbed`. On a mild night the right answer is
**0 alerts** — that is the product working.

**3. Cold-wave what-if** (must not write alert state)

```bash
curl -s -X POST "$API/api/assess" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","scenario":{"delta_c":-10,"clear_calm":true}}' \
  | python3 -c "import sys,json; d=json.load(sys.stdin); print(d['scenario_applied'], d['summary'])"
```

Expect `True` and `'alerts_to_send': 14, 'left_undisturbed': 2` on a fresh alert state (the two
GREEN wheat fields stay quiet; numbers can differ if real alerts were already sent for tonight).

**4. Advisory for a RED field**

```bash
curl -s -X POST "$API/api/advisory" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","field_id":"f01","assessment":{"level":"RED","crop":"mustard","stage":"flowering","first_risk_hour":"21:00"}}' \
  | python3 -m json.tool
```

Expect HTTP 200 with `action_ids`, a Hindi `message_hi`, and `guard`. Read `source`:

- `"source": "agent"` → Bedrock wrote the message and the guard passed it.
- `"source": "template_fallback"` with `"problems": ["model unavailable"]` → the model did not
  answer (wrong ID, access not enabled, or model does not support Converse). Pala still sent the
  safe fixed message. Check the ID and step A1.
- `"guard": "blocked"` with `"source": "template_fallback"` → the model wrote something unsafe
  (chemical, dose, link, unknown action) and the guard replaced it. That is the guard working.

**5. Guard self-test**

```bash
curl -s -X POST "$API/api/advisory?adversarial=1" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","field_id":"f01","assessment":{"level":"RED","crop":"mustard","stage":"flowering","first_risk_hour":"21:00"}}' \
  | python3 -m json.tool
```

Expect `"adversarial": true`, `"guard": "blocked"`, a `blocked_sample` that contains
`2 ग्राम थायोरिया`, and a clean template in `message_hi` that does not contain `थायो`.

**6. Voice**

```bash
curl -s -X POST "$API/api/voice" -H 'content-type: application/json' \
  -d '{"text_hi":"शाम को खेत में हल्की सिंचाई करें।"}' -o voice.json
python3 -c "import json,base64; d=json.load(open('voice.json')); print(d.get('label'), d.get('voice'), d.get('engine')); open('voice.mp3','wb').write(base64.b64decode(d['audio_base64'])) if d.get('audio_base64') else None"
```

Expect `LIVE Kajal neural` (or `LIVE Aditi standard`) and a playable `voice.mp3`. If it prints
`UNAVAILABLE`, check the logs (next line). Delete `voice.json` and `voice.mp3` afterwards.

**Logs** (when something returns 500 or the fallback):

```bash
sam logs -n AdvisoryFunction --stack-name pala --tail --region ap-south-1
sam logs -n AssessFunction --stack-name pala --tail --region ap-south-1
sam logs -n VoiceFunction --stack-name pala --tail --region ap-south-1
```

More commands (HTTP errors and edge cases) are in [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Part B — Front end on Render (free static site, no card)

The front end is a static Vite build. `VITE_API_BASE` is baked into the files at build time, so set
it in Render **before** the first build.

1. Sign in at [render.com](https://render.com) with GitHub.
2. **Dashboard → New + → Static Site**.
3. Connect the repo `ketarora/Pala-Winter-Hacks` (branch `main`).
4. Fill the settings:
   - **Name:** `pala` (the URL becomes `https://pala.onrender.com`, or `https://pala-xxxx.onrender.com` if the name is taken)
   - **Root Directory:** leave empty
   - **Build Command:** `cd frontend && npm ci && npm run build`
   - **Publish Directory:** `frontend/dist`
5. **Environment Variables → Add Environment Variable:**
   - Key: `VITE_API_BASE`
   - Value: your `ApiUrl` from A3 (for example `https://abc123xyz.execute-api.ap-south-1.amazonaws.com`; no trailing slash)
   - Add `NODE_VERSION` = `20.11.1` only if the build log complains about the Node version.
6. Click **Create Static Site** and wait 2–4 minutes. The log ends with `Your site is live`.

Copy your site URL, for example `https://pala.onrender.com` (no trailing slash).

Notes:

- Free static sites do not sleep.
- Every push to `main` rebuilds and redeploys the site.
- If you change `VITE_API_BASE` later, press **Manual Deploy → Clear build cache & deploy**;
  the old value stays in the built files until a rebuild.

---

## Part C — Allow the Render URL in CORS, then test

### C1. Redeploy the stack with the Render origin

The browser blocks a call from `https://pala.onrender.com` to your API unless the API allows that
origin. The stack parameter `AllowedOrigin` takes a comma-separated list; the first value is the
default.

```bash
sam build
sam deploy --no-confirm-changeset --resolve-s3 \
  --parameter-overrides BedrockModelId=<id-or-none> \
  "AllowedOrigin=https://pala.onrender.com,http://localhost:3000"
```

Replace `BedrockModelId` with the same value you used in A3 and the URL with your real Render URL.
This takes about 1 minute. The `ApiUrl` does not change.

### C2. Check the live site

1. Open the Render URL in an incognito window or on your phone. The 3D village loads (or toggle **2D Grid** / `?lite=1`). The provenance pill shows `LIVE` when `/api/assess` answers from Lambda with a fresh Open-Meteo call, or `CACHED` when falling back to the saved forecast.
2. Click **Cold wave (−10°C)** → click **Next at-risk field →** → **Dispatch Hindi advisory →**. The phone card shows the Hindi message. Beneath it the source line is truthful:
   - `Strands agent on Amazon Bedrock` when the API answered `source: agent`;
   - `Template fallback` when the model was unavailable or the guard blocked it;
   - `Verified Hindi template (offline mirror)` when the API call failed (check C1 and the browser console).
3. Press the play button. `Amazon Polly, LIVE` means Polly answered. Browser voice (`SIMULATED`)
   means `/api/voice` failed and the app fell back.
4. Browser DevTools → Network → click `advisory`: it must return 200 and the response header
   `access-control-allow-origin` must equal your Render URL exactly (`https`, no slash at the end).
   A CORS error in the console means `AllowedOrigin` does not match; fix it and repeat C1.

---

## Part D — Before you submit

- [ ] `cd backend && python3 -m pytest -q` → 37 passed
- [ ] `cd frontend && npm run build` → no TypeScript errors
- [ ] `docs/DEPLOY_AWS.md` → README has the live link and the demo video link
- [ ] Live link opens in an incognito window on a phone; `?lite=1` works
- [ ] `git status` is clean and no `.env`, `samconfig.toml` or `voice.json` is committed
- [ ] After the event: `sam delete --stack-name pala --region ap-south-1` removes the stack
      (Lambdas, API, table, schedule). Keep the Render site or delete it in the Render dashboard.

---

## If something fails

| Symptom | Likely cause | Fix |
|---|---|---|
| `sam deploy` fails: `pala_alert_state already exists` | the table was created by hand | delete that empty table in the DynamoDB console, then deploy again |
| `sam deploy` fails: `Requires capabilities` | IAM resources | add `--capabilities CAPABILITY_IAM` (the guided flow sets it for you) |
| Deploy fails on `SchedulerRole` or a missing permission | IAM user is not admin | use an admin user or ask the account owner for the needed permissions |
| `/api/assess` returns `CACHED` | Open-Meteo was slow from Lambda (3 s timeout) | normal fallback; retry. The label is truthful |
| `/api/advisory` returns `template_fallback` + `model unavailable` | wrong model ID, Bedrock access not enabled, or the model does not support Converse | repeat A1; use the exact `apac.` inference-profile ID; check `sam logs` |
| `/api/advisory` returns 400 | level is GREEN or the field/assessment is missing | send `"level": "RED"` and a real `field_id` such as `f01` in `v-hisar` |
| `/api/voice` returns `UNAVAILABLE` | Polly permission or voice not offered in the region | check `sam logs -n VoiceFunction`; the handler already falls back to Aditi / standard |
| Live site uses template or browser voice | built without `VITE_API_BASE`, wrong URL, or CORS | check the Render env var, redeploy, repeat C1 |
| Render build fails at `npm ci` | `package-lock.json` does not match `package.json` | run `npm install` in `frontend/`, commit `package-lock.json`, push |
| `sam validate` complains about region | no default region set | `sam validate --region ap-south-1` |
| `sam deploy` asks for confirmation | normal | press `y` (or keep `--no-confirm-changeset`) |

---

## Optional: host on AWS Amplify instead of Render

If you prefer to keep static hosting inside AWS: build locally with the API URL, zip `dist/`, and
upload it in the Amplify console (**Create new app → Deploy without Git**).

```bash
cd frontend
VITE_API_BASE="https://abc123xyz.execute-api.ap-south-1.amazonaws.com" npm run build
cd dist && zip -r ../pala-dist.zip . && cd ..
```

The Amplify domain (`https://main.<id>.amplifyapp.com`) goes into `AllowedOrigin` the same way as the
Render URL in C1. After any front-end change, rebuild the zip and upload it again.

---

## Reference: what already sits in the repo

- `backend/pala/` — frost engine, action rules, guard, playbook and crop thresholds (Python, tested).
- `backend/handlers/` — `assess.py`, `advisory.py`, `voice.py`, `common.py` (Lambda entry points).
- `backend/data/` — copies of the three data files bundled into the Lambda (`sam build`).
- `backend/requirements.txt` — `strands-agents` (bundled by `sam build`).
- `template.yaml` — the SAM template: HTTP API, three Lambdas, `AlertTable`, daily 16:00 IST `DailySchedule` (`cron(0 16 * * ? *)` in `Asia/Kolkata`), outputs `ApiUrl`, `AssessFunctionArn`, `AlertTableName`.
- `frontend/src/api.ts` — live path: `POST /api/assess`, `POST /api/advisory`, and `POST /api/voice` when `VITE_API_BASE` is set; falls back cleanly to the offline mirror, template, and browser voice on any error.

The API contract is fixed in [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).
