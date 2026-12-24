# Pre-launch testing playbook for a multi-app web platform

A general guide drawn from a full review and test round on a marketplace monorepo. It is meant for
any project of the same shape:

- a pnpm/turbo monorepo;
- Next.js App Router front ends with BFF route handlers;
- a NestJS (or other Node) API with Prisma on Postgres;
- Redis (cache, sessions, BullMQ queues);
- a search engine (Meilisearch or Elastic);
- Socket.IO realtime;
- Stripe-like payments;
- background workers and an outbox pattern.

No project names are needed to use it.

Shorthand:
- **p95**: the response time 95 % of requests beat.
- **VU**: a virtual user in the load tool.
- **RSS**: process memory.
- **OCC**: optimistic concurrency (a version or `updatedAt` check).
- **IDOR**: reading someone else's record by changing an id.

## 1. Ground rules that keep testing safe

1. **Never test on data you cannot lose.** Integration tests and load tests get their own database whose name says so (`*_scratch`). Add a guard in the test setup that refuses to run unless the DB name matches. *What went wrong without it:* one reviewer ran the integration suite on the developer DB, which applied migrations and left 202 test accounts behind.
2. **Build a load copy**, never load the shared review stack:
   - `pg_dump -Fc` + `pg_restore` into a scratch DB, its own Redis db number, its own search index name and its own mail catcher;
   - fake payment, tax and carrier providers; a different port;
   - record each process group id, and stop by group id only.
3. **Start copy processes with a clean environment:** `env -i PATH="$PATH" HOME="$HOME" node --env-file=copy.env dist/main.js`. `node --env-file` (and many dotenv loaders) never override a variable already set in the shell, so a shell that has loaded the real DB URL silently points the "copy" at the real database. **Prove isolation before any load:** do one write through the copy, then count it in the copy DB and check the real DB did not move.
4. **Watch what fires on a timer under load:** per-item reminders and sweepers can turn N open records into N emails in one run. Count notifications per recipient after a soak.
5. **Know what the copy still shares:** the Postgres server (the connection limit is server-wide), the search server's CPU, Redis **pub/sub channels (they ignore the db number)**, and the machine's CPU. Watch the shared stack while you test, and say so in the report.
6. **Flip debug flags with a backup and a byte compare:** `cp .env .env.bak` → change → test → `cp .env.bak .env` → `cmp` → reload.
7. **Never write secrets into scripts or reports.** Read passwords and keys from env at run time. Before committing any evidence, scan it for the seed password, `sk_`, `whsec_`, `eyJ…` (JWTs), DB URLs with passwords, `otpauth://`, cookies and real emails.
8. **Use only seeded test accounts**, never the owner's real admin.
9. **Keep evidence as text:** numbers, the commands, SQL results, and a sentence on what each screenshot showed. Screenshots are large and get lost; text survives in git.
10. **Plan for the machine dying.** Write results to the project folder as you go, not only to `/tmp` (a reboot wipes it). A power cut in the middle of a soak lost the generator data but not the results, because the results were in the workspace.

## 2. Static and code review

**Run:** typecheck, lint, format check, unit tests per workspace (the full parallel run is often flaky under load, so rerun failures alone), integration tests on the scratch DB, and a schema-vs-DB diff (read-only).

**Read the code domain by domain, end to end** (route → guard → service → DB → event → worker → UI), with this checklist. Each item found real bugs this time.

| Check | What to look for |
| --- | --- |
| Plane / audience isolation | Can a token or session from one user type (staff) be used on another type's login or refresh path? Check **login, session read and refresh**, not only the guard. |
| Single-use secrets | Recovery codes, invite tokens, reset tokens, one-time codes: is the "use" an atomic `UPDATE … WHERE used_at IS NULL` with a row-count check? Is a TOTP time-step remembered so it cannot be replayed? |
| Client IP | Rate limits that read the leftmost `X-Forwarded-For` can be bypassed. BFFs that forward the browser's XFF make `req.ip` useless too. |
| Id parsing | Every path id goes through a UUID pipe. Otherwise an ORM error becomes a 500 (and a noisy scanner result). |
| Tenant hiding | Another tenant's id should get **404**, not 403. |
| Check-then-write | OCC must be part of the write (`updateMany where updatedAt = x` + count, or `SELECT … FOR UPDATE`), never a compare in memory. |
| Transactions | Multi-table writes **and their audit rows** go in one transaction; no audit row before a step that can fail. |
| Connections inside transactions | Inside an interactive transaction, every query must use `tx`. A call that uses the global client takes a **second pool connection**, which deadlocks the pool under a rush. |
| Outbox completeness | Every change that a search index, cache or other service depends on writes an outbox row **with the ids the consumer needs** (owner type/id, product id). Bulk paths (CSV import, merges) are the usual gap. |
| Event ordering | Parallel consumers with no per-key ordering can apply an older snapshot over a newer one. |
| Money paths | Find every "is this paid?" test and check every way of paying: card, COD, wallet-only, mixed. Wallet-only and COD + wallet were both missed. |
| Bulk paths reuse rules | CSV import must apply the same validation and gates as the single-item API. |
| Lists | Paging past page 1; error state separate from empty state; no full-list reload after a save; no raw UUIDs or enums shown. |
| Caches on "clear" | Privacy actions ("clear my history", erasure) must also clear the derived caches and the audit copies of personal data. |
| Seeds | A demo seed with known passwords must refuse to run in production. |
| Jobs | Are recurring schedules stored only in Redis and registered only at boot? Then a Redis restart wipes them. |

## 3. Live functional checks

- **Smoke:** sign in as every role in headless Chrome and open every route. Fail on a crash, an error screen, any 5xx or a console error. Also call every GET API route without an id with the right role.
- **Journeys by hand:** buy (with a 3-D Secure test card), seller confirm/pack, courier pickup (capture), delivery code, return, refund, credit note, dispute (buyer → seller → admin), wallet cash-out, messaging (try to bypass the contact-details filter with spaced letters, the letter O for zero and full-width digits), password reset, KYC upload and review.
- **Isolation:** for every resource type, call it with the other tenant's id, and send a stale OCC value on mutations so nothing can change even if a call passes.
- **Races:** fire N identical requests at the same moment (`Promise.all`, threads) and count the successes, for single-use codes, idempotent creates, inspect/approve actions and coupon caps.
- **Resiliency:**
  - inject a delay (skeletons, buttons disabled while pending);
  - inject 500s with a proper envelope, a malformed body and an empty body;
  - go offline.
  - Every screen should show a friendly message, never a crash, a blank page or "nothing here".
- **Network proof of "no full reload":** record the requests after one save click and look for a list GET after the POST/PUT.
- **Accessibility:**
  - axe-core on every app;
  - keyboard order and focus rings;
  - contrast of badges in light **and** dark mode (status badges are the usual failure);
  - tap targets of 44 px or more at 390 px;
  - `<title>` on every page (often missing in admin apps).
- **Speed:** Lighthouse (mobile) on the **production build**, plus a throttled phone run (4× CPU, slow 4G) for LCP, CLS and INP.
- **Security:**
  - OWASP ZAP `zap-api-scan.py` active scan per role on a copy (leave payment routes out);
  - headers (`curl -sI`: CSP, frame, content type, referrer, HSTS, no `X-Powered-By`);
  - login CSRF (cross-site form post to the BFF login);
  - JWT `alg: none`;
  - oversized body → 413, not 500;
  - upload type and name tricks;
  - dev flags refuse to boot in production.
- **Money SQL** (read-only): every journal balances, the ledger nets to 0, the append-only trigger holds, no capture over its hold, no refund over the capture, no negative wallet, order total = sum of its parts, reconciliation ran.
- **Recovery:**
  - stop each dependency one at a time (search, virus scan, Redis, mail) and time the recovery;
  - restore a backup into a new DB and compare the row counts of every table;
  - after a Redis restart, count the job schedules.

## 4. Load tests: what to run and in what order

**Tools:** **k6** (scripts in JS; `constant-arrival-rate` shows dropped iterations honestly; `k6/ws` for raw websockets), **autocannon** for quick single-URL numbers, `docker stats` / `ps -o rss` / `pg_stat_activity` / `redis-cli` for the server side, and Chrome DevTools Protocol (`--inspect`) for heap profiles.

| # | Test | Shape | Watch | Typical finding |
| --- | --- | --- | --- | --- |
| 1 | Smoke under light load | 5–10 VUs, every main route | errors | broken routes |
| 2 | Ramp per area | rising arrival rate on reads (product, category, shop), then search, then storefront pages | where p95 bends ("knee"), CPU of each process | per-process ceiling (about 1k req/s for Node), search engine CPU |
| 3 | Write load | steady stock or price updates at 20 / 50 / 100 per second | p95, audit rows = writes, lost updates | usually fine |
| 4 | Hot item | 40 parallel +1 then 40 parallel −1 on one row | final value exact, no deadlock | lock waits only |
| 5 | Purchase rush | N buyers at once run the whole purchase (cart → session → hold → place) with a fake payment provider; N = 25, 50, 100, 200 | placed vs failed per step, PG connections per second, then SQL integrity | **the pool deadlock cliff** (a second connection inside a transaction) and "too many clients" |
| 6 | Sale spike | 10× traffic in 10 s on the product page + add to cart | add-to-cart latency, dropped | re-pricing the whole cart on every add |
| 7 | Sale correctness | 30+ buyers at the same moment on the last units, a capped coupon and a flash-sale budget | exact counts | usually exact if `FOR UPDATE` is used |
| 8 | Bulk import | the largest allowed file; kill the worker mid-way | resume, duplicates | missing outbox rows |
| 9 | Reindex at scale | 100k items | time, memory, request size | a single huge request is refused |
| 10 | Websocket fan-out | 2k–5k sockets on one room; publish events with a `sentAt` | delivered = sockets × events, latency | **duplicates with 2+ realtime nodes** (adapter + shared channel) |
| 11 | Soak | 1 h of a moderate mix (browse, search, about 1 purchase/s, writes, sockets) + a sampler each minute | RSS of every process, DB connections, Redis memory/keys, queue wait/failed, unsent outbox, open sessions, holds | memory leaks (here: the SSR front end) |

**How to read the results:**
- Report numbers per process on the test machine, not as production numbers.
- Note when the load generator shares the CPU with the app.
- If a queue grows, first check that its consumer is actually running in the copy.
- A front-end leak shows only with a **mix** of page types. One page alone may look flat. Use a forced GC + heap profile per page to find the holder.

**Socket.IO by hand in k6:** connect to `ws://host/socket.io/?EIO=4&transport=websocket`; on `0…` send `40/<ns>,`; on `40/<ns>,…` send `42/<ns>,["<event>","<arg>"]`; answer every `2` with `3`; incoming events start with `42/<ns>,`. Raise `ulimit -n` before thousands of sockets.

**Data for a scale test:** generate products with SQL in the copy (slug and SKU patterns you can delete later), give every generated buyer an address, and keep the generator SQL **in the project folder**.

## 5. The report

- One combined list with a final severity for each row, the reviewers' ids, the proof type (code / live / load / run), where the evidence is, a short fix, and a note when reviewers disagreed.
- "Passed" and "Not run (why)" sections, so no one assumes untested means fine.
- A side-effects list: every record, account, file, index, container and flag the tests created or changed, and how each was cleaned up.
- Keep a second reviewer: each one found real bugs the other missed. The disagreements were mostly about severity, or about which exact case is broken.
