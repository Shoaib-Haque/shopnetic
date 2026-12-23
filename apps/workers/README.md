# @shopnetic/workers

Background job processors (BullMQ) — `apps/api` enqueues, this process
consumes. Not a staged extraction of the monolith: it's already its own
deployable, split by role from the start
(`plan/31-background-jobs-and-queues.md` section 3).

```bash
pnpm --filter @shopnetic/workers dev    # tsx --watch, loads .env
```

## Queues

| Queue                                     | Job               | Processor                                | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------- | ----------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mail`                                    | `send`            | `src/mail/mail-processor.ts`             | Payload is already-rendered `{ to, subject, text }` — `apps/api`'s `MailService` owns templates/locale, this only does SMTP delivery via nodemailer. Job shape: `@shopnetic/events`' `MailSendJob`.                                                                                                                                                                                                                                                                                                                  |
| `sale-window-sweep`                       | `sweep`           | `src/catalog/sale-window-sweeper.ts`     | Periodic repeatable job (default every 5m via `SALE_WINDOW_SWEEP_MS`). Persists watermark in Redis (`search:sale-window:last-run`). Queries Postgres for offers whose promotional window (`sale_starts_at` or `sale_ends_at`) transitioned since last run (with 1m overlap) and enqueues variant upsert jobs to `search_index` queue with deduplication IDs `sale_window_${variantId}_${nowEpochMinute}`.                                                                                                            |
| `payout-run`                              | `run`             | `src/payouts/payout-run.ts`              | Weekly seller payouts (plan/45 PO-T12): Monday `03:00 UTC` and once on worker start when this week has no `done` run (`PAYMENT_PROVIDER=stripe` only). One `payment.payout_run` row per week; open rows retried first with their own idempotency key. Manual run: `pnpm --filter @shopnetic/workers payout:run [--week=YYYY-MM-DD] [--retry-failed]` (a Monday, not a future week; refuses non-test keys).                                                                                                           |
| `seller-statements`                       | `monthly`         | `src/statements/seller-statements.ts`    | Monthly seller statements (plan/45 PO-T30): 1st of the month `04:00 UTC`, last month, PDF + CSV per seller with ledger activity at `statements/{sellerId}/{YYYY-MM}` and one `payment.seller_statement` row (re-run replaces). Manual run: `pnpm --filter @shopnetic/workers seller:statements [--month=YYYY-MM]` (a month that is over).                                                                                                                                                                            |
| `stripe-reconcile`                        | `reconcile`       | `src/payments/stripe-reconcile.ts`       | Nightly at `02:30 UTC` and once on worker start (`PAYMENT_PROVIDER=stripe` only); looks back 14 days (bounded by first `ok`, max 7/run) and records each day in `payment.reconciliation_run`. Manual run for any past UTC day updates that day's run row and refuses today/future UTC days (`pnpm --filter @shopnetic/workers stripe:reconcile --day=YYYY-MM-DD`, refuses non-`sk_test_` keys).                                                                                                                      |
| `carrier-label-sweep`                     | `sweep`           | `src/shipping/carrier-label-sweeper.ts`  | Every minute (plan/50 SH4a): buys labels whose card charge finished, looks up labels after a lost answer, copies label files, sends voids. With `CARRIER_PROVIDER=none` it only logs how many labels wait.                                                                                                                                                                                                                                                                                                           |
| `carrier-label-daily`                     | `sweep`           | `src/shipping/carrier-label-sweeper.ts`  | Daily `03:40 UTC`: reads void results, deletes our copy of a label file 30 days after delivery or void.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `document-issue` & `document-issue-sweep` | `issue` / `sweep` | `src/payments/document-issue-sweeper.ts` | `document-issue-sweep` runs every 1 min (`document-issue-sweep-every-1m`) to queue `document-issue` jobs (`concurrency: 1` so backlog numbering follows paid/refund order; `doc-invoice-<subOrderId>` / `doc-credit_note-<refundId>`, 5 attempts, 30 s exponential backoff) for paid parcels missing an invoice PDF and succeeded refunds missing a credit note PDF. Raises `document_not_issued` only when due >= 1 h AND the job has already run at least once (`attemptsMade >= 1`), and resolves it when stored. |
| `report-rollup`                           | `sweep`           | `src/reports/report-rollup.ts`           | Daily report rollups every 15 min (`report-rollup-every-15m`, `concurrency: 1`, `plan/30` RP1): recomputes today & yesterday (UTC), backfills missing days from the first paid moment oldest-first (max 31/run), and runs the ledger check on non-final days >= 2 UTC days old (raising/resolving `report_ledger_mismatch`). Manual rebuild CLI: `pnpm --filter @shopnetic/workers report:rebuild --from=2026-12-01 --to=2026-12-07 [--dry-run]`.                                                                    |
| `reco-hourly`                             | `lists`           | `src/reco/reco-lists.ts`                 | Best-seller lists hourly at :10 UTC (`plan/52` RC-T17): trending 7 days, popular now, per category (with parents) from `report.daily_product`; per US state from paid parts; bumps `reco:cache:v` after writing. CLI: `pnpm --filter @shopnetic/workers reco:run -- --job=hourly`.                                                                                                                                                                                                                                   |
| `reco-nightly`                            | `pairs`           | `src/reco/reco-pairs.ts`                 | Nightly 03:30 UTC (`plan/52` RC-T18, RC-T24): bought together, also bought, also viewed, search term products, similar products; each kind in its own transaction; bumps `reco:cache:v`. CLI: `pnpm --filter @shopnetic/workers reco:run -- --job=nightly`.                                                                                                                                                                                                                                                          |
| `messaging-reply-stats`                   | `nightly`         | `src/messaging/reply-stats.ts`           | Nightly seller reply-speed buckets (`messaging-reply-stats-daily`, `15 2 * * *`, `concurrency: 1`, `plan/48` MS2): computes 30-day median reply time (unanswered > 24 h capped at 7 days) for sellers with >= 5 turns and updates `seller.reply_bucket`. Manual CLI: `pnpm --filter @shopnetic/workers messaging:reply-stats`.                                                                                                                                                                                       |
| `messaging-retention`                     | `daily`           | `src/messaging/retention.ts`             | Daily at `03:30 UTC` (`concurrency: 1`, `plan/48` MS-T15): deletes message threads 6 months after the last message / return window / closed return or dispute, with their files. Open returns, disputes and reports keep the thread. Uses `RETURN_WINDOW_DAYS`. Logs counts only.                                                                                                                                                                                                                                    |
| `return-sweeper`                          | `sweep`           | `src/orders/return-sweeper.ts`           | Every 15 min (`return-sweeper-every-15m`, plan/47): 24 h inspection reminder, 2-day auto-accept with the return refund, and (RT4) refunds of COD returns left `accepted` with no refund to the buyer wallet (50 per run).                                                                                                                                                                                                                                                                                            |

Everything else in the header comment of `src/main.ts` (payouts, exports,
reindex\*, report rollups, retention sweeps) — `*` search reindex is actually
`apps/search-indexer`'s own consumer, not this app's, per
`11-search-and-catalog.md` section 4 — lands here as those features are built,
each with its own row in this table and in
`plan/31-background-jobs-and-queues.md` section 5's job catalog.

## Env

`REDIS_URL` (same Redis `apps/api` talks to), `SMTP_URL`, `MAIL_FROM`, the web addresses of
the links in order emails (`APP_WEB_URL`, `SELLER_WEB_URL`, `ADMIN_WEB_URL`, `ADMIN_BASE_PATH`), and
the platform legal block printed on invoices and credit notes (`PLATFORM_LEGAL_NAME`,
`PLATFORM_LEGAL_ADDRESS`, required in `NODE_ENV=production`), and the carrier switch
(`CARRIER_PROVIDER`, `SHIPPO_API_KEY`, `CARRIER_SENDER_EMAIL`, `CARRIER_SENDER_PHONE`, same values as
`apps/api`; a bad setup stops the boot) — see
`.env.example`. Validated once at boot (`src/config/env.ts`); a missing/
invalid var fails startup loudly.

## Tests

```bash
pnpm --filter @shopnetic/workers test
```

Tests that need Postgres run only when `DATABASE_URL` names a database containing `scratch` (or in CI);
with any other value they are skipped (`vitest.setup.ts`), because some of them truncate tables.

`mail-processor.test.ts` mocks the nodemailer
transporter and asserts the job payload is sent as-is, and that a
transporter failure propagates (so BullMQ's retry actually fires on it).

## Messaging CLI commands

```bash
pnpm --filter @shopnetic/workers messaging:reply-stats
pnpm --filter @shopnetic/workers messaging:unanswered
pnpm --filter @shopnetic/workers messaging:retention
```
