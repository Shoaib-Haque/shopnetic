# How the tests were run (Shopnetic, 2026-12-23 to 2026-12-24)

What was set up, which tool did what, the commands, what was measured and what each test left
behind. The general version for other projects is `PLAYBOOK.md`. Results are in `FINDINGS.md`
(RV-n ids).

Shorthand:

- **review**: the review checkout `/var/www/html/idea/shopnetic-review` and its running stack.
- **copy**: a throwaway copy of review built for load tests (section 3).
- **p50 / p95 / p99**: the response time that 50 / 95 / 99 % of requests beat.
- **VU**: a k6 virtual user.
- **RSS**: process memory as the OS sees it.

## 1. Timeline and who ran what

| When (2026)           | Who    | What                                                                                                                                                                          | Detail file                                                 |
| --------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| 12-23                 | Gemini | Code sweep of every shipped domain (F-001…F-038), then a live browser/API/DB sweep (L-001…L-016).                                                                             | `details/gemini/01-code-review.md`, `02-live-review.md`     |
| 12-23                 | Claude | Independent code sweep in 6 areas (A–F), all test suites, live probes on review, verdict on every Gemini item.                                                                | `details/claude/01…03`, `code-A…F`                          |
| 12-24 morning         | Gemini | Extra checks: F-039/F-040, 3-D Secure, a real Stripe test dispute, the A-to-Z dispute, axe, phone speed, LAUNCH-READINESS rows, integration suite (on the dev DB, see RV-19). | `details/gemini/02-live-review.md` sections 4–6             |
| 12-24                 | Claude | `plan/LAUNCH-READINESS.md` checks, smoke pass, sale tests, ZAP, then load tests on the copy (k6).                                                                             | `details/claude/04-launch-readiness-and-load-2026-12-24.md` |
| 12-24 08:42–08:51 UTC | Claude | Backend soak, planned for 1 h. A power cut stopped it after 9 min.                                                                                                            | `evidence/launch/soak2/`                                    |

## 2. The review stack (what was tested)

| Part                    | Port | Mode / notes                                                                                                                  |
| ----------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------- |
| Storefront              | 3010 | `next dev` (turbo). The production build was run separately on 3020 for speed and load tests.                                 |
| Seller                  | 3011 | `next dev`                                                                                                                    |
| Admin                   | 3012 | `next dev`, base path `/en/x7f2k9t3m1qp`                                                                                      |
| API                     | 4010 | NestJS, development mode, `DEV_AUTH_RELAXED=true`, `DEV_RATE_LIMIT_DISABLED=true`, Stripe test mode, Stripe Tax, fake carrier |
| Realtime                | 4001 | Socket.IO, Redis adapter + gateway channel `shopnetic:realtime-events`                                                        |
| Workers, search indexer | —    | BullMQ on Redis                                                                                                               |
| Postgres                | 5434 | container `shopnetic-review-postgres-1`, `max_connections` 100                                                                |
| Redis                   | 6381 | container `shopnetic-review-redis-1`, **no persistence** (`--save "" --appendonly no`)                                        |
| Meilisearch             | 7701 | container `shopnetic-review-meilisearch-1`, index `products`                                                                  |
| Mailpit                 | 8026 | in-memory mailbox                                                                                                             |
| ClamAV                  | —    | virus scan for digital uploads                                                                                                |

Hardware: one PC with 28 cores. The load generator (k6) ran on the same PC as the app, so the two
competed for CPU.

Accounts: only seeded test accounts (`buyer@`, `seller@`, `admin@`, `service@`, `delivery@`,
`delivery2@`, `fx-seller-*@shopnetic.test`) plus throwaway buyers created for a test. The seed
password was read at run time from the seed file and never written into output (RV-137 is the one
exception, by Gemini).

## 3. The load copy (how to test at scale without touching review data)

Used for all k6 load tests on 2026-12-24.

1. **Copy database:**
   `psql "$U" -c "create database shopnetic_load_scratch"`, then `pg_dump -Fc "$U" -f review.dump` and
   `pg_restore --no-owner -d …/shopnetic_load_scratch review.dump`. All 129 migrations came across.
2. **Data generated with SQL in the copy:**

   - 100,000 products (slug `lr-gen-N`, SKU `LRGEN-N`), each with an Apex offer, stock 50 and a buy-box row;
   - 1,000 buyers `lr-load-0001…1000@shopnetic.test`, each with one address;
   - 2,000 offers for seller B for the import test;
   - a test item "LR test sale pan" with 100k stock.

   The generating SQL lived in the scratch folder and was lost in the reboot.

3. **Builds:** `pnpm --filter <app> build` in the main checkout (`dist/` is git-ignored) for the API,
   workers, search indexer and realtime. Each was started with
   `setsid nohup node --env-file=<copy env> dist/main.js`.
   The process group id was recorded so the copy could be stopped with `kill -- -<pgid>`, which
   never touches review's processes.
4. **Copy env** (a file per app, chmod 600, never printed), overriding:
   - `DATABASE_URL` → the copy, with `connection_limit=20` (API) / `8` (workers) and `pool_timeout=20`;
   - `REDIS_URL` → db 7 of the same Redis;
   - `PAYMENT_PROVIDER=fake`, `TAX_PROVIDER=fake`, `CARRIER_PROVIDER=` (empty), all `STRIPE_*` blank;
   - SMTP → a separate Mailpit container (`docker run -d --name lr-load-mailpit -p 127.0.0.1:8036:8025 -p 127.0.0.1:1036:1025 axllent/mailpit`);
   - `DEV_RATE_LIMIT_DISABLED=true`, `NODE_ENV=development` (fake payments are refused in production);
   - `PORT=4020` (API) and `4031` (realtime), and `MEILISEARCH_INDEX_PRODUCTS=lr_load_products` (its own index);
   - `STORAGE_LOCAL_DIR` → the API's uploads folder, so workers can read the uploaded CSV.
5. **What the copy still shared with review:**
   - the Postgres server: connection limit and CPU (RV-13 showed up here);
   - the Meilisearch server: CPU;
   - Redis pub/sub, because channels ignore the db number, so copy events also reached review's realtime gateway;
   - the PC's CPU.
6. **Cleanup:**
   - stop the process groups;
   - `docker rm -f lr-load-mailpit`;
   - `redis-cli -n 7 flushdb`;
   - `DELETE /indexes/lr_load_products` on Meilisearch;
   - `drop database shopnetic_load_scratch`;
   - delete the uploaded import CSV (after checking it was ours);
   - health-check review (API 4010 categories and search, the three apps, Postgres connection count).

## 4. Tests, one by one

Each test lists its goal, tool, shape, what was measured and the result.

### 4.1 Static checks and test suites (Claude 12-23, Gemini 12-23 and 12-24)

- **Commands:**
  - `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`;
  - each app alone: `pnpm --filter @shopnetic/<app> test`;
  - integration: `export DATABASE_URL=<scratch url>` first, then `pnpm --filter @shopnetic/api test:integration` and the workers tests. Claude used `shopnetic_scratch_sweep1223`, a new DB with "scratch" in its name, dropped afterwards.
- **Measured:** pass/fail per workspace and the failing files; flaky tests were rerun alone.
- **Result:** everything passes except the items in RV-41 and RV-131…RV-134. Logs are in `evidence/sweep/code/tests-*.log`; the summary is in `details/claude/02-tests-summary.md`.
- **Gemini's integration run:** 950 tests, 844 passed, 2 failed and 104 skipped, with 1 unhandled rejection. It ran on the **dev DB** (RV-19).
- **Schema drift:** `prisma migrate diff --from-url <review db> --to-schema-datamodel prisma/schema.prisma --script`, read-only (`evidence/sweep/code/f038-schema-diff.sql`).
  - Never point `--shadow-database-url` at a DB you need: Prisma resets it.

### 4.2 Code review

- Both reviewers read `plan/*.md`, `plan/VERIFY_RULES.md` and `plan/CODING-RULES.md`, then every shipped domain end to end: controller → service → DB → events → workers → UI.
- Claude split the work into 6 areas (A identity/cart/checkout/reco, B payments/tax/invoices, C orders/returns/shipping, D catalog/search/seller/digital, E community/messaging/notifications, F promos/campaigns/reports/migrations).
- For each area Claude wrote a coverage list, a verdict on every Gemini item (CONFIRMED / PARTLY / REFUTED, with file:line), and new findings with "Where / What is wrong / Failure scenario / Fix / Confidence / Live check".
- Checks used:
  - every `@Param` id has a UUID pipe;
  - another tenant's id gets 404, not 403;
  - check-then-write is atomic (`updateMany` + count, or `FOR UPDATE`);
  - multi-table writes and their audit rows are in one transaction;
  - every change that affects search or a cache writes an outbox row with the ids the consumer needs;
  - no full-list reload after a save;
  - no raw UUIDs or raw enums in the UI;
  - lists page past the first page;
  - error state is kept separate from empty state.

### 4.3 Live API probes (both)

- **Tools:** `curl` and small Node/Python helpers that sign in (token from `data.tokens.accessToken`) and call routes. Gemini used Node scripts (`tmp/gemini_review_2026_12_23/live_*.mjs`).
- **Strict mode:** for the auth tests, review's `apps/api/.env` was switched to `DEV_AUTH_RELAXED=false` / `DEV_RATE_LIMIT_DISABLED=false`. A backup was taken first, and afterwards the file was restored byte-identical (checked with `cmp`) and the API reloaded.
- **Cross-plane test (RV-1):** buyer login with a staff email → take the refresh cookie → staff refresh → `GET /identity/v1/staff` (`scripts/claude/review/strict-auth.mjs`, output in `evidence/sweep/live/strict-auth.out`).
- **Race tests:**
  - fire N identical requests at the same moment (`Promise.all`) and count the successes; recovery code: 15 parallel attempts (Gemini) and 25 + 9×12 (Claude);
  - return create with one Idempotency-Key, twice in parallel;
  - seller inspect, twice in parallel.
- **Rate-limit test (RV-3):** 11 failed logins → 429, then the same request with a made-up `X-Forwarded-For` header.
- **Isolation (LR-8):** 75 calls using another seller's or buyer's ids, with a stale `expectedUpdatedAt` on every mutation so nothing could change even if a call got through (`evidence/launch/security/isolation.txt`).

### 4.4 Browser checks

- **Claude:** Claude in Chrome (the extension, on the owner's approved device) for the journeys by hand, plus headless Chrome via puppeteer-core for the smoke pass.
  - Smoke pass: buyer, seller, admin and delivery signed in, 106 routes / 109 page loads, each checked for a crash, an error screen, any 5xx and console errors (`evidence/launch/smoke/`).
  - API smoke: all 163 GET routes without an id, called with the right account.
- **Gemini:** Node scripts driving headless Chrome over the DevTools protocol (`tmp/gemini_review_2026_12_23/sweep_*.mjs`, `e2e_*.mjs`).
  - 95 routes at 390 px and 1440 px, checked for sideways scroll (`scrollWidth <= innerWidth`), HTTP 5xx and console errors, with a screenshot of each.
- **F-010 proof (full reload after a save):** record the network requests after one click and look for a list `GET` after the `POST`/`PUT` (GL L-003, L-004).
- **Screenshots were not copied into git.** They stay in `tmp/gemini_review_2026_12_23/evidence/` (27 MB) and `tmp/claude_review_2026_12_23/` (47 MB). Each finding says in words what its screenshot showed.

### 4.5 Loading, error and network resiliency

- **Delay:** `DEV_RESPONSE_DELAY_MS=2500` or 3000 (or the `x-debug-delay` header). Checked for skeletons, buttons disabled while pending, and no stale rows.
- **Faults:**
  - `DEV_FAULT_STATUS=500` with `DEV_FAULT_ROUTES=<prefixes>` and `DEV_FAULT_BODY=envelope|malformed|empty`;
  - also `x-debug-fault: 503`.
  - Checked for a friendly localized message, no crash and no blank screen. Found RV-32 (an error shown as empty).
- **Offline:** DevTools offline in Gemini's headless Chrome. Claude's extension cannot reach DevTools offline.
- **Cleanup:** all flags were put back to 0 / empty, `.env` was diffed against the backup and the backup deleted.

### 4.6 Accessibility and speed

- **axe-core (WCAG 2.1 A/AA):**
  - Claude: 23 pages at 1366 px, plus sideways scroll at 375 and 768 px (`evidence/launch/journeys/a11y-raw.json`).
  - Gemini: storefront home, search and PDP, seller orders, admin orders and disputes.
- **Keyboard:** Tab order and focus rings (`evidence/launch/journeys/keyboard.txt`).
- **Contrast:** Gemini computed the ratio for every text element in light and dark mode (`tmp/gemini_review_2026_12_23/audit3_cls_contrast.mjs`). CLS during interactions was measured with a `PerformanceObserver` (excluding `hadRecentInput`).
- **Lighthouse 12** (mobile profile, simulated throttling) on the production storefront build: LCP, CLS, TBT and scores (`evidence/launch/perf/lighthouse/summary.txt`). Full JSON reports remain in tmp.
- **Gemini phone check:** 4× CPU slow-down + slow 4G at 390×844; LCP, CLS and INP from the page.

### 4.7 Security

- **ZAP (OWASP ZAP stable, Docker `zap-api-scan.py`, active scan):** 497 operations built from the code's route list, run once each as buyer, seller and admin, against a copy of review on 4020 with its own DB (`shopnetic_zap_scratch`), its own Redis db, a fake Stripe key and workers off. Checkout, payment, payout, refund, label, upload, logout and session routes were left out (`evidence/launch/security/zap/`).
- **Headers:** `curl -sI` on every app (`headers.txt`).
- **Uploads:** HTML/SVG/polyglot files, path tricks, file-name in the key, and EXIF kept (`uploads.txt`).
- **Probes:** login CSRF via a cross-site form post, JWT `alg: none` and a changed `sub`, a 100 KB+ JSON body, bad JSON, and unknown routes (`probes.txt`).
- **Dev flags in production:** boot `dist/main.js` with `NODE_ENV=production` and each `DEV_*` flag set; it must refuse to start (`dev-flags-prod-boot.txt`).
- **Seed in production:** read `packages/db/prisma/seed/profile.ts` (RV-5).

### 4.8 Money checks (read-only SQL)

17 checks on the review ledger (`evidence/launch/money/ledger-checks.txt`), including:

- every journal balances; none has fewer than 2 lines; no entry has both or neither side;
- currencies match, and the whole ledger nets to 0;
- an UPDATE on `ledger.journal` is refused by the append-only trigger;
- no capture over its hold, no refund over what was captured, nothing stuck over a day;
- no wallet below zero;
- every payout has its journal, and order totals equal the sum of their parcels;
- reconciliation runs every day.

Wallet-covered parcels without documents or a release: `evidence/sweep/live/pay01-wallet-full-parcels.txt`.

### 4.9 Reliability and recovery

- **Outages:**
  - `docker stop` / `docker pause` Meilisearch, ClamAV, Redis and Mailpit, one at a time;
  - watch the pages, the API and the queues; restart and time the recovery (`evidence/launch/reliability/outages.txt`).
  - After the Redis restart, schedules were re-registered by booting a worker copy for 30 s.
- **Two worker copies:** schedules stay at 36 (kept by name); one email triggered arrives once.
- **Backup drill:** `pg_dump -Fc` (0.3 s, 1.7 MB) → restore into a new DB (1.4 s) → compare the row counts of all 171 tables (`evidence/launch/money/restore-drill.txt`).
- **Real power cut** (12-24, about 08:51 UTC): after the reboot review's Redis had 0 keys and none of the apps were running (RV-11).

### 4.10 Sale-season tests on review (`evidence/launch/sale/`)

- **Setup:** a new test item with 5 units, 30 new test buyers each with an address, and every request fired at the same moment from Python threads.
- **Test 1, oversell:** 30 holds on 5 units.
- **Test 2, flash sale:** cap 4, per-buyer limit 1, and a budget for 2 units.
- **Test 3, coupon:** 3 uses allowed, 30 tries.
- **Test 4, sale start:** a watcher polled the price every second around `startsAt`.
- **Measured:** exact counts of successes and refusals, stock reserved, budget used, and time to release.
- **Cleanup:** holds released; the item and flash sale archived or cancelled; the coupon paused.

### 4.11 Load tests on the copy (k6 v2.4.0)

Scripts are in `scripts/claude/k6/`. Results are written with `--summary-export=<file>.json`, and a
`verify.sh` SQL check runs after every write test.

| Test              | Script / shape                                                                                                                                                                                                                               | Measured                                                                                                                                                               | Result → RV                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Purchase rush     | `purchase.js`: every VU runs cart add → session → address → hold → review → place (`pm_card_visa`, fake provider); 25, 50, 100 and 200 VUs at once                                                                                           | placed / failed per step, p95 per step, PG connections each second, then SQL: one hold per order = total, ledger balanced, stock dropped exactly, no session left open | 25 and 50 pass; 100 and 200 fail → RV-13, RV-14 |
| Heavy writes      | `writes.js`: stock ±1 at 20, 50 and 100/s for 60 s each                                                                                                                                                                                      | p95, drops, audit rows vs writes                                                                                                                                       | pass (p95 70–78 ms)                             |
| CSV import        | 2,000-row file via the seller API; workers `kill -9` at row 600                                                                                                                                                                              | rows/s, resume time, duplicates, final count                                                                                                                           | pass                                            |
| Browse ramp       | `browse-ramp.js`: ramping arrival rate on product, category and shop reads                                                                                                                                                                   | where p95 bends ("knee")                                                                                                                                               | RV-58                                           |
| Spike             | `spike.js`: 10× traffic in 10 s on product page + add to cart                                                                                                                                                                                | median/p95 per route, dropped iterations                                                                                                                               | RV-57                                           |
| Search ramp       | `search.js`: ramping searches on 100k products                                                                                                                                                                                               | p95, error %, Meilisearch CPU (`docker stats`)                                                                                                                         | RV-16                                           |
| Storefront ramp   | `sf-ramp.js` against the production storefront build (3020) for 3 min                                                                                                                                                                        | median, timeouts, storefront RSS                                                                                                                                       | RV-54, RV-12                                    |
| Reindex at 100k   | `pnpm --filter @shopnetic/search-indexer reindex` vs the admin Reindex job                                                                                                                                                                   | time, memory, Meilisearch answer                                                                                                                                       | RV-15                                           |
| WebSocket fan-out | `ws.js`: Socket.IO over raw `k6/ws` (EIO4: answer `2` with `3`, join `40/catalog,`, then `42/catalog,["product:subscribe","<id>"]`); 2,000 and 5,000 sockets; `pub.sh` publishes 5 `stock.updated` events to the Redis channel with `sentAt` | events received vs expected, latency = now − sentAt, realtime RSS                                                                                                      | delivery OK; doubled → RV-59                    |
| Storefront soak   | 20 users on a home/category/product/search mix for 1 h, a sampler every minute (RSS, PG connections, queues)                                                                                                                                 | RSS over time; then a heap profile per page via CDP (`--inspect`, `HeapProfiler` sampling, forced GC)                                                                  | crashed at 8 min → RV-12                        |
| Backend soak      | `soak.js`: browse 50/s, search 15/s, 1 purchase/s, 5 stock writes/s, 300 live sockets for 60 min; `soak-sampler.sh` each minute                                                                                                              | API/workers/realtime RSS, PG connections, Redis memory/keys, BullMQ wait/failed/delayed, unsent outbox, open sessions, active holds, orders                            | **power cut at 9 min**, see 4.12                |

Setup notes that saved time:

- Sign-in tokens last 900 s, so long runs re-login every 10 min.
- Re-pricing on every add makes add to cart the hottest DB path.
- Run `ulimit -n 65000` before 5,000 sockets.
- k6's `constant-arrival-rate` executor shows dropped iterations, which is the honest number under overload.

### 4.12 Backend soak, partial result (`evidence/launch/soak2/`)

A 40 s dry run first: 41 orders placed, 0 failures, 24,000 socket events, p95 68 ms. The first dry
run failed with 401 because the token path was wrong (`data.tokens.accessToken`); that was fixed
before the real run.

The real run lasted 9 min (08:42–08:51 UTC) before the power cut. First sample → last sample:

| Measure                        | First → last | Reading                                                                                                        |
| ------------------------------ | ------------ | -------------------------------------------------------------------------------------------------------------- |
| API RSS                        | 389 → 598 MB | Still warming up while taking 1 order/s. Too short to call a leak (it was flat at 596–598 for the last 3 min). |
| Workers RSS                    | 215 → 220 MB | flat                                                                                                           |
| Realtime RSS                   | 108 → 112 MB | flat with 300 sockets                                                                                          |
| Postgres connections           | 93 → 93      | flat (the copy held 25 of them)                                                                                |
| BullMQ waiting                 | 287 → 4,155  | **set-up artifact:** no search indexer ran in this copy, so search jobs had nothing to process them            |
| BullMQ failed                  | 0 → 0        |                                                                                                                |
| Unsent outbox rows             | 4 → 9        | flat (relay keeps up)                                                                                          |
| Open checkout sessions / holds | 0 / 0        | no leftovers                                                                                                   |
| Orders                         | 211 → 760    | about 1 per second, as planned                                                                                 |

To finish the soak: rebuild the copy as in section 3, **start a search indexer too**, regenerate
`soak-users.json` (300 buyers with address ids), `soak-slugs.txt` and `apex-offers.txt`, then run
`soak.js` with `DUR=60m` alongside `soak-sampler.sh`.

### 4.13 Backend soak, full run (soak3, 2026-12-24 09:35–10:36 UTC, `evidence/launch/soak3/`)

The same shape as section 4.12, on a fresh copy with a search indexer running. This copy was started with `env -i` after the mistake described in section 6.

| Measure                       | 6 min → 60 min                    | Reading                                                                                |
| ----------------------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| Purchases                     | 3,600 placed, 0 failed            | exactly 1 per second                                                                   |
| Requests                      | 273,843                           | p50 9 ms, p95 60 ms, p99 94 ms, max 220 ms; 0 dropped                                  |
| Live events (300 sockets)     | 2,080,460                         | all delivered                                                                          |
| 4xx                           | 195                               | all expected `STOCK_INSUFFICIENT` (−1 on an empty item)                                |
| API RSS                       | 596 → 623 MB (332 after the load) | flat after warm-up, no leak                                                            |
| Workers RSS                   | 216 → 337 MB                      | flat, apart from one step of +120 MB at 10:23 during the 2,825-reminder burst (RV-138) |
| Realtime RSS                  | 104 → 115 MB                      | flat                                                                                   |
| Postgres connections          | 62 → 62                           | flat                                                                                   |
| BullMQ waiting / failed       | 0 / 0 throughout                  | the indexer kept up                                                                    |
| Unsent outbox rows            | 0–8                               | the relay kept up                                                                      |
| Redis keys / memory           | 965 → 5,346 / 6 → 18 MB           | completed jobs kept on purpose (RV-139)                                                |
| Open checkouts / active holds | 0–1 / 0                           | no leftovers                                                                           |

### 4.14 Big-data speed test (2026-12-24 10:40–11:20 UTC, `evidence/launch/bigdata/`, scripts in `scripts/claude/bigdata/`)

**How the data was made.** On the load copy (`shopnetic_load_scratch`), with the copy workers stopped:

- 200,000 buyer accounts (`lr-big-NNNNNN@shopnetic.test`, no password) with the buyer grant;
- order trees cloned from the copy's own orders by SQL (`gen.py` reads the column list and writes `clone.sql`). Ids are mapped with `md5(old_id || ':' || k)::uuid`, all timestamps are shifted by one offset per order, and unique text keys get a suffix;
- history over the past 363 days is cloned only from finished trees (delivered ×8, returned ×3, cancelled ×1), so the statuses stay consistent; the last 2 days hold about 11,000 open orders cloned from pending trees;
- result: 2,014,717 orders, 2,185,801 parcels (sub-orders), 1,118,486 captures, 10 GB; 40 batches of about 18 s each.

**Mistake caught:** the first worker start found 1.1 million paid parcels without invoices and began rendering PDFs (337 written into the shared uploads folder before it was stopped). Those 337 files were deleted using their keys (none existed in the dev DB). Then placeholder `orders.document` rows were added for the cloned parcels and refunds. **Lesson:** cloned paid orders need their side records (documents, ledger) too, or the backfill jobs start real work.

**How it was timed.** `probe.sh` calls 25 API routes five times each with seeded test-account tokens on the copy, recording cold and warm median times. Background jobs were started by adding one job to each BullMQ queue, with `log_min_duration_statement = 200` set on the copy DB only; the Postgres log was then grouped by statement.

| Area                              | Result at 2.01M orders                                                  |
| --------------------------------- | ----------------------------------------------------------------------- |
| Admin orders list / status filter | 14 / 16 ms                                                              |
| Admin orders search               | number 109 ms; email 1.8–3.0 s; no match 3.7 s (RV-140)                 |
| Admin buyers list / search        | 12 ms / 421 ms (RV-143)                                                 |
| Admin order / buyer detail        | 44 / 19 ms                                                              |
| Seller order tabs (1.8M parcels)  | 45–52 ms; search 0.4–0.57 s                                             |
| Buyer order history               | 15 ms                                                                   |
| Delivery queue, ledger, returns   | 21 / 24 / 10 ms                                                         |
| Document sweeper (every minute)   | 0.8–0.9 s, nothing to do (RV-141)                                       |
| Seller health (nightly)           | about 3 s                                                               |
| Report rollup                     | 33 days in about 15 s (a year in 12 runs)                               |
| Reco hourly / nightly             | 13.9 s / 26.8 s (RV-144)                                                |
| Order deadline sweeper            | 36 s; 6,795 reminders and 5,485 marked late in one run (RV-138)         |
| Trigram index tried on the copy   | admin search 3.7 s → 0.12 s; email 1.8 s → 0.12 s; buyers 0.42 → 0.14 s |

Also found: parallel `VACUUM` failed on the 64 MB `/dev/shm` (RV-142); `vacuum (analyze, parallel 0)` worked.

### 4.15 Failure drills under load (2026-12-24 11:22–11:39 UTC, `evidence/launch/drills/`, scripts in `scripts/claude/drills/`)

**Setup.** The copy got its **own** Redis (`lr-load-redis`, 6390, no persistence like review), Meilisearch (`lr-load-meili`, 7711) and Mailpit (no message cap), so a Redis restart or a search pause could not touch review. The copy env files were repointed, and review's Redis db 7 and the `lr_load_products` index were cleared. A storefront copy ran on 3020 (`next start` from review's build with `API_BASE_URL=http://127.0.0.1:4020`); `ss -tnp` showed it connecting only to 4020. Isolation was proven again with one cart write: copy 37 → 38, review unchanged at 37.

**Run.** `drills-run.sh` ran the soak mix (section 4.13) for 16 minutes, the sampler (pointed at the copy Redis), and `browser-probe.sh`: every 15 s headless Chrome (`--dump-dom --virtual-time-budget=6000`) renders home, search, product and cart, and `vis.py` checks the **visible** text only for error wording. Matching on raw HTML gave false alarms, because the translation bundle in `<script>` tags contains "try again". The failures were injected two to three minutes apart:

| Time     | Failure                            | What users / data saw                                                                                          |
| -------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 11:24:43 | API `SIGKILL`, back after 30 s     | product and search pages showed "could not load … try again"; fine again at the next probe                     |
| 11:27:43 | workers `SIGKILL`, back after 60 s | nothing visible; the outbox drained after the restart, no lost or duplicate emails                             |
| 11:30:43 | Redis restart (all data lost)      | traffic fine; **every job scheduler gone**, no scheduled job ran again (RV-145)                                |
| 11:32:44 | Meilisearch paused 60 s            | search page did not answer in 25 s (RV-147); on resume 251 index jobs failed with too many open files (RV-146) |
| 11:35:44 | all 26 copy-DB connections cut     | 7 read requests returned 500, then fine (RV-148)                                                               |

**Checks afterwards** (`drill-check.sh`, `evidence/launch/drills/invariants.txt`): 451 orders, all with an `authorized` hold; checkout sessions placed=451, none without an order; reservations committed=451; 0 unsent rows in all 7 outboxes; Mailpit 902 emails (451 "Order Confirmation" + 451 "New order"), no subject+recipient pair twice.

**Harness caveat.** The API makes a new signing key at each start in dev (RV-149), so k6's tokens were rejected from 11:25 until it logged in again at 11:33. That accounts for most of k6's 479 failed purchases and 2,410 failed stock writes; they are not app failures. The next drill should log in again after an API restart, or the copy should use fixed keys.

### 4.16 Two APIs and two workers, rolling restart (2026-12-24 11:43–11:53 UTC, `evidence/launch/multi/`)

API A on 4020 and API B on 4021 shared one throwaway RS256 key pair (`openssl genpkey`, added as `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` to the copy env files only), plus two worker processes, one realtime and one indexer, all on the copy's own Redis. Two k6 runs of the soak mix (one per API, so twice the soak rate) ran for 10 minutes. `multi-run.sh` sent `SIGTERM` to API A at 3 min, API B at 5 min and workers A at 7 min, and started each again.

| Check                        | Result                                                                   |
| ---------------------------- | ------------------------------------------------------------------------ |
| Orders / holds               | 1,138 placed, all `authorized`; reservations committed=1,138, released=1 |
| Sessions                     | placed=1,138, abandoned=1, none placed without an order                  |
| Outbox                       | 0 unsent in all 7 schemas                                                |
| Emails                       | 0 subject+recipient pairs twice                                          |
| Scheduled jobs               | hold sweeper exactly 1 run per minute across both workers                |
| Latency                      | p95 57–59 ms, max 225–231 ms                                             |
| Failed requests              | 5% per run, all inside its API's restart window (RV-150)                 |
| API exit after `SIGTERM`     | 30 s or more under load; 36 ms idle                                      |
| Workers exit after `SIGTERM` | 1 s                                                                      |

Not tested: zero downtime behind a real load balancer (none on this PC). The note for hosting: health-check-based routing and a drain shorter than the platform's kill timeout.

### 4.17 Campaign reminder burst, 200,000 buyers (2026-12-25 02:02–02:12 UTC, `evidence/launch/mailburst2/`)

The PC was rebooted overnight, which wiped the scratch folder and the copy's Redis (no persistence). Before the rerun: the env files were rebuilt from review's `.env` files (copy DB `shopnetic_load_scratch`, Redis `127.0.0.1:6390/0`, Meilisearch 7711, Mailpit 1036, fake payments, no Stripe keys), a new throwaway password hash was set on the 300 `lr-soak3` test buyers in the copy only, and review was checked unchanged (162 orders, 0 test bells).

First, why no email: plan/49 CM-P6 and CM-T38 make `buyer.campaign_started` bell and push only, never email (`packages/contracts/src/notifications.ts`). Not a bug.

What the first run (2026-12-24) left: all 200,000 reminders had `notified_at` set and 200,002 `campaign.reminder_due` outbox rows were published, but only 149,274 bells existed. The rest were BullMQ jobs in the copy Redis, lost in the reboot (RV-151). The one account with two bells had them from two different review campaigns copied into the clone, not a duplicate.

Rerun: on the copy only, the `lr-test-flash` bells and outbox rows were deleted and the 200,000 reminders set back to not sent; then one workers process started and a sampler wrote one line every 10 s (bells, reminders left, unsent outbox, workers memory, Redis memory, Mailpit count).

| Check                | Result                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------- |
| Bells                | 200,000 for 200,000 accounts, 0 duplicates                                             |
| Failed jobs          | 0 in every queue                                                                       |
| Claim + outbox write | 200,000 in about 4.5 min (02:03–02:07:30)                                              |
| Bells written        | 02:05:05–02:12:13, about 470 a second                                                  |
| Workers memory       | 660 → 643 MB, flat                                                                     |
| Redis memory         | peak 180 MB, back to 6 MB                                                              |
| Email                | 0 reminder emails; 7,660 ship-by reminders from the deadline sweeper at start (RV-138) |

Not tested: Web Push at this volume (no browser subscriptions on the copy).

### 4.18 Combined traffic mix (2026-12-25 02:13–02:30 UTC, `evidence/launch/mix/`, scripts in `scripts/claude/mix/`)

Everything at once on the copy for 15 minutes: the backend soak mix (`soak.js`: browse 50/s, search 15/s, 1 purchase/s, 5 stock writes/s, 300 sockets), storefront pages through the copy's Next server on 3020 (`pages.js`: home, category, search, product, 20/s) and staff screens (`staff.js`: admin orders, order and buyer search on 2 million orders, 30-day reports, returns, ledger at 2/s; seller orders, reports at 1/s; seller health 6 a minute). Workers, search indexer and realtime ran the whole time. Isolation was proved first with one sign-in through the copy API (copy sessions 3 → 4, review unchanged).

| Part             | Requests |                                             Errors |    p95 |    Max |
| ---------------- | -------: | -------------------------------------------------: | -----: | -----: |
| Backend mix      |   68,489 |                39 (0.05%, expected stock refusals) |  36 ms | 220 ms |
| Storefront pages |   18,001 |                                                  0 |  79 ms | 285 ms |
| Staff screens    |    2,794 | 158, all the script's wrong seller tab names (422) | 450 ms | 961 ms |

Processes: API 546 → 579 MB under load and 297 MB after; workers about 450 MB flat; realtime about 105 MB; Postgres about 60 connections; Redis 6 → 10 MB, keys 900 → 2,154 (finished jobs kept, RV-139); 0 failed or waiting jobs; 0 open checkouts or holds at the end. Review's own dev servers were started by the owner during the run and shared the PC (load average about 8.7).

### 4.19 Firefox and WebKit (2026-12-25, `evidence/launch/browsers/`, script `scripts/claude/browsers/journey.cjs`)

Playwright 1.66.1 with Firefox 162.0.1 and WebKit 27.2, installed in the scratch folder only (not in the repo), against the copy storefront on 3020 (production build, copy API). One buyer journey per browser at 1366×900, with a screenshot per step, console errors, page errors and every 5xx collected. The test buyer's password came from an env variable.

| Step                                                     | Firefox                                                                         | WebKit        |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------- |
| Home, category, search, product                          | ok, 0.8–1.0 s                                                                   | ok, 0.8–1.2 s |
| Add to cart (guest), cart                                | ok                                                                              | ok            |
| Sign in, guest cart merged                               | ok                                                                              | ok (see note) |
| Order history, checkout with address, delivery date, tax | ok                                                                              | ok            |
| Offline cart change                                      | "You are offline. Cart changes are disabled until your connection is restored." | same          |
| Console / page errors / 5xx                              | 0 / 0 / 0                                                                       | 0 / 0 / 0     |

What went wrong in the harness first (fixed, not product bugs): the first sign-in clicked the header search button; the offline step first reloaded the page, which only shows the browser's own error page; buttons disabled while offline made Playwright wait.

Notes: WebKit does not keep `Secure` cookies on plain `http://localhost`, and the copy storefront runs as production (`Secure` cookies), so the WebKit run removed `Secure` from `Set-Cookie` inside the test browser only. Headless Firefox draws a dotted rounded box around header links that have `ring-1 ring-inset ring-transparent`; WebKit does not; check in desktop Firefox. Not tested: real Safari on macOS or iOS.

### 4.20 ZAP on the Next.js pages (2026-12-25 02:42–04:31 UTC, `evidence/launch/zap-pages/`), partial

Target: the copy storefront (production build, port 3020), signed out, spider limited to 3 minutes. Seller and admin were not scanned.

| Part | Result |
| --- | --- |
| First (passive) scan | complete: 55 rules passed, 13 warnings, 0 failures |
| Attack scan | **stopped at 25 %**, 306,461 requests, 0 alerts from attack rules |
| All saved alerts | 0 high, 23 medium, 47 low, 38 informational |

Attack rules that ran to the end: path traversal, remote file inclusion, external redirect, server side include, reflected and stored cross-site scripting, SQL injection (general, and time-based for MySQL, Hypersonic, Oracle and PostgreSQL), Shell Shock, Heartbleed and three source or code checks. DOM-based cross-site scripting was skipped because ZAP could not start its browser. Everything after that did not run, including command injection, template injection, server side request forgery, hidden files and CSRF checks; the list is in `progress.json`. The disk filled during the last rules, so treat the final time-based SQL rules as weak evidence.

What the alerts mean: missing frame, CSP and other headers (RV-43), `X-Powered-By` (RV-121), password in the address (RV-152, reproduced by hand in Chrome with scripts blocked). One medium alert is about a Mozilla video, not our site.

**Two small scans afterwards (04:46–04:49 UTC, `small1-*` and `small2-*`).** 17 requests chosen by hand, with a watcher that stops the scan after 1 hour or below 40 GB free disk. About 1 minute each; the free disk did not move. They finished 35 rules that the big scan had not reached (a few had nothing to test on these pages), among them command, template, expression and NoSQL injection, server side request forgery, XPath, XSLT, CRLF, hidden, backup, `.env` and `.htaccess` files, cloud metadata, CORS and HTTP methods. Log4Shell and Text4Shell were skipped (they need an outside callback service). One High alert, "Source Code Disclosure - File Inclusion" on `/api/search/suggest?q=`, is a **false alarm**: ZAP searched for the word "suggest" and compared the answer with a random word. By hand, `suggest`, `route.ts` and `../../package.json` all return an empty suggestion list.

**What went wrong:** the scan had no size limit and `-T` does not cap the attack part. Its session file reached 63 GB and filled the main disk (RV-155). A repeat should use one page per type, a time limit and a free-space stop.

### 4.21 ZAP signed in, and role check (2026-12-25)

- **Setup:** the seller and admin sites were started on the copy (ports 3021 and 3022, copy API 4020, own database). Seeded test accounts only: a buyer, a seller and the test admin.
- **Requests:** about 20 per role, read requests picked by hand (pages, lists with search, reports, CSV) plus one write each (address, saved reply, brand). Each API request was first checked signed in and signed out, so the scan did not just hit sign-in errors. The sign-in still worked after the scan.
- **Limits:** 11 minutes per scan, 3 GB memory each, stop below 40 GB free disk. The three ran side by side in 168 s.
- **High alerts, all false alarms:** "Path Traversal" (1, seller orders search) and "Source Code Disclosure" (4 seller, 9 admin). ZAP sent a word such as `orders` or `brands` as search text and compared the answers. By hand `route.ts`, `../../package.json` and `/etc/passwd` return only normal search results.
- **"Insecure HTTP Method DELETE":** the seller and admin proxies offer DELETE on every address because some screens need it; the API decides what is allowed.
- **Real, already known for the storefront, now also seen on seller and admin:** no Content-Security-Policy, no clickjacking header, no `X-Content-Type-Options`, and `X-Powered-By` is sent. Part of the launch work.
- **Not covered:** payment, checkout and payout routes, most write actions, DOM-based cross-site scripting.
- **Role check:** 12 admin and 6 seller read routes on the API with the wrong role's token and with none: 401, 403 or 404 every time.
- Only a summary is kept in `evidence/launch/zap-signed-in/`; the raw scan files hold session cookies and stay in the ignored `tmp/` folder.

## 5. What could not be run on this PC

- ZAP on payment, checkout and payout routes and on most write actions (section 4.21).
- Production sizing: several API processes, Postgres on its own server, a CDN, a load balancer, autoscaling. The load generator was on the same PC.
- Real Stripe at volume (the copy used the fake provider); real carrier; real SMTP at volume.
- More than about 1–2k VUs of HTTP traffic, or a long storefront soak (blocked by RV-12).
- Real phones, Safari and Firefox, and a screen-reader pass.
- An active scan of the payment, checkout and payout routes.
- LR-1…6, 10, 11, 17, 19, 25…29: these need hosting, live keys, a database role or legal work.

## 6. Side effects left on review and dev

**By Claude:**

- Test orders SN-261223-RF68TQ (cancelled), SN-261223-KKZH6M and SN-261224-3NJNHG (both delivered, returned and refunded in Stripe test mode).
- 30 `lr-test-sale-*` buyers, an archived sale item, a cancelled flash sale, a paused coupon `LRTESTRACE`.
- A throwaway buyer, and extra sessions.
- One false `staff_session_revoked` audit row.
- delivery2@ TOTP was enrolled and then reset.
- The Mailpit mailbox was emptied by a restart.
- During the load runs the shared Postgres hit its limit for about 1 min, and the shared Meilisearch was at full CPU for about 4 min.
- All copies, DBs, indexes, Redis db 7 and the extra Mailpit were removed.

**By Gemini** (see GL "Review DB Mutation Inventory"):

- Orders SN-261223-Z5GGVX, SN-261224-4FK9WJ, SN-261224-91DDNS (with a real test dispute) and SN-261224-P4NWAV.
- Return RT-261224-VJXJ6S, a wallet cash-out, dispute DISP-2026-4D04B3, a test brand, and one shipping zone edit.
- An anonymized throwaway buyer; a password reset on service@.
- **On the dev DB:** 36 migrations applied and 202 test accounts created (RV-19).

**Copy wired to review's DB (Claude, 12-24 09:21–09:26 UTC):** the first soak3 copy was started from a shell that had already loaded review's `DATABASE_URL`, and `node --env-file` does not override a variable that is already set. So the copy API, workers and indexer used review's DB, while Redis db 7, Mailpit and the search index were still the copy's own. In review this created 300 `lr-soak3-*` buyers, 40 orders with fake-provider holds and 282 stock changes on 13 Apex offers, and restored the archived test item with 100k stock. The copy relay also took 40 cart outbox rows and review's events for that window. Cleanup, approved by the owner:

- the 40 orders deleted in one SQL transaction, together with their parcels, lines, holds, reservations, sessions, outbox rows and events (guard: every new order was ours; a dry run first);
- the 13 Apex stock rows restored to their earlier on-hand, safety stock and backorder values through review's API (all 13 verified);
- the test item set back to 5 units and archived through the API.

The 300 accounts and their audit rows stay, because deleting the accounts would mean deleting audit rows. Fix used from then on: start copies with `env -i PATH=… HOME=… node --env-file=…`, then prove one write lands in the copy before any load.

**Power cut 12-24:** review's Redis is empty (sessions, queued jobs and schedules are gone) and the review apps need starting again.
