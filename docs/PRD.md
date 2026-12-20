# PRD — Pala (पाला), the quiet frost guardian

## Problem
On clear, calm winter nights in north India, the crop canopy can get colder than the air reading in a forecast, and rabi crops at sensitive stages (mustard, gram, potato; wheat at heading) can be damaged. Official advisories exist (IMD, ICAR): light evening irrigation, covering young plants, bund smoke. The gap is *targeting and timing*: a district-level warning reaches everyone, so it gets ignored; the farmer whose mustard is flowering tonight and the farmer whose wheat is still tillering hear the same thing.
Past cold waves caused serious losses: a Lok Sabha answer reports that Haryana saw up to 50% damage in mustard and 30% in gram after the January 2006 cold wave. (Historical figure, one event; cite as such.)

## Users
- **Primary: the farmer** (Hindi-speaking, often on a basic phone; wants one short voice note, only when it matters).
- **Secondary: the village-level coordinator** (sarpanch / FPO / KVK extension worker) who sees tonight's red list on one screen.
- **Not the user: the builder.** (Same pattern as Suraksha: built for someone who is not the person at the keyboard.)

## Product principles
1. **Quiet by default.** No risk for this crop at this stage → no message. Success is measured in alerts *not* sent.
2. **Explainable.** Every verdict can be opened and traced to hourly numbers.
3. **Safe.** Actions come from a fixed sourced playbook. Never chemical names or doses; always "ask your KVK".
4. **Honest.** Provisional science and simulated delivery are labelled.

## Scope for this build (the hackathon)
In: village night forecast → per-field verdict → restraint rule → agent-chosen playbook actions → Hindi text → Polly voice → phone simulator → coordinator dashboard in 3D → trace panel.
Out: real SMS/WhatsApp delivery, real farmer data, field validation, payments, soil moisture sensing.

## Success criteria (demo)
- A baseline night shows mixed verdicts and at least one crop deliberately left alone (wheat at tillering).
- Dragging the cold-night slider changes verdicts monotonically and visibly.
- One Hindi voice note plays; one adversarial (dose-containing) message is blocked.
- "N alerts sent, M farmers left undisturbed" counter updates live.

## Metrics we can honestly show
Unit tests passing, engine latency, number of fields assessed per call, guard block demonstration. We do **not** claim crop-saving impact: it is unmeasured.

## Next step beyond the hackathon
Pilot with a KVK: calibrate canopy-temperature model against nearby station/IMD observations, fix thresholds per variety and stage with agronomists, consent-based farmer onboarding, WhatsApp Business / IVR delivery.
