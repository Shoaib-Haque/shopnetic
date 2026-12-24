k6 scripts used 2026-12-24 against a COPY of review (API 4020, realtime 4031, fake payments).
The scratch folder that held users.json, soak-users.json, slugs/offers lists, env files and the
k6 binary was wiped by a reboot; regenerate them before reuse. soak.js / soak-sampler.sh were
rewritten here from the session after the power cut (same content as the run, token path fixed).
Passwords come from env (LRPW, SELLERPW); never hard-code them.
