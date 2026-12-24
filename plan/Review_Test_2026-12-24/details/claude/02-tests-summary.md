# Test run (main checkout = review HEAD 1c2a0d99), 2026-12-23

| Check | Result | Log |
|---|---|---|
| typecheck (all workspaces) | PASS | tests-1-typecheck.log |
| lint | PASS | tests-2-lint.log |
| prettier check | PASS | tests-3-format.log |
| root `pnpm test` (turbo, parallel) | FAIL: seller, storefront flaky under load; turbo stopped api/admin/workers early | tests-4-unit.log |
| api unit (alone) | PASS 655/655 | tests-6-unit-api.log |
| seller unit (alone) | PASS 240/240 | tests-6-unit-seller.log |
| admin unit (alone) | 2 fail, both PASS on rerun → flaky (product-offers-dialog pagination, admin-returns-carrier) | tests-6/8-admin |
| storefront unit (alone) | 564/564 tests pass; 1 file fails: `src/components/ui-primitives.test.tsx` is only a comment (tests moved to packages/ui) → "No test suite found" | tests-6-unit-storefront.log |
| storefront cart+checkout rerun | PASS 138/138 (earlier fails were load timeouts) | tests-8-storefront-rerun.log |
| packages (auth, contracts, payments, ui, documents, http-client, realtime, search-indexer) | PASS | tests-4-unit.log |
| api integration (scratch DB, serial) | 942 pass, 2 fail | tests-5-api-integration.log |
| workers tests, default (parallel files, used scratch DB) | 8 files fail: FK violations, deadlocks | tests-6-unit-workers.log |
| workers serial, used scratch DB | 4 files / 8 tests fail | tests-8-workers-serial.log |
| workers serial, FRESH scratch DB | 2 files / 3 tests + 1 suite fail | tests-9-workers-fresh-db.log |
| document-issue-sweeper alone on fresh DB | PASS 4/4 | — |

## Test findings
- TST-01 MED: apps/workers has DB integration tests mixed into `vitest run` with no `fileParallelism: false` (apps/api has it). Default run → cross-file FK violations and deadlocks. Even serial, tests depend on order and leftover rows: document-issue-sweeper fails after other files (a leftover candidate with null `dueSince` → `TypeError` at document-issue-sweeper.ts:108) but passes alone.
- TST-02 LOW: reco-jobs.integration.test.ts needs seeded products ("scratch DB needs 4 active products"), so it fails on a fresh DB instead of creating its own rows.
- TST-03 LOW: app.bootstrap.integration.test.ts logs in as buyer@shopnetic.test with the seed password, so it depends on seed data in the scratch DB (401 here).
- TST-04 LOW: campaigns-cm3b.integration.test.ts:536 Prisma error on a used scratch DB (data dependent).
- TST-05 LOW: storefront ui-primitives.test.tsx is an empty file that fails the suite; delete it.
- TST-06 LOW: root `pnpm test` is flaky under full parallel load (storefront cart/checkout, seller bogo modal time out); each passes alone.
- Robustness note: document-issue-sweeper.ts:108 crashes the whole sweep on one candidate with a null `dueSince` (capture `succeeded` with null `succeeded_at`). None on review today (0 rows), but one bad row would stop all invoice issuing; skip and log instead.

Scratch DBs used: rc0 scratch (existing), shopnetic_scratch_sweep1223 (new, created for this run).
