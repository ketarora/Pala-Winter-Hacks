# Playbook and guardrails

## The playbook (the only actions the agent may choose)

`backend/pala/playbook.json` is the full list. The Hindi lines are fixed in this file, not generated.

| id | Meaning | Source on file |
|---|---|---|
| `evening_light_irrigation` | light irrigation in the evening | IMD cold-wave advisory; IMD press release 2022-01-01 |
| `cover_young_plants` | cover nursery / young plants with straw, gunny bags, polythene | IMD cold-wave advisory |
| `light_smoke_on_bunds` | light smoke from dry leaves / weeds; **no stubble burning, follow local rules** | ICAR-CRIDA NAAS bulletin 13 Jan 2023; Lok Sabha answer 20.02.2006 — check local burning rules |
| `shelter_cattle` | closed shed and dry bedding | IMD press release 2021-12-30 |
| `ask_kvk_for_sprays` | the only way chemicals are mentioned: refer to KVK | safety rule |

**Why no sprays.** Official bulletins do mention chemical sprays (for example acid or thiourea) for
sensitive crops. A wrong dose or unsafe handling hurts people and crops, so Pala never states them.
It says "ask your KVK" and stops. That is a design decision, not a missing feature.

## Which actions are allowed for a field tonight

`backend/pala/actions.py` (and its TypeScript mirror `frontend/src/guard.ts`) computes the allowed
set from the field, before the LLM sees anything:

- green → nothing;
- `evening_light_irrigation` only if water is available tonight (tube-well, or a canal turn tonight);
- `cover_young_plants` only for seedling / vegetative / tillering stages;
- `light_smoke_on_bunds` at RED, or when water is not available;
- `shelter_cattle` only if the field has cattle;
- RED always appends `ask_kvk_for_sprays`, and it is never capped away.

## Agent system prompt (Strands agent on Amazon Bedrock)

```
You are Pala's advisory writer for Indian farmers. You receive a JSON assessment computed by deterministic code.
You must NOT change the risk level, temperatures or times.
Choose 2 to 4 action ids ONLY from the allowed list provided. Always include "ask_kvk_for_sprays" when level is RED.
Write message_hi: 2 to 4 short sentences in simple spoken Hindi (Devanagari), addressing the farmer by name,
naming the crop, saying roughly when the risk starts, then the chosen actions in plain words.
Never mention chemical names, doses, quantities with units, prices, links, or promises about crop outcomes.
If unsure, choose fewer actions. Output JSON only: {"action_ids":[...], "message_hi":"..."}
```

The model id comes from the environment variable `BEDROCK_MODEL_ID`. It is never hard-coded.

## The guard rejects

- unknown action ids, or ids outside the allowed set for this field;
- an empty message, or a message longer than 600 characters;
- **any number followed by a unit**: `ml, mg, gm, g, kg, l, ltr, litre(s), liter(s), ppm, %, percent,
  ग्राम, मिली, लीटर, किलो, प्रतिशत, पीपीएम` (digits or Devanagari numerals);
- **quantity words even without a number**: `ग्राम, मिली, लीटर, किलो, पीपीएम, चम्मच, ml, mg, kg, ppm,
  litre(s), liter(s), gram(s), spoon(s), teaspoon(s), tablespoon(s)`;
- **chemical words**: `thiourea, sulphuric, acid, urea, pesticide, fungicide, insecticide, थायो, सल्फ्यूरिक,
  एसिड, तेज़ाब, तेजाब, यूरिया, कीटनाशक, फफूंदनाशी, स्प्रे` and similar;
- links (`http://`, `https://`).

Clock times like "रात 2 बजे" are allowed (tested).

On rejection the fixed Hindi template from the playbook is used (`source: template_fallback`) and the
problems are returned. The farmer never sees the blocked text.

## Restraint rule (`engine.should_alert`)

GREEN → silent. Same-level repeat inside 20 h → silent. Escalation (AMBER → RED) → always send.
The alert state lives in DynamoDB (`pala_alert_state`, key `field_id`) when the API is deployed; the
inline demo runs stateless and labels every non-green field as a first alert.

## Guard self-test

The UI's **Under the hood → Test the guard** button feeds an agent-style message that contains a dose
("2 ग्राम थायोरिया … 1 लीटर पानी में") through the same validation, shows the block reason and the
template message that replaces it. The planned HTTP route for this is `POST /api/advisory` with
`adversarial=1`.

## Known limit

The guard is a rule-based safety net, not a proof. A spelled-out number word ("do gram") or a
chemical name not in the list could pass. We say this out loud rather than hide it; the allowlist of
action ids means an unknown action can never be emitted, and the fixed template is always safe.
