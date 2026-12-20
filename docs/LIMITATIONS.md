# LIMITATIONS & HONEST STATUS (copy into the README)
| Area | Status |
|---|---|
| Weather data | LIVE from Open-Meteo when reachable, otherwise CACHED fixture (labelled). Grid-cell resolution, not field-level |
| Frost model | Transparent heuristic for canopy cooling; **not validated** against observations |
| Thresholds / stage boundaries | **Provisional**, to be replaced with ICAR/IMD/university-sourced values; badge shown in UI until then |
| Farmers and fields | SYNTHETIC |
| Delivery (SMS/WhatsApp/IVR) | SIMULATED in the phone simulator; real delivery needs registration/consents |
| Voice | LIVE Polly synthesis; Hindi pronunciation not reviewed by a native agronomist |
| Agent | Constrained to playbook ids; guard tested; no field trial |
| Advice | General cold-wave practices from official advisories; not a substitute for KVK / agronomist advice; smoke advice must respect local burning rules |
| Impact | Unmeasured. Historical losses cited are from past events, not claims about Pala |
| Security | No auth in the demo; no real personal data stored |
