# Deploy Pala on AWS — step by step

Region: **ap-south-1 (Mumbai)** everywhere unless you have a reason to change it.
Cost guardrail: create a monthly budget alert of **$5** in Billing → Budgets **before** you create
anything. Everything below fits inside the free tier for a hackathon.

What is already in the repo: the frost engine, action rules, guard, playbook, tests, saved forecast,
hindcast, the three Lambda handlers (`backend/handlers/`), the SAM template (`template.yaml`, which also
creates the daily 16:00 IST schedule) and the front end that calls the API when built with
`VITE_API_BASE`. What you add here: the AWS resources in your account, the static hosting and the
model id. The API contract is fixed in [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).

The handlers are tested locally without an AWS account: `cd backend && python -m pytest` (37 tests).

---

## 0. Tools

```bash
aws --version          # AWS CLI v2, logged in: aws sts get-caller-identity
sam --version          # AWS SAM CLI
python3 --version      # 3.12 (Lambda runtime is python3.12)
node --version         # 20 or newer for the front end
```

---

## 1. DynamoDB table (alert state)

Console: DynamoDB → Create table → name `pala_alert_state`, partition key `field_id` (String),
capacity **On-demand**. That is all.

Or CLI:

```bash
aws dynamodb create-table --table-name pala_alert_state \
  --attribute-definitions AttributeName=field_id,AttributeType=S \
  --key-schema AttributeName=field_id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST --region ap-south-1
```

One item per field: `field_id`, `last_level`, `last_alert_at` (ISO), `night`. The restraint rule
reads it before sending; a what-if request (`scenario_applied: true`) never writes to it.

---

## 2. Amazon Bedrock model access

1. Bedrock console (in **ap-south-1**) → **Model access** → request access to one text model that
   is offered in your account. Do not guess the id.
2. Open **Playground**, pick the model, send "नमस्ते". Confirm it answers.
3. Copy the **exact model id or inference-profile id** the console shows. In Mumbai many models
   need a cross-region inference profile id (it often starts with `apac.`). Use exactly that string.

You will pass it to SAM as `BedrockModelId=...` and it becomes the `BEDROCK_MODEL_ID` env var.
Never hard-code it, never commit it.

---

## 3. Amazon Polly (Hindi voice)

Console → Polly → try voice **Kajal** (neural, `hi-IN`) with the text
`शाम को खेत में हल्की सिंचाई करें।` → listen. If Kajal is not offered in your region, use **Aditi**
(standard). Put the voice and engine in env vars: `POLLY_VOICE=Kajal`, `POLLY_ENGINE=neural`.

CLI check:

```bash
aws polly synthesize-speech --engine neural --voice-id Kajal \
  --text "शाम को खेत में हल्की सिंचाई करें।" --output-format mp3 \
  --region ap-south-1 kajal-test.mp3
```

---

## 4. The Lambda handlers (in the repo)

`backend/handlers/` holds three thin handlers; the logic lives in `backend/pala/`. `backend/data/` holds
the copies of the data files that `sam build` bundles into the Lambda (a test fails if they drift from
`data/`). What each handler does:

```
backend/
  handlers/
    __init__.py
    common.py      JSON responses, CORS headers, forecast fetch (3 s timeout, CACHED fallback)
    assess.py      handler(event, context)
    advisory.py    handler(event, context)
    voice.py       handler(event, context)
  requirements.txt      strands-agents
```

What each handler must do (the contract is in `docs/ARCHITECTURE.md`):

**`assess.py`**
1. Read `village_id`, optional `scenario {delta_c, clear_calm}`, optional `commit`.
2. Find the village in `data/villages.seed.json` (or `GET /api/villages` reads the same file).
3. Fetch the hourly forecast from Open-Meteo (`temperature_2m, relative_humidity_2m, cloud_cover,
   wind_speed_10m`, `timezone=Asia/Kolkata`, `forecast_days=2`, 3 s timeout). On failure or timeout
   load `data/forecast.cache.json` and set `forecast.source = "CACHED"`.
4. `night = engine.night_window(hours, night_date)` for **one** night only.
5. If scenario: `hours = engine.apply_scenario(...)`, set `scenario_applied: true`.
6. For each field: `a = engine.assess_field(crop, sowing_date, night_date, hours, now=<current IST>)`.
   `should_alert` uses the DynamoDB item for `field_id`; write the item only when `send` is true,
   the scenario is not applied, or `commit` is true.
7. Return `fields`, `summary {red, amber, green, alerts_to_send, left_undisturbed}` and `trace`.

**`advisory.py`**
1. Read `assessment` (or recompute it), field, village.
2. `allowed = actions.default_actions(level, stage, water, canal_turn_tonight)`.
3. Ask the Strands agent (`strands-agents` + Bedrock, model from `BEDROCK_MODEL_ID`) with the
   system prompt in `docs/PLAYBOOK_AND_GUARDRAILS.md`, the assessment JSON, the allowed ids and the
   playbook lines. Require JSON `{action_ids, message_hi}`.
4. `result = guard.safe_or_fallback(output, farmer, crop_hi, level, first_risk_hour, allowed)`.
5. If Bedrock fails or returns junk → `guard.safe_or_fallback({"action_ids": None, ...})` returns the
   fixed Hindi template (`source: template_fallback`). The demo never breaks.
6. `adversarial=1` on the query string → skip the model and pass a fixed dose-containing message
   through the guard to prove the block, then return the template.

**`voice.py`**
1. Read `text_hi`. `boto3.client("polly").synthesize_speech(Text=text, VoiceId=os.environ["POLLY_VOICE"],
   Engine=os.environ.get("POLLY_ENGINE", "neural"), OutputFormat="mp3", LanguageCode="hi-IN")`.
2. Return `{audio_base64, mime: "audio/mpeg", voice, label: "LIVE"}`. If Polly fails, return
   `{label: "CACHED"}` with one of the pre-generated MP3s.

> Packaging tip: `strands-agents` is a normal pip package; SAM installs `requirements.txt` into the
> bundle when `CodeUri` is `backend/`. If the bundle gets too big (over 250 MB unzipped), move the
> agent call to a second function or take the documented fallback: agent runs locally, engine +
> Polly + DynamoDB stay on Lambda. Say which one you did in the README and the video.

Add `backend/requirements.txt`:

```
strands-agents
```

---

## 5. `template.yaml` at the repo root (in the repo)

The real template is the file at the repo root. Compared with the short sketch below it sets
`ALERT_TABLE: !Ref AlertTable`, adds `DailySchedule` (EventBridge Scheduler, 16:00 IST) and its
`SchedulerRole`, and takes `BedrockModelId` with the default `none` (no model = template fallback only).
The sketch shows the moving parts:

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31
Description: Pala API - frost engine, advisory agent, Hindi voice (ap-south-1)

Globals:
  Function:
    Runtime: python3.12
    Timeout: 20
    MemorySize: 256
    Environment:
      Variables:
        BEDROCK_MODEL_ID: !Ref BedrockModelId
        ALERT_TABLE: !Ref AlertTableName
        POLLY_VOICE: Kajal
        POLLY_ENGINE: neural
        ALLOWED_ORIGIN: !Ref AllowedOrigin

Parameters:
  BedrockModelId:
    Type: String
    Description: Exact model id or inference-profile id from the Bedrock console
  AllowedOrigin:
    Type: String
    Default: http://localhost:3000

Resources:
  AlertTable:
    Type: AWS::DynamoDB::Table
    Properties:
      TableName: pala_alert_state
      BillingMode: PAY_PER_REQUEST
      AttributeDefinitions:
        - { AttributeName: field_id, AttributeType: S }
      KeySchema:
        - { AttributeName: field_id, KeyType: HASH }

  HttpApi:
    Type: AWS::Serverless::HttpApi
    Properties:
      CorsConfiguration:
        AllowOrigins: [!Ref AllowedOrigin]
        AllowMethods: [GET, POST, OPTIONS]
        AllowHeaders: [content-type]

  AssessFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: backend/
      Handler: handlers.assess.handler
      Policies:
        - DynamoDBCrudPolicy: { TableName: !Ref AlertTable }
      Events:
        Assess:
          Type: HttpApi
          Properties: { ApiId: !Ref HttpApi, Path: /api/assess, Method: POST }
        Villages:
          Type: HttpApi
          Properties: { ApiId: !Ref HttpApi, Path: /api/villages, Method: GET }

  AdvisoryFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: backend/
      Handler: handlers.advisory.handler
      Policies:
        - Statement:
            - Effect: Allow
              Action: [bedrock:InvokeModel]
              Resource: "*"          # narrow to your model / inference-profile ARN later
      Events:
        Advisory:
          Type: HttpApi
          Properties: { ApiId: !Ref HttpApi, Path: /api/advisory, Method: POST }

  VoiceFunction:
    Type: AWS::Serverless::Function
    Properties:
      CodeUri: backend/
      Handler: handlers.voice.handler
      Policies:
        - Statement:
            - Effect: Allow
              Action: [polly:SynthesizeSpeech]
              Resource: "*"
      Events:
        Voice:
          Type: HttpApi
          Properties: { ApiId: !Ref HttpApi, Path: /api/voice, Method: POST }

Outputs:
  ApiUrl:
    Value: !Sub https://${HttpApi}.execute-api.${AWS::Region}.amazonaws.com
```

`ALERT_TABLE` above is the fixed table name; the DynamoDB policy needs the real table reference,
so if you prefer the generated name, add `ALERT_TABLE: !Ref AlertTable` under that function's own
`Environment` block and keep the `DynamoDBCrudPolicy` as written.

---

## 6. Deploy the API

```bash
cd backend && python -m pytest -q          # 20 passed before you ship
cd ..
sam validate
sam build
sam deploy --guided
#   Stack name: pala
#   Region: ap-south-1
#   Parameter BedrockModelId: <the exact id from step 2>
#   Parameter AllowedOrigin: http://localhost:3000
#   Allow SAM CLI IAM role creation: Y
#   PalaApi... Authorizer: N
#   Save arguments to samconfig.toml: Y
```

The output `ApiUrl` is your base URL. Smoke-test it:

```bash
API=https://<api-id>.execute-api.ap-south-1.amazonaws.com

# villages
curl -s "$API/api/villages" | head -c 400

# tonight, real forecast
curl -s -X POST "$API/api/assess" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar"}' | python3 -m json.tool | head -40

# what-if cold wave (should NOT write alert state)
curl -s -X POST "$API/api/assess" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","scenario":{"delta_c":-10,"clear_calm":true}}' | python3 -m json.tool | tail -20

# advisory for a RED field (use a field id from the previous response)
curl -s -X POST "$API/api/advisory" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","field_id":"f01","assessment":{...}}'

# guard proof
curl -s -X POST "$API/api/advisory?adversarial=1" -H 'content-type: application/json' \
  -d '{"village_id":"v-hisar","field_id":"f01","assessment":{...}}'

# voice
curl -s -X POST "$API/api/voice" -H 'content-type: application/json' \
  -d '{"text_hi":"शाम को खेत में हल्की सिंचाई करें।"}' | head -c 200
```

Check CloudWatch logs for the first call (`sam logs -n AdvisoryFunction --stack-name pala --tail`).

---

## 7. Host the front end on AWS Amplify

Fastest (no Git connection needed):

```bash
cd frontend
VITE_API_BASE="$API" npm run build
cd dist && zip -r ../pala-dist.zip . && cd ..
```

Amplify console → **Create new app** → **Deploy without Git** → drag `pala-dist.zip` → wait for
the `https://main.<id>.amplifyapp.com` link.

Or connect the GitHub repo: build command `cd frontend && npm ci && npm run build`, base directory
leave empty, output directory `frontend/dist`.

Then allow your Amplify domain in CORS and redeploy the stack:

```bash
sam deploy --parameter-overrides BedrockModelId=<id> AllowedOrigin=https://main.<id>.amplifyapp.com
```

### Wire the front end to the API

This is already implemented in `frontend/src/api.ts` and used by `App.tsx` and the phone simulator when
`VITE_API_BASE` is set at build time; on any error the app falls back to the offline path. For reference,
the three calls are:

1. `POST ${VITE_API_BASE}/api/advisory` in `sendAdvisory` → use the returned `action_ids`,
   `message_hi`, `source`, `guard`. Keep the local path as fallback and keep the label truthful
   (`Strands agent (guard passed)` only when `source === "agent"`).
2. `POST ${VITE_API_BASE}/api/voice` when the play button is pressed → decode `audio_base64` and play
   it with `new Audio("data:audio/mpeg;base64," + audio_base64)`. Label it `LIVE`.
3. Optional: `POST ${VITE_API_BASE}/api/assess` for the forecast so the badge flips to `LIVE`
   (fall back to the local engine on error).

Rebuild, zip `dist/`, upload the new zip to Amplify.

---

## 8. Make Pala speak first (EventBridge, after the demo works)

```bash
aws scheduler create-schedule --name pala-daily-1600-ist --schedule-expression "cron(30 10 * * ? *)" \
  --schedule-expression-timezone "Asia/Kolkata" --flexible-time-window Mode=OFF \
  --target '{"Arn":"<AssessFunctionArn>","RoleArn":"<scheduler-role-with-lambda:InvokeFunction>"}'
```

10:30 UTC is 16:00 IST. The handler with no `village_id` should loop over all villages and commit
the alert state (`commit: true`). For the hackathon, a plain EventBridge rule → Lambda target is
enough; the only change is `commit`.

---

## 9. Before you submit

- [ ] `cd backend && python -m pytest -q` → 20 passed
- [ ] `cd frontend && npm run build` → no TypeScript errors
- [ ] `$API/api/assess` answers with `forecast.source: "LIVE"` and the DynamoDB item appears after a real alert
- [ ] Amplify link opens in an incognito window on a phone; `?lite=1` also works
- [ ] No secrets in git: `git grep -n -i -E "AKIA|secret|token|password"` returns nothing sensitive
- [ ] README has the Amplify link, the video link and real screenshots
- [ ] `sam delete` removes the stack after the event if you do not want to keep it running (delete the
      DynamoDB table separately if you created it by hand)
