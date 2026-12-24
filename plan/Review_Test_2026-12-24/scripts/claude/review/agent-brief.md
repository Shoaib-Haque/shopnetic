# Brief for code-sweep agents (2026-12-23)

You are doing a READ-ONLY code audit of `/var/www/html/idea/shopnetic-review` (branch dev-shb, HEAD 1c2a0d99).

Hard rules:
- Do NOT edit, create or delete any file in `/var/www/html/idea/shopnetic-review` or `/var/www/html/idea/shopnetic` except your one output file.
- No git commands that change anything. No DB, no network, no running servers, no pnpm install. Reading files and grep only. You may run `pnpm exec tsc`/vitest unit tests only if truly needed, never integration tests.
- Never open or print any `.env` file (only `.env.example`).
- Never print an email address, password, key or token found in seed files.

Method:
1. Read the plan doc(s) for your area in `plan/` first (status, decisions, "as built" sections) and `plan/VERIFY_RULES.md` sections 3, 4, 6.
2. Read the real code end to end: contracts (packages/contracts), API module (apps/api/src/<area>), workers jobs, packages/payments if relevant, admin/seller/storefront features, Prisma schema + migrations for the area.
3. Check: SSoT (server decides money/state/permissions), cache invalidation, no full-list reloads on mutation, reactive field round-trip, status-gated single roles, indexes + expand-only migrations, idempotency + webhook replay, races (atomic conditional updates / FOR UPDATE / unique keys), audit rows for staff writes, permission checks + 404-not-403 on others' rows, input validation FE/BE parity, raw UUIDs shown to humans, hard-coded strings (L1), error/empty states, tests that exist vs missing.
4. Also confirm or refute each Gemini finding listed for your area (from `/var/www/html/idea/shopnetic/tmp/gemini_review_2026_12_23/gemini_code_review_findings_2026_12_23.md`), with file:line proof. Say CONFIRMED / REFUTED / PARTLY and why.
5. Skip anything the plan marks Deferred / Planned, unscheduled / Flagged gap / out of scope; list such items under "Deferred, not flagged".

Output: write ONE markdown file at the path given in your task, with:
- `## Coverage` — every sub-area you checked, each marked `checked, clean` or `checked, findings: <ids>`, and anything you did NOT get to.
- `## Gemini findings` — one line each: id, verdict, proof.
- `## Findings` — new findings only, ids `<PREFIX>-01`…, each with: severity (HIGH/MED/LOW), file:line, what is wrong, concrete failure scenario, suggested fix, confidence (sure / likely / needs live check), and "live check idea" (how to prove it on the review stack: API call or DB query or UI step).
- Be precise. No finding without a file:line you actually read. Do not pad: a clean area is fine to report as clean.
Final message to the parent: 5 lines max — file path, counts by severity, top 3 items.
