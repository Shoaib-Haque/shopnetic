# Review and test round, 2026-12-23 to 2026-12-24

The full code review, live checks, launch-readiness checks and load tests of Shopnetic by two
reviewers (Claude and Gemini), combined into one place so nothing is lost. **Nothing here is fixed
yet**: the owner's rule (2026-12-24) is that fixes wait until all features are built (seller depth
SD3–SD6, then fraud).

## Files

| File | What it holds |
| --- | --- |
| `FINDINGS.md` | **Start here.** One combined list (RV-1…RV-137) with a final severity, sources, proof, evidence pointer, short fix and a note on disagreements, plus what passed. |
| `METHODS.md` | How every test was run: the stack, the load copy, tools, commands, shapes, measurements, the partial soak, what was not run, and side effects on review and dev. |
| `PLAYBOOK.md` | The same knowledge in general form, for other projects of the same shape (Next.js + Node API + Prisma + Redis + search + payments). |
| `details/claude/` | Claude's full write-ups: the sweep summary (01), test summary (02), live log (03), launch-readiness and load report (04), and the code areas A–F with file:line, failure scenario, fix and how to re-check. |
| `details/gemini/` | Gemini's code review (F-001…F-040) and live review (L-001…L-022), as written by Gemini. |
| `evidence/launch/` | Text outputs of the 2026-12-24 tests: k6 summaries and integrity checks, sale tests, soak samples, ZAP reports, headers, isolation, rate limits, outages, ledger SQL, restore drill, smoke, axe, keyboard, Lighthouse summary. |
| `evidence/sweep/` | Test-suite logs, the schema diff and the live probe outputs from 2026-12-23. |
| `scripts/claude/k6/` | k6 load scripts, the soak sampler and the integrity check (README inside). |
| `scripts/claude/review/` | Claude probe scripts. Gemini's 22 browser scripts stay in `tmp/gemini_review_2026_12_23/*.mjs` only (they contain the seed password). |

## Summary

| Final severity | Rows | The ones to read first |
| --- | ---: | --- |
| CRITICAL | 1 | RV-1: a staff account can get an admin token without TOTP via the buyer login + staff refresh. |
| HIGH | 18 | Staff MFA (RV-2, RV-17), rate limit (RV-3), no buyer/seller password reset (RV-4), demo seed in production (RV-5), tax reversal on returns (RV-6), wallet-paid COD parcels (RV-7), chargeback ledger (RV-8), CSV import gaps (RV-9, RV-10), Redis-only schedules (RV-11), storefront leak (RV-12), DB pool and the checkout deadlock (RV-13, RV-14), search at scale (RV-15, RV-16), stuck inquiries (RV-18), tests on the dev DB (RV-19). |
| MED | 47 | Search staleness, missing transactions and locks, list paging, headers, CSRF, a11y, mail retry, perf limits, realtime duplicates. |
| LOW | 69 | Smaller bugs, docs drift, test hygiene. |

How the two reviews compare:
- **Both found:** cross-plane login, the recovery-code race, XFF, robots, the audit log UUIDs, the reco cache, staff session ids, headers, Redis persistence, titles and contrast.
- **Only Gemini:** the phone-throttled speed numbers, tap targets, empty `alt`, the 5-minute search hang, AEO JSON-LD, F-039/F-040, and the successful 3-D Secure and real-dispute runs.
- **Only Claude:** the tax reversal bug, the COD wallet parcels, CSV digital/price gaps, the lock-order deadlock, list paging, CSS injection, PII in audit rows, and all load and soak results.
- **Gemini claims refuted or narrowed by Claude:** F-016 (the sitemap does not break), F-023 (no fields lost), F-007/F-008 (the wrong payment case), F-038 (the indexes exist).

## State at the time of writing (2026-12-24, after the power cut)

- The 1 h backend soak stopped after 9 min because of a power cut. The partial result is in METHODS section 4.12: no failures, flat workers and realtime, and the API still warming up. It needs a rerun.
- After the reboot, review's Redis was empty (sessions, queues and job schedules lost; RV-11 in real life) and the review apps were not running.
- Copies, scratch DBs, the extra Mailpit and Redis db 7 created by the load tests are all removed.
- Screenshots (about 74 MB) are not in git. They stay in `tmp/gemini_review_2026_12_23/evidence/` and `tmp/claude_review_2026_12_23/`; the findings describe them in words.
- Large raw files are left in tmp only: Lighthouse JSON reports, heap profiles, the k6 search-ramp log and the parallel unit-test log.
