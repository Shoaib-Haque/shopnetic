# 31 — Background Jobs & Queues

Status: DRAFT
Related: `02-architecture.md` (section 4), `07-data-model.md` (outbox),
`11-search-and-catalog.md` (section 4), `15-realtime-and-notifications.md`,
`17-infrastructure-devops.md`, `25-database-conventions.md`,
`adr/0003-modular-monolith-first.md`, `CODING-RULES.md` section Q

## 1. Problem this solves

Mail (and anything else external/slow) is currently sent **inline, inside the
request handler** — `await this.mail.sendXxx(...)` in `identity.service.ts`,
`staff-invite.service.ts`, `staff-auth.service.ts`. Three concrete failure
modes fall out of that:

- A slow or unreachable SMTP server blocks the request that triggered it.
- A crash (or just a thrown error) between the DB write committing and the
  mail call completing **loses the email silently** — the account/token
  exists, nothing was ever sent, and there's no record it was supposed to be.
- A burst (e.g. many registrations at once) opens that many concurrent SMTP
  sends with no backpressure — some can simply fail under load with nothing
  retrying them.

`identity.service.ts` already has a `// TODO(outbox): write
identity.account_registered inside this write path.` comment — this doc is
the concrete plan behind that TODO, generalized to every job-shaped piece of
work, not just this one call site.

`02-architecture.md` section 4 already named the pattern in the abstract:

> **Async commands** (queue) — do this reliably, eventually
> (`notification.send`, `payout.execute`, `search.reindex`) — retries + DLQ +
> alert on DLQ depth.

This doc makes that concrete: which queue tech, where it runs, how a job gets
from "something happened" to "reliably processed," and a standing checklist
so a future feature reaches for this without the question being re-asked.

## 2. Decision: BullMQ on the Redis we already run

- Redis is already provisioned (`REDIS_URL`, `apps/api/src/config/env.ts`) —
  reuse it, no new infra to stand up for the first slice.
- **BullMQ**, not:
  - Raw Redis lists — reinvents retries/backoff/DLQ/concurrency by hand.
  - RabbitMQ — a real broker is the right call once a trigger in
    `adr/0003-modular-monolith-first.md` actually fires (a consumer in another
    language, or Realtime/Search genuinely extracting); premature for a
    single Node process talking to itself via Redis.
  - pg-boss — puts job traffic on the primary Postgres instance for no reason
    when Redis is already sitting there unused for this.
  - Cron alone — wrong tool for "process a backlog as it arrives" (see
    section 6).
- Not just named in the plan — `apps/workers` **already exists in the repo**
  as a scaffolded stub (`apps/workers/src/main.ts`: *"Background job
  processors (BullMQ) — payouts, emails, exports, reindex, report rollups,
  retention sweeps... STUB: boots and idles. Queues + processors land as
  features need them."*). This doc is what makes that stub real.

## 3. Where it runs: `apps/api` enqueues, `apps/workers` processes

This is **not** an ADR-0003 extract-on-trigger decision — `apps/workers` is
already its own deployable in the repo today, not a module being carved out
of the monolith. ADR-0003 governs when a *bounded context* (identity,
catalog, payments — each with its own schema and service boundary) earns its
own process; a job-processor process isn't a bounded context, it's a second
consumer of the same Redis the API already talks to. So there's no
extraction step to defer — split by role from the start:

- **`apps/api` is producer-only**: it writes the outbox row / enqueues the
  BullMQ job (section 4) and never processes one itself.
- **`apps/workers` is consumer-only**: it's where the `Worker`/`Queue`
  instances and every processor function actually live. This is the stub's
  entire reason to exist — fill it in, don't route around it.
- Each BullMQ `Queue`/`Worker` gets its **own** dedicated `ioredis`
  connection (`maxRetriesPerRequest: null`, per BullMQ's own requirement for
  blocking commands) — not `apps/api`'s existing `RedisService` connection,
  which is tuned differently (`maxRetriesPerRequest: 2`) for rate-limit
  buckets. Implemented as `apps/api/src/queue/mail-queue.service.ts`
  (producer) and `apps/workers/src/mail/mail-processor.ts` +
  `apps/workers/src/main.ts` (consumer).

## 4. The reliability chain: outbox → relay → queue → worker

Concrete version of `02-architecture.md` section 4's outbox pattern, for job
dispatch specifically:

1. The business write and an `outbox` row land in the **same DB transaction**
   (`CODING-RULES.md` Q1/Q3 — no external calls inside the transaction).
2. A relay (poll the outbox table on an interval, or Postgres LISTEN/NOTIFY)
   picks up unpublished rows and enqueues the matching BullMQ job, then marks
   `published_at`.
3. BullMQ owns retries, exponential backoff, and the dead-letter queue from
   there.
4. Every processor is **idempotent** — the job carries the same key a
   re-delivery would carry, so an at-least-once redelivery is a no-op. This
   is the existing inbox/dedupe rule in `02-architecture.md` section 4,
   applied to job processors specifically.

Why not enqueue straight from the request handler and skip the outbox row?
Because that reintroduces exactly the bug this doc exists to fix: if the
process dies between the DB commit and the enqueue call, the job never
existed anywhere. The outbox row is committed atomically with the state
change, so the job survives a crash even before the relay has run.

- **Outbox Relay Implementation (Shipped 2026-11-11, Extended 2026-11-17):**
- **Relay Poller (`apps/workers/src/outbox/outbox-relay.ts`)**: Batched periodic poll using PostgreSQL `FOR UPDATE SKIP LOCKED` across all 4 bounded context outbox tables (`catalog.outbox`, `inventory.outbox`, `seller.outbox`, `identity.outbox`). Concurrency-safe across multi-pod workers, avoids `LISTEN/NOTIFY` 8KB payload caps and reconnect drop risk. Uses an adaptive polling cadence (500ms active / 2000ms idle / immediate 0ms drain when a batch is full) and dispatches to BullMQ `QueueName.DOMAIN_EVENTS` (`domain-events`) with deterministic `jobId: `${schema}_${row.id}`` providing at-least-once delivery with idempotent deduplication, then marks `published_at = NOW()`. Also routes relevant outbox events (`catalog`, `inventory`, and `seller.status_changed`/`seller.created`/`seller.profile_updated`) directly into BullMQ `QueueName.SEARCH_INDEX` (`search_index`) with deterministic job IDs (`search_${action}_${row.id}`) for consumption by `apps/search-indexer`.
- **Historical Baseline Migration**: Applied `20261111150000_outbox_historical_published_at_baseline` setting `published_at = created_at WHERE published_at IS NULL` across all 4 outbox tables, acknowledging 18,455 pre-existing dev/seed rows before relay activation.
- **Domain Event Processor (`apps/workers/src/outbox/domain-event-processor.ts`)**: Consumes `QueueName.DOMAIN_EVENTS`. Parses incoming payloads with Zod schemas at the perimeter (`draftApprovedPayloadSchema`, etc.) and implements telemetry and projection sinks for `catalog.draft_approved`, `catalog.draft_rejected`, `catalog.draft_partially_approved`, `catalog.draft_cancelled`, and fallback sinks for all other domain events.
- **Invariant — Strict No-Mail Policy on Domain Event Consumer**: Review notifications to proposers remain synchronous in `reviewDraft()` (`apps/api/src/catalog/services/shadow-draft.service.ts`). `domain-event-processor` has ZERO `MailService` or nodemailer dependencies to prevent double-emailing.
- **Identity Outbox Wire-up**: Created `apps/api/src/identity/identity-outbox.ts` (`writeIdentityOutbox`) and wired `identity.account_registered` atomically within `identity.service.ts#register`.
- **Lost jobs are sent again (RV-151, 2026-12-29)**: the relay sets `queued_at` for the event job, and `search_queued_at`
  for the search job (catalog, inventory and seller rows). Each job clears its own column when it is done. Every 5 minutes
  the relay sends rows older than 30 minutes again with the same job id, for at most 24 hours; then it logs an error with
  the row ids. Events that send a plain email are cleared before the first email, so no email goes out twice. The later
  queues (`mail`, `notification-dispatch`) rely on a Redis that keeps its data (`LAUNCH-READINESS.md` LR-20).

## 5. Job catalog

`apps/workers` is the default home for a new job (general-purpose BullMQ
processors — mail, payouts, exports, report rollups). Check the Notes column
first: a couple of domains already have their own dedicated consumer app
documented elsewhere (search — see below) — don't assume `apps/workers`
without checking.

Grows as features land. Add a row when a new job type ships; don't keep a
second list anywhere else.

| Job | Trigger | Idempotency key | Retry policy | Notes |
|---|---|---|---|---|
| `mail.send` | every `MailService.sendXxx` call (register, resend, invite, forgot-password) | **none yet** — each call is its own job, no `jobId` dedup | exponential backoff, 5 attempts, then DLQ (`removeOnComplete: 500`, `removeOnFail: 5000`) | shipped (section 8); BullMQ's own retry needs no key (same job instance) — a caller-side double-submit (e.g. a double-clicked "resend") isn't deduped, since none of these calls carry a stable natural key to build a `jobId` from without more design. Low-stakes enough to leave as a follow-up, not a blocker |
| `domain-events` | outbox relay poll across `catalog`, `inventory`, `seller`, `identity` outbox tables | `${schema}_${row.id}` (outbox row UUID) | exponential backoff, 3 attempts (`removeOnComplete: true`) | shipped (section 4); consumes `catalog.draft_*` (pure domain event sink with strict no-mail policy) and routes domain events across contexts |
| `search.reindex` | catalog/variant/offer write, or seller profile/status change (`seller.status_changed`, `seller.created`, `seller.profile_updated`) | entity id (`search_${action}_${row.id}`) | backoff, alert on DLQ depth | **not** `apps/workers` — its own dedicated consumer, `apps/search-indexer` (per `11-search-and-catalog.md` section 4). Supports `upsert`, `delete`, and `reindex_seller` (queries all offers of that seller and rebuilds documents in batches to synchronize `sellerSlugs`, `buyBoxWinningSellerName`, and `sellerOffers`) |
| `sale-window-sweep` | periodic BullMQ repeatable job (`upsertJobScheduler`) every 5m | scheduler ID `sale-window-sweeper` | recalculates buybox first, logs + continues per variant, retries search index jobs 3x with exponential backoff; holds Redis watermark on any failure so un-swept transitions retry on next cycle | Sweeps offers whose `sale_starts_at` or `sale_ends_at` crossed the persisted Redis watermark `search:sale-window:last-run` (covers `(lastRun - overlapMs, now]`, 24h fallback if key absent). For each transitioned variant: recalculates buy-box first, logs and continues per variant on failure, enqueues deduplicated `variant.sale_window_transition` upsert jobs to `QueueName.SEARCH_INDEX` (`sale_window_${variantId}_${nowEpochMinute}`) with 3 retry attempts and exponential backoff, and only advances the Redis watermark when all variants succeed. *Scaling & resiliency note (Finding F4):* as offer volume grows, add partial indexes on `inventory.offer(sale_starts_at)` and `inventory.offer(sale_ends_at)` `WHERE sale_* IS NOT NULL` to prevent periodic sequential scans; additionally cap the watermark lookback window (`SALE_WINDOW_LOOKBACK_HOURS`) and alert on persistent failures so an uncapped window does not expand indefinitely. |
| `payment-settle-sweep` | BullMQ repeatable job every minute | key of the payment operation (`capture:…`, `refund:…`, `void:…`) | waits 1, 2, 5, 15, then every 60 min; never gives up, logs an error from the 10th attempt | `settlePending` of `packages/payments`: finishes captures, refunds and voids left open by a crash or timeout. Claims one row at a time, safe in several workers (`42` section 5) |
| `carrier-label-sweep` | BullMQ repeatable job every minute (`carrier-label-every-minute`), registered also with `CARRIER_PROVIDER=none` | label id; each step claims its label under the lock through `next_try_at` | the next run tries again; one failing label is logged and the others go on | `50` SH-T39, SH-T40, SH-T44, SH-T49: buys `pending` labels whose card charge finished, looks up `buying` labels after a lost answer, copies missing label files, sends voids. With provider `none` it only logs how many labels wait |
| `carrier-label-daily` | BullMQ repeatable job, 03:40 UTC (`carrier-label-daily`) | label id | next day | `50` SH-T44, SH-T49, SH-T64, SH-T65, SH5a-fix M2: reads void results Shippo queued, deletes our copy of a label file 30 days after delivery or void (`file_deleted_at`), checks up to 500 quiet carrier labels (>48h without event, >20h cooldown) and enqueues `carrier-tracking`, re-queues up to 500 events unprocessed for >10 min, and sends one `SUBORDER_CARRIER_NO_SCAN` outbox event after 72h packed without scan |
| `carrier-tracking` | BullMQ job enqueued by carrier webhook or daily check (`QueueName.CARRIER_TRACKING`) | `eventRef` | exponential backoff, 5 attempts | `50` SH-T60, SH-T62: locks label row, processes unprocessed `shipping.tracking_event` rows in `eventAt` order without moving boxes backwards (`TRANSIT`, `DELIVERED`, `RETURNED`, `FAILURE`) |
| `payout.execute` | payout cycle | payout batch id | backoff + manual review on DLQ (money — no silent drop) | see `13-payments-and-payouts.md`; full outbox required, no shortcut |

## 6. Queue vs. cron — pick correctly

| | Queue (BullMQ) | Cron |
|---|---|---|
| Shape | "process N things reliably as they arrive" | "run this one thing on a schedule" |
| Backlog handling | per-item retry/backoff, bad items isolated to the DLQ | no per-item retry concept |
| Example here | mail send, webhook delivery, reindex | nightly reconciliation, TTL/token cleanup, kicking off a payout cycle, purge abandoned guest carts |

They compose: a cron trigger can **enqueue** a batch of queue jobs (e.g. "at
02:00, enqueue one `payout.execute` job per seller due") — cron decides
*when*, the queue makes *each item* reliable. Never build a bespoke retry
loop inside a cron job's own code — that's reinventing the queue, worse.

### Standing Repeatable / Scheduled Jobs

- **`purge-abandoned-guest-carts` (Phase 12a, `plan/12`)**: runs daily at 03:00 UTC.
  Purges inactive guest carts (`account_id IS NULL AND anon_token_hash IS NOT NULL AND status = 'active' AND updated_at < NOW() - INTERVAL '30 days'`)
  and orphan guest saved items (`account_id IS NULL AND anon_token_hash IS NOT NULL AND updated_at < NOW() - INTERVAL '30 days'`). Cascades to alerts.
  *(Worker sweep implemented in `apps/workers/src/cart/cart-purge-sweeper.ts` via `sweepAbandonedGuestCarts()`, registered as a daily `upsertJobScheduler` at `0 3 * * *` in `apps/workers/src/main.ts`).*
- **`buyer-deletion` (plan/43 BM3b)**: daily at 00:45 UTC (`apps/workers/src/identity/buyer-deletion-sweeper.ts`). Anonymizes accounts whose 7-day self-serve deletion cool-off is over, one transaction each; waits (one email per request) while a parcel or dispute is open; sends the last "account deleted" email to the address read before clearing.
- **`seller-rating` (plan/43 BM4)**: daily at 01:15 UTC (`apps/workers/src/sellers/seller-rating-job.ts`). Recalculates every seller's rating (verified reviews of the last 12 months) in one statement, writing only sellers whose numbers changed; the API also recalculates a seller whenever one of its reviews changes.
- **`seller-health` (plan/53 SD0)**: daily at 04:20 UTC (`apps/workers/src/sellers/seller-health-job.ts`). Counts each seller's order defects, late shipments, cancels and tracking scans (SD-P1) into `seller.health_day`, one row per seller per day (a rerun the same day replaces it), and drops rows older than 400 days. Since SD1 the same run then moves the enforcement ladder (warning, offers hidden after 14 days, suspension suggested after 28, offers back after 7 good days), writes the seller notices to the seller outbox and works out the Buy Box again for changed variants.
- **`seller-traffic` (plan/53 SD3)**: daily at 04:40 UTC (`apps/workers/src/sellers/seller-traffic-job.ts`). Counts yesterday's product views, visits, searches and add-to-cart events per seller and product into `seller.traffic_day` (kept 400 days) and rebuilds `seller.traffic_term_30d` (terms of 3 or more visitors). The first run fills the last 179 days; missed nights are filled in; a rerun replaces the same days. Reads `cart.outbox`: any clean-up of that table must keep at least 2 days.
- **`seller-weekly-digest` (plan/53 SD4)**: Mondays at 09:00 America/New_York (`apps/workers/src/sellers/seller-weekly-digest.ts`). Queues one `seller.weekly_digest` email to the owner, and to Managers with the reports tick (SD5), of each approved shop with a paid parcel last week or open work (SD-T35). The event id holds the shop and the week, so a rerun or retry sends nothing twice.
- **`stripe-customer-cleanup` (plan/44 SP-T16, S2)**: every 15 min (`apps/workers/src/payments/stripe-customer-cleanup.ts`). Processes up to 50 rows (`attempts < 10`, ordered `last_attempt_at ASC NULLS FIRST, created_at ASC`) in `payment.stripe_customer_cleanup` (`done_at IS NULL`) queued by buyer anonymize (`clearBuyerData`), deletes each Customer at Stripe (`customers.del`, treating 404/`resource_missing` as done), sets `done_at`, and increments `attempts`/`last_attempt_at` on errors; no-op when Stripe is not configured.
- **`stripe-events` queue (plan/44 SP-T20/SP-T21, S3/S4)**: BullMQ queue `stripe-events` (`QueueName.STRIPE_EVENTS`, jobId = Stripe `event.id`) enqueued by `POST /payments/v1/stripe/webhook` (removing any failed job before re-enqueueing duplicate unprocessed events) and consumed by `apps/workers/src/payments/stripe-events-processor.ts` (`processStripeEventJob`, concurrency 1 to serialize simultaneous dispute events) for fee backfill, canceled holds, refund failure alerts, chargeback lifecycle, and `account.updated` Connect Express status sync (via raw SQL so `seller.updated_at` never moves).
- **`stripe-events-redrive` (plan/44 H2, S3-fix/S4)**: every 5 min (`apps/workers/src/payments/stripe-events-redrive.ts`). Queries `attempts < 10` directly in Postgres (`processed_at IS NULL` and `received_at <= now - 5 min`, up to 50 oldest-first rows so exhausted rows cannot starve younger stuck events), removes failed BullMQ jobs before re-adding with `jobId = eventRef`, and logs a single warn when rows exist at `attempts >= 10`.
- **`payout-run` (plan/45 PO-T12 – PO-T16, P2)**: weekly, Monday 03:00 UTC (`0 3 * * 1`, `tz: 'UTC'`, `attempts: 3`), registered only when `PAYMENT_PROVIDER=stripe`, plus once at worker start when this week's run is due and not `done` (`payoutRunCatchup` in `apps/workers/src/payouts/payout-run.ts`). Claims `payment.payout_run` per week (`failed`, `paused` or stale `running` > 1 h can be claimed again; `done` never). Retries open rows first (same idempotency key, after looking up the transfer by `transfer_group`), then pays each eligible seller in its own transaction under a per-seller advisory lock. Sends `seller.payout_sent` through `notification-dispatch` and `payment.payout_alert` admin bells. CLI `pnpm --filter @shopnetic/workers payout:run [--week=YYYY-MM-DD] [--retry-failed]`. Admin "Retry failed" (P3) adds a one-off job `{ week, retryOnly: true }` with job id `retry_{week}` (1 attempt); the worker then retries only that week's open rows. The run stores skip reasons in `payout_run.skipped_detail`.
- **`seller-statements` (plan/45 PO-T30 – PO-T31, P5)**: monthly, 1st of the month 04:00 UTC (`0 4 1 * *`, `tz: 'UTC'`, `attempts: 3`), `runSellerStatements` in `apps/workers/src/statements/seller-statements.ts`. For last month, every seller with ledger activity gets a PDF and CSV at `statements/{sellerId}/{YYYY-MM}` in storage and one `payment.seller_statement` row; a re-run replaces the files and keeps the row. CLI `pnpm --filter @shopnetic/workers seller:statements [--month=YYYY-MM]`.
- **`payout-reserve-release` (plan/45 PO-T4, P1)**: hourly at minute 15 (`15 * * * *`), `sweepReserveRelease` in `apps/workers/src/payouts/reserve-release-sweeper.ts`. Moves each `payment.reserve_hold` slice past `release_at` back to `seller_available` (`reserve_release` journal), one transaction per slice with a row lock; `released_at` set in the same transaction, so a second run does nothing.
- **`stripe-reconcile` (plan/44 SP-T31, S5/S5-fix2/S5-fix3)**: daily at 02:30 UTC (`30 2 * * *`, `tz: 'UTC'`, registered only when `PAYMENT_PROVIDER=stripe`) and once at worker start (`runStripeReconcileCatchup` in `apps/workers/src/payments/stripe-reconcile.ts`, manual CLI `pnpm --filter @shopnetic/workers stripe:reconcile --day=YYYY-MM-DD`, which refuses `day >= today (UTC)` before claiming a row). Tracks runs in `payment.reconciliation_run` (`ok | running | failed`, atomic claim per day, `running` > 1 h reclaimed), looks back over a 14-day window ending yesterday UTC (bounded by the first `ok` row; yesterday only when no `ok` row exists), catches up missing/failed days oldest-first up to 7 days per run, logs each failed day and throws after the loop so BullMQ retries (startup run catches and warns), compares Stripe balance transactions against succeeded Stripe captures/refunds/chargebacks with midnight-edge fallbacks, upserts `payment.reconciliation_issue` (`ON CONFLICT DO NOTHING`), posts missing `card_fee` journals once via `applyCaptureFeeBackfill`, and emits one admin `payment.reconciliation_alert` bell via shared `emitAdminBell` (`REALTIME_GATEWAY_CHANNEL`) when `issuesNew > 0`.
- **`document-issue` & `document-issue-sweep` (plan/46 INV-T7 – INV-T9, INV-T17, INV2a/INV2a-fix)**: `document-issue-sweep` runs every 1 min (`document-issue-sweep-every-1m`, `apps/workers/src/payments/document-issue-sweeper.ts`) to queue `document-issue` jobs (`concurrency: 1` so backlog numbering follows paid/refund order; `doc-invoice-<subOrderId>` / `doc-credit_note-<refundId>`, 5 attempts, exponential backoff 30 s, `removeOnFail: { age: 3600 }`, removes aged failed jobs >= 1 h old before re-adding) for paid parcels missing an invoice PDF and succeeded refunds missing a credit note PDF. Raises `document_not_issued` only when due >= 1 h AND the job has already run at least once (`attemptsMade >= 1`), and resolves it once the PDF is stored; `DocumentAmountMismatchError` raises the issue immediately and throws `UnrecoverableError`.
- **`report-rollup` (plan/30 RP-T3, RP-T4, RP1)**: runs every 15 minutes (`report-rollup-every-15m`, `concurrency: 1`, `apps/workers/src/reports/report-rollup.ts`). Recomputes today and yesterday (UTC), backfills missing days from the first paid moment up to 2 days ago oldest-first (max 31 days per run), and runs the ledger check (`checkAndFinalizeDay`) on non-final days >= 2 UTC days old — marking matching days `final = true` and raising/keeping one `report_ledger_mismatch` issue (`our_ref = YYYY-MM-DD`) on mismatch. Manual CLI: `pnpm --filter @shopnetic/workers report:rebuild --from=YYYY-MM-DD --to=YYYY-MM-DD [--dry-run]`.
- **`reco-hourly` (plan/52 RC-T17, RC1)**: `10 * * * *` UTC, `concurrency: 1` (`apps/workers/src/reco/reco-lists.ts`). Rewrites the best-seller lists in `reco.product_list`: `trending_7d`, `popular_now` and `best_category_30d` from `report.daily_product` (units minus refunded units), `top_state_30d` from paid parts by order address state. Each list in its own transaction. Bumps `reco:cache:v` in Redis after writing (the API's rail cache, plan/52 RC-T64).
- **`reco-nightly` (plan/52 RC-T18, RC-T24, RC1)**: `30 3 * * *` UTC, `concurrency: 1` (`apps/workers/src/reco/reco-pairs.ts`). Rewrites `bought_together`, `also_bought`, `also_viewed`, `term_product` and `similar_product`, each kind in its own transaction (a failed kind keeps its old rows), then bumps `reco:cache:v`. Manual CLI: `pnpm --filter @shopnetic/workers reco:run -- --job=hourly|nightly`. Both jobs (and the CLI) store a `reco.job_run` row with rows per kind and raise a `reco_job_empty` reconciliation issue when a kind writes 0 after 100+ a day before (plan/52 RC-T82, RC-T85, RC5).
- **`sale-window-sweeper` (Phase 9, `plan/11`)**: periodic sweep detecting expired and active sale windows, triggering buy-box recalculation and search index updates.
- **`search-reindex-nightly` (RV-146)**: daily at 03:30 UTC, queue `search-index`, action `reindex_all`. Writes all documents again in batches and removes those the database no longer has. New action `reindex_brand` after a brand is renamed or merged.
- **Exact start and end of sales (RV-56, 2026-12-29)**: `campaign-sweep` and `sale-window-sweeper` add one delayed job for the next start or end in the coming minute (`apps/workers/src/promotions/exact-sweep.ts`). The minute sweep stays as the safety net.
- **`document-issue-sweep` (RV-141, 2026-12-29)**: each minute it reads the last 7 days; at 03:00, 03:20 and 03:40 UTC everything, 200 a run.

## 7. When to reach for this — checklist

Queue it when the work is:

- An external call in or adjacent to a request path (SMTP, webhook, a
  third-party API, an HIBP-style lookup) that shouldn't block or be able to
  fail the request.
- Fan-out where a burst can exceed synchronous capacity (bulk import, mass
  notification, batch export).
- Safely retriable (idempotent) and not something the caller needs the
  result of before it can respond.

Don't queue: a read; a synchronous validation the caller is blocked on; a
single-table write already inside one transaction with no external side
effect attached (`CODING-RULES.md` Q1).

## 8. Known current violations — retrofit list

**All migrated (2026-09-15).** `MailService` no longer sends anything itself
— every `sendXxx` method renders its template, then enqueues via
`MailQueueService`. Kept as a record of what the first slice covered, and as
the template for the next domain that needs this (payouts, exports, …).

| Call site | File | Status |
|---|---|---|
| `sendVerification` (register) | `apps/api/src/identity/identity.service.ts` | queued |
| `sendAlreadyRegistered` | `apps/api/src/identity/identity.service.ts` | queued |
| `sendVerification` (resend) | `apps/api/src/identity/identity.service.ts` | queued |
| `sendStaffInvite` | `apps/api/src/identity/staff-invite.service.ts` | queued |
| `sendStaffPasswordReset` | `apps/api/src/identity/staff-auth.service.ts` | queued |

Verified live, not just by test: enqueued two real `forgot-password` mail
jobs against the running dev stack (`apps/api` on :4000, `apps/workers`'
already-running dev process, real Redis on :6380) and confirmed both landed
in `bull:mail:completed` with the correct rendered subject/link — the real
SMTP send succeeded end to end, not just "the job was created."

## Changelog

- 2026-12-29 — The nightly `buyer-deletion` job has a second step: erasing audit details 12 months after a buyer was erased (RV-31, `43`).
- 2026-12-29 — Mail server that hangs: a send waits at most 10 s for the hello (`mail-processor.ts`), then notices skip the email for 30 s (`mail/mail-pause.ts`) so bells are not held up; the email keeps its `SEND_RETRY` tries. Found in the 8-hour soak.
- 2026-12-29 — Section 6: exact start and end of sales, cheaper invoice sweep; mail queues use `SEND_RETRY` (`15` section 2).
- 2026-12-29 — Jobs that Redis lost are sent again (RV-151, section 4) and the nightly full search rebuild (RV-146, section 6).
- 2026-12-29 — `55` FR3, no new queue: `stripe-events` handles `radar.early_fraud_warning.created` (the live webhook endpoint must have this event switched on); `order-deadline-sweeper` ends with deleting card tries older than 90 days.
- 2026-12-28 — `55` FR1, no new queue: `order-deadline-sweeper` first runs `sweepOrderHolds` (reminder after 24 h, cancel after 48 h). Late marking, ship-by and card hold reminders, `digital-charge` and the seller health job skip orders that wait for the payment check.
- 2026-12-18 — `50` SH5a: new queue/worker `carrier-tracking`, daily tracking check (500 limit, 48h/20h) and 3-day no-scan reminder inside `carrier-label-daily`.
- 2026-12-17 — `50` SH4a steps 4 to 6: new jobs `carrier-label-sweep` (1 min) and `carrier-label-daily` (03:40 UTC). `order-deadline-sweeper`: cancels go through `beginPartCancel` (a part charged for a label is refunded whole); new step 5b refunds a charged part whose last waiting box is 7 days late, or cancels that box; boxes with an open label and parts with a bought label are skipped (SH-T46, SH-T48); new count `refundedParts`. The daily overdue mail lists own-staff boxes only. Not yet checked on review.

- 2026-12-17 — `50` SH3, no new jobs: the order deadline sweeper goes by the pack day of each box, reminds once per pack day, and cancels and refunds a box 7 days after it when another one has left.
- 2026-12-16 — `plan/49` CM3b, no new jobs: `campaign-sweep` sends buyer reminders (`sendCampaignReminders`, batches of 500 with `FOR UPDATE OF r SKIP LOCKED`, `starts_at <= now - 60s`); `domain-events` turns `campaign.reminder_due` into `buyer.campaign_started` (bell + push with `pushExpiresAt` TTL cap/drop in `notification-dispatch`). Review pending.
- 2026-12-15 — `plan/49` CM2b, no new jobs: `domain-events` handles `campaign.offer_price_changed` (buy box, then a `search-index` job, then live events; a failure is tried again); `campaign-sweep` also rings the admin budget bells. Review pending.
- 2026-12-15 — `plan/49` CM2a, no new jobs: `checkout-hold-sweeper` also deletes expired campaign claims; `campaign-sweep` opens and closes the price window (`live_from` / `live_to`); `order-deadline-sweeper` cancellations give campaign units and budget back. Review pending.
- 2026-12-15 — `plan/49` CM1: new queues `campaign-sweep` (every minute: `open` → `scheduled` → `live` → `ended`, undecided entries expire at the start, seller bells) and `campaign-applications-bell` (daily 09:00 UTC, one admin bell per campaign with waiting applications). Review pending.
- 2026-12-15 — Fix: the hourly media cleanup sweeps only `product/` and `offer/` files. Before, it also deleted KYC documents, message attachments, return / review photos and statements after one hour. Worker tests that need Postgres now run only on a database named `scratch` (`apps/workers/vitest.setup.ts`).
- 2026-12-15 — `plan/48` MS4: new queue `messaging-retention` (daily 03:30 UTC, `concurrency: 1`): deletes threads 6 months after they close, with their files. Return events also write system lines into order threads (`messaging/returns-hook.ts`, safe to replay through `message.source_event_id`).
- 2026-12-14 — `plan/47` RT5: `return-sweeper` auto-accept settles through `settleAcceptedReturn` (a `replace` return gets its $0 replacement parcel, out of stock → refund); new step 4 starts the send-back trip for `rejected` returns past `escalation_deadline_at` that are not under review (`return.sending_back`, counted as `sentBack`). `dispute-sla-sweeper` skips `return_rejected` cases; `escrow-release-sweeper` skips replacement parcels; `order-deadline-sweeper` gives replacement stock back under the return's session. Review pending.
- 2026-12-11 — `plan/47` RT2: added `return-sweeper` (`return-sweeper-every-15m`, every 15 min) for 24h seller inspection reminders and 2-day auto-accept with `returnCommittedStock`. Review pending.

- 2026-12-25 — `seller-traffic` daily job (plan/53 SD3).
- 2026-12-25 — `seller-weekly-digest` Monday job (plan/53 SD4).
- 2026-12-24 — `seller-health` job also runs the enforcement ladder (plan/53 SD1).
- 2026-12-24 — `seller-health` daily job (plan/53 SD0).
- 2026-12-23 — reco jobs store `reco.job_run` and raise `reco_job_empty` issues (`plan/52` RC5).
- 2026-12-23 — `reco-hourly` and `reco-nightly` repeatable jobs + `reco:run` CLI (`plan/52` RC1).
- 2026-12-09 — `report-rollup` repeatable job (every 15 min, `concurrency: 1`) + `report:rebuild` CLI (`plan/30` RP1).
- 2026-12-07 — `payout-run` job data `{ week, retryOnly }` for admin "Retry failed"; domain-events worker sends the four P3 seller payout notices from `seller.payout_changed` (`45` P3).
- 2026-12-07 — `payout-run` weekly job + start-up catch-up + `payout:run` CLI (`45` P2); `stripe-reconcile` also matches payout transfers, reversals and top-ups.
- 2026-12-07 — `payout-reserve-release` job added (`45` P1).
- 2026-12-02 — `stripe-events-redrive` repeatable job every 5 min (plan/44 S3-fix H2).
- 2026-12-02 — `stripe-events` queue + worker (plan/44 SP-T20/SP-T21, S3) and `stripe-customer-cleanup` retry cap/ordering (S2-L2).
- 2026-12-02 — `stripe-customer-cleanup` repeatable job every 15 min (plan/44 SP-T16, S2).
- 2026-12-02 — `seller-rating` daily job (plan/43 BM4).
- 2026-12-02 — `buyer-deletion` daily job (plan/43 BM3b).
- 2026-11-25 — Order emails (`42` OL-5): the domain-event worker enqueues them with a job id made from the outbox id (kept 7 days), so an event processed twice sends once; now also the order confirmation.
- 2026-11-25 — `payment-settle-sweep` built (OL-2b).
- 2026-11-24 — Planned jobs (`42`): `payment-settle-sweeper` (1 min), `order-deadline-sweeper` (1 h), `escrow-release` (1 h).
- 2026-11-19 — Phase 14a: Added BullMQ repeatable job `checkout-hold-sweeper` (every minute) in `apps/workers/src/checkout/checkout-hold-sweeper.ts` to release expired `held` stock reservations and expire stale `open` checkout sessions. Added `orders` schema to `OutboxRelay` poll schemas (now 6 schemas total) and added `order.placed` handler in `domain-event-processor.ts` enqueuing formatted order confirmation emails to `mailQueue` via Mailpit.
- 2026-11-18 — Finding F4 documentation: documented partial indexes recommendation on `inventory.offer(sale_starts_at)` and `(sale_ends_at)` `WHERE sale_* IS NOT NULL` and watermark lookback cap / failure alerting for `sale-window-sweep`.
- 2026-11-18 — Finding A8 documentation: documented `seller.profile_updated` outbox event routing through outbox relay to `search_index` queue (`reindex_seller` action) to synchronize search index documents (`sellerSlugs`, `buyBoxWinningSellerName`, `sellerOffers`) upon seller store name or slug changes.
- 2026-11-18 — Storefront Phase 9: Added periodic sale window freshness scheduler (`sale-window-sweep`) via BullMQ `upsertJobScheduler` (id `sale-window-sweeper`) in `apps/workers`. Uses persisted Redis watermark `search:sale-window:last-run` with configurable overlap (`SALE_WINDOW_OVERLAP_MS`) and lookback (`SALE_WINDOW_LOOKBACK_HOURS`) to sweep transitioning offers and dispatch deduplicated variant upsert jobs to `search_index` queue.
- 2026-11-17 — Storefront Phase 8: Added `reindex_seller` job action to `SearchIndexJob` in `@shopnetic/events`; configured `apps/workers/src/outbox/outbox-relay.ts` to poll `seller.outbox` for `seller.status_changed` and `seller.created` and dispatch `reindex_seller` jobs to `QueueName.SEARCH_INDEX`; implemented consumer handler in `apps/search-indexer/src/indexer/search-index-processor.ts`.
- 2026-09-15 — Created. Triggered by a direct question about mail delivery
  reliability under load; generalized past mail using `02-architecture.md`
  section 4's already-stated (but not yet concretized) async-commands row.
- 2026-09-15 — Self-review before commit caught that section 3's first draft
  said "run in-process in `apps/api`, extract to `apps/workers` later,"
  reasoning from `adr/0003-modular-monolith-first.md`'s extract-on-trigger
  rule as if a job-processor process were a bounded-context extraction. It
  isn't — `apps/workers` already exists in the repo as a scaffolded stub
  today, so there's no extraction step to defer. Rewrote section 3 to
  producer(`apps/api`)/consumer(`apps/workers`) from the start, and fixed
  the `search.reindex` job-catalog row, which pointed at `apps/workers` but
  actually belongs to `apps/search-indexer` per `11-search-and-catalog.md`
  section 4 — a separate, already-scaffolded dedicated consumer.
- 2026-09-15 — First slice shipped: `mail.send` on BullMQ, all 5 call sites
  in section 8 migrated. `@shopnetic/events` gained `QueueName`/`MailSendJob`
  (section 2). `apps/workers` went from stub to real: env validation,
  `mail-processor.ts` (nodemailer send), `main.ts` wires the `Worker`. Gap
  left open on purpose, not silently: no per-job idempotency key yet
  (section 5) — flagged as a follow-up, not treated as done.
  section 4 — a separate, already-scaffolded dedicated consumer.
- 2026-12-11 — `plan/47` RT3: `return-sweeper` auto-accept now starts the return card refund in the same transaction and calls the provider after the commit (needs the payment context in `main.ts`); a lost answer is finished by the existing settle sweeper (`refund:return:<id>:<try>` keys); the escrow release sweeper pays only what return refunds left in escrow. Review pending.
- 2026-12-14 — `plan/47` RT4: `return-sweeper` step 3 refunds COD returns left `accepted` with no refund (from RT3) to the buyer wallet (50 per run, oldest decided first); domain events `wallet.cashout_requested` / `_paid` / `_cancelled` (aggregate `wallet_cashout`) feed the admin bell and buyer notifications. Review pending.
- 2026-12-28 — `plan/54` SR-T28: queue `image-background` removes the background of a product's main photo, one at a time, in
  a separate program that ends after a quiet minute. Off without `BACKGROUND_MODEL_PATH`. Needs about 10 GB of free memory;
  5 tries (1, 2, 4 and 8 minutes apart), then the photo is marked `failed` and the original stays.
