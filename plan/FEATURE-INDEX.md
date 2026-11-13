# Feature Index — flat, one row per capability

Status: GENERATED SNAPSHOT (not hand-maintained)

## What this is

`plan/README.md` indexes by **file** — one row per `plan/*.md` doc with a
one-line summary of what it covers. That's the right granularity for "which
doc do I open to design X," but it can't answer "do we have gift cards?" or
"is dropshipping decided?" without opening and reading a doc.

This file indexes by **feature** — one row per concrete, nameable
capability, with a status and a pointer to the doc that specs it. It exists
because a solo founder cannot hold ~39 design docs (plus the live codebase)
in their head, and "is this already planned/built/decided somewhere?" needs
a single `Ctrl+F`, not a re-read.

## Status definitions

| Status | Meaning |
|---|---|
| **Shipped** | Built — confirmed against actual code (`apps/`, `packages/`), not just a doc's "Built" claim, since docs can lag reality. |
| **Building** | Has uncommitted/in-progress code in the working tree right now. |
| **Planned, unscheduled** | Fully specced in a plan doc, no code yet, not explicitly deferred. |
| **Deferred** | Explicitly out-of-scope-for-v1 with a stated reason (usually `plan/00` section 5). |
| **Open decision** | Not a feature yet — an unresolved question that needs a person to decide, not code to write (`plan/22` section A, Q1–Q41). |
| **Flagged gap** | The owning doc itself admits the spec exists but the implementation is missing or partial. |

## How to keep this honest

This is a **derived snapshot**, not a source of truth — the plan docs and the
actual code remain authoritative. Don't hand-edit rows into "done" when you
ship something; instead, ask for a re-sweep (same prompt that built this:
walk every `plan/*.md`, cross-check `git status` + the relevant code, rebuild
the table). Treat a stale row here as a reason to re-sweep, not as fact.

---

## 00 — Vision, scope & deferred-for-v1

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Multi-currency / multi-locale storefront | Deferred | `00` §5 | Schema allows it; storefront launches single-locale/currency. |
| Platform-run logistics (FBA-style) | Deferred | `00` §5 | Sellers self-fulfil at launch. See also Q37 (hold on `38`'s hub/pickup-point variants). |
| Advanced ML recommendations / personalization | Deferred | `00` §5 | v1 is heuristic ("popular in category", "bought together"). |
| Subscriptions / recurring orders | Deferred (but fully specced) | `00` §5 / `36` §1 | Tension flagged in `22` §C: `36` specs Smart Re-Order Subscriptions in detail while `00` defers "subscriptions" — not yet reconciled. |
| Digital goods / downloads | Deferred | `00` §5 | Different fulfilment + tax rules. |
| Seller ad platform (sponsored listings) | Deferred | `00` §5 | Revenue feature, not core. |
| Native mobile apps | Deferred | `00` §5 | Responsive PWA-quality web first. |
| Marketplace lending / seller financing | Deferred | `00` §5 | Regulatory. |
| Platform-level paid membership (Prime/Walmart+-style) | Deferred | `00` §5 | Distinct from `36`'s per-product subscriptions. |
| Purchasable gift cards (buy-as-a-present) | Deferred | `00` §5 | Distinct from refund-triggered store credit. |
| B2B / wholesale buying tier | Deferred | `00` §5 | Everything planned today is B2C. |

## 01–02 — Stack & architecture decisions (shipped as decisions)

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Modular monolith (not microservices-first) | Shipped | `02` / ADR-0003 | `apps/api` is one NestJS app, per-context Postgres schemas. |
| Monorepo (pnpm + Turborepo) | Shipped | `01` / ADR-0001 | |
| REST + BFF (not GraphQL) | Shipped | `01` / ADR-0002 | |
| Search engine: Meilisearch for MVP, OpenSearch later | Planned, unscheduled | `01` / `11` §2 | `apps/search-indexer` exists only as a stub — not wired yet. |
| ClickHouse/BigQuery analytics warehouse | Deferred | `01` / `21` Phase 4 | |
| Service mesh (Linkerd) | Deferred | `17` §9 | Explicitly deferred until mTLS/traffic-splitting needs justify it. |

## 03 — Users & RBAC

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buyer registration/login/email-verify, refresh rotation | Shipped | `03` | |
| Staff invite-only onboarding + mandatory TOTP MFA + recovery codes | Shipped | `03` | |
| Dual-plane (marketplace vs staff) token separation | Shipped | `03` | |
| Permission-driven RBAC (`can()`/`assertCan()`, no hard-coded roles) | Shipped | `03` | |
| Custom staff roles UI (Super Admin composes a role at runtime) | Planned, unscheduled | `03` §3 / `21` Phase 3 | |
| Step-up MFA on sensitive mid-session actions | Flagged gap | `03` §6.1 / `16` §11.1 | No `@RequireStepUpMfa()` yet. |
| Buyer social OAuth (Google/Apple) | Flagged gap | `16` §11.3 | Email/password only today. |
| Buyer optional MFA | Flagged gap | `16` §11.3 | |

## 04 — Buyer & guest features

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buyer auth (register/verify/login/refresh/logout) | Shipped | `04` | |
| Home / category browse / search / PDP (storefront pages) | Planned, unscheduled | `04` | Storefront app is still a stub; seller/catalog backend is ahead of it. |
| Cart, checkout, order tracking | Planned, unscheduled | `04` / `12` | Phase 2 scope — Order/Payment models don't exist yet. |
| Wishlist / save-for-later + back-in-stock & price-drop alerts | Planned, unscheduled | `04` / `29` | |
| Follow sellers | Planned, unscheduled | `04` | |
| Buyer↔seller messaging, escalation to staff | Planned, unscheduled | `04` / `02` | |
| Automated Price Drop Protection (store-credit wallet) | Flagged gap | `04` §8.1 / `38` §3.6 | **Open decision Q40**: no anti-gaming design yet — not buildable as specced. |
| Crowdsourced group carts & split-pay gifting links | Flagged gap | `04` §8.1 / `36` / `38` §3.1 | **Tension with Q4** (guest checkout stance) — see Open decisions below. |
| Community drop-points & bulk group buys | Flagged gap | `04` §8.1 / `38` §3.3 | **Hold — Q37** (platform-operated physical logistics). |
| Instant AI-verified trade-in credit at checkout | Flagged gap | `04` §8.1 / `38` §3.4 | **Hold — Q39** on the instant-swap mechanic specifically. |

## 05 — Seller features

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Seller onboarding wizard (legal entity, shop profile, slug check, review/submit) | Shipped | `05` §1 | |
| Seller status state machine + reviewer feedback loop (`lastReviewNote`) | Shipped | `05` §1 | |
| Shop management (profile, branding, vacation mode) | Shipped | `05` §2 | |
| Catalog search & attach-to-existing-product offer flow | Shipped | `05` §3 | |
| Propose new product (seller → moderation queue) | Shipped | `05` §3 | |
| Offer CRUD (price, sale schedule, condition, handling time, min/max qty) | Shipped | `05` §3 | |
| Multi-warehouse stock, safety stock, backorder, stock→status auto-sync | Shipped | `05` §3 | |
| Private Buy-Box standing inspector (own standing only, zero competitor leakage) | Shipped | `05` §3 | |
| Bulk CSV offers/products import & export (dry-run, async job, per-row report) | Shipped | `05` §1 / Phase2a | Live-verified end-to-end (seller + admin UI) 2026-11-13 after a route-mismatch fix; Buy-Box recalculates correctly on import. |
| Catalog Health & Buy-Box Standing analytics dashboard | Shipped | `05` §1 / Phase2b | Live-verified 2026-11-13; offer-status-mix counts (incl. `under_review`/`suppressed`) and win-rate math confirmed to reconcile against DB. |
| KYC document upload pipeline (gov ID, business reg, tax ID; signed URLs; review loop) | Shipped | `05` §1 / Phase2c | Live-verified full round trip (upload→pending→reject w/ reason→reupload) 2026-11-13; preview renders both PDF and image documents correctly. |
| Seller Health/Performance metrics engine (ODR, LSR, CR) | Flagged gap | `05` §11.1 | Blocked on Order/Payment models existing. |
| Multi-dimensional sales reporting suite for sellers | Flagged gap | `05` §11.2 | Only a placeholder dashboard today. |
| Automated payout & rolling reserves | Flagged gap | `05` §11.4 | No financial ledger exists yet in `apps/seller`. |
| Seller staff sub-accounts (scoped RBAC: packer/clerk/accountant) | Flagged gap | `05` §11.5 | One Account : one Seller today. |
| Tiered commission & platform fee engine | Flagged gap | `05` §11.6 | No dynamic commission calc yet. |
| Factory-to-doorline provenance & certifications module | Flagged gap | `05` §11.7 / `38` §3.7 | |
| Consolidation-hub cross-docking manifests for sellers | Flagged gap | `05` §11.8 / `38` §3.5 | **Hold — Q37**. |
| Shop policies (shipping/returns/cancellation/warranty) | Planned, unscheduled | `05` §2 | |
| Team members / sub-users (seller-scoped staff) | Planned, unscheduled | `05` §2 (Phase 3) | Same gap as "staff sub-accounts" above, listed twice in the doc. |
| Seller order fulfilment (accept/pack/ship/partial-ship/cancel/RMA) | Planned, unscheduled | `05` §4 | Needs Order model. |
| Seller-scoped promotions/coupons within platform rules | Planned, unscheduled | `05` §5 | |
| Seller finance (balance, ledger view, fees, payout schedule, statements) | Planned, unscheduled | `05` §6 | |
| Seller analytics & insights (sales, traffic, quality metrics) | Planned, unscheduled | `05` §7 | |
| Account standing & enforcement ladder (warning→suppression→suspension) | Planned, unscheduled | `05` §8 | |
| Seller support (reply SLA, canned responses, tickets, dispute console) | Planned, unscheduled | `05` §9 | |
| Seller notifications catalog | Planned, unscheduled | `05` §10 | |

## 06 — Back office (Service Admin / Admin / Super Admin)

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Admin shell (obfuscated base path, sidebar, breadcrumbs, dark/light) | Shipped | `06` | |
| Staff management (invite, role assign, suspend/reinstate, TOTP reset) | Shipped | `06` | |
| Staff session management (active devices, remote revoke, bulk revoke) | Shipped | `06` | |
| Audit log viewer (filters, URL sync, before/after diff, deep-linking) | Shipped | `06` | |
| Seller directory, inspection modal, status moderation (Phase 1) | Shipped | `06` | |
| Catalog governance UI (categories, brands, option types, value sets, products, variants, media, offers/stock, Buy-Box diagnostics) | Shipped | `06` / `26` | |
| Staff bulk offer CSV import/export with dual actor attribution | Shipped | `06` §Phase2 | Live-verified 2026-11-13; audit log correctly resolves `import_job` targets (no raw UUIDs). |
| Back-office KYC review queue (preview, verify, mandatory rejection reason) | Shipped | `06` §Phase2 | Live-verified 2026-11-13; dedicated binary-safe preview proxy, correct for both PDF and image documents. |
| Impersonation / "view as" (read-only support, write-mode audited) | Planned, unscheduled | `06` | Deferred per doc header. |
| Four-eyes approval workflow for platform config | Planned, unscheduled | `06` | Deferred per doc header. |
| Customer support ticketing / dispute resolution queues | Planned, unscheduled | `06` | Deferred per doc header; see also `35`. |
| Carrier/shipping config tables | Planned, unscheduled | `06` | Deferred per doc header. |
| Buyer management (search, suspend/ban, GDPR anonymize, store credit adjust) | Planned, unscheduled | `06` | |
| Platform-wide promotions/campaigns admin UI | Planned, unscheduled | `06` / `34` | |
| Shadow Product Review Diff UI | Shipped | `06` §Gap-analysis / `32` §6 | Doc listed this as a gap, but `32` §6 shows it's since been fully built (`ShadowDraftDiffModal`, review queue) — stale flag in `06`. |
| Fraud/misinformation/counterfeit triage queue | Flagged gap | `06` §Gap-analysis / `35` | `35` specs the data model (`misinformation_report`) but no admin queue UI yet. |
| A-to-Z dispute mediation console | Flagged gap | `06` §Gap-analysis / `35` §4 | |
| Executive platform BI & GMV analytics dashboard | Flagged gap | `06` §Gap-analysis / `30` | |
| Super Admin: global financial config, feature flags, break-glass, four-eyes | Planned, unscheduled | `06` | |

## 07/25/32 — Data model, DB conventions & catalog lifecycle

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Per-context Postgres schema, outbox pattern, no cross-schema FKs | Shipped | `07` / `02` §4 | |
| Soft-delete + restore for category/brand/option_type/value_set/product/variant | Shipped (partial) | `07` §Deletion / `25` Part 2 | Category & value_set have restore endpoints; others don't yet. Global soft-delete middleware not built — each service adds `deleted_at IS NULL` by hand. |
| Category/Brand archive guards (`CATEGORY_HAS_PRODUCTS`, `BRAND_HAS_PRODUCTS`) | Shipped | `32` §3 | Resolves old Q31/Q32. |
| Cascade-disable: archiving Product/Variant soft-deletes attached Offers | Shipped | `32` §2.4 | With UI cascade-warning modal + undo countdown. |
| Shadow Draft governance (Tier 1/2/3 field-sensitivity classification) | Shipped | `32` §6 | Full review queue, diff modal, OCC drift detection all built. |
| Hard purge / GDPR erasure path for catalog | Flagged gap | `25` §2.2 | Deferred, needs infra. |
| Bulk reassign products to another category/brand before archiving | Flagged gap | `25` §2.2 | Deferred. |
| `category`→products / `brand`→products guards at DB level (not just app-level) | Flagged gap | `07` §Catalog deletion | App-level guard exists; DB-level hardening listed as not-yet-built. |

## 08 — API design

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| REST conventions, RFC-9457 error envelope, cursor pagination | Shipped | `08` | In active use across `apps/api`. |
| Idempotency-Key handling on money/stock-moving POSTs | Planned, unscheduled | `08` §6 | Specced; not yet exercised since checkout doesn't exist. |
| OpenAPI generation + contract tests (Pact/schema) in CI | Planned, unscheduled | `08` §9 | |
| API deprecation process (Deprecation/Sunset headers) | Planned, unscheduled | `08` §12 | |

## 09/23/24/28 — Frontend architecture, project structure, i18n, rendering

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| `app/` thin + `features/` domain split, generic `components/` | Shipped | `23` | Enforced by ESLint boundaries. |
| Admin obfuscated route segment (`ADMIN_BASE_PATH`) | Shipped | `23` §3 | |
| next-intl locale routing + message catalogs | Shipped | `24` | English-only content today; infra locale-ready. |
| Localized error/validation messages via code→i18n-key mapping | Shipped | `24` §4 | |
| Back-office list/tree loading states (skeleton on filter change, in-place refresh, optimistic rollback) | Shipped | `28` §10 | Verified on Categories; project-wide sweep of other surfaces still pending per doc's own note. |
| PDP progressive rendering (Suspense-streamed sections, "no data no section") | Planned, unscheduled | `28` §2–3 | Storefront PDP not built yet. |
| Hybrid pagination (SSR page 1 → load-more → auto-scroll → hard cap) | Planned, unscheduled | `28` §4 | |
| Measurement-unit conversion engine (metric↔imperial by locale) | Flagged gap | `24` §11.1 | |
| Regional trade / hazardous-material restriction flags | Flagged gap | `24` §11.2 | |

## 10 — SEO

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Rendering-per-page-type rules, canonical/noindex policy | Planned, unscheduled | `10` | Storefront pages don't exist yet to apply this to. |
| JSON-LD structured data (Product/Offer/BreadcrumbList/Store) | Planned, unscheduled | `10` §4 | |
| XML sitemaps, robots.txt, HTTP status hygiene | Planned, unscheduled | `10` §5 | |

## 11 — Search & catalog

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buy-Box algorithm (price→stock→handling→createdAt tie-break) | Shipped | `11` §7 | `apps/api/src/inventory/buybox.service.ts`. |
| Catalog governance (product/offer split, moderation, duplicate detection) | Shipped | `11` §1 | |
| Search indexing pipeline (event-driven, Meilisearch/OpenSearch) | Planned, unscheduled | `11` §2–4 | `apps/search-indexer` is still a stub. |
| Full-text, typo-tolerance, autocomplete, facets, synonyms, zero-result fallback | Planned, unscheduled | `11` §5 | |
| Search circuit-breaker fallback to Postgres category browse | Planned, unscheduled | `11` §9 | |

## 12/13 — Cart, checkout, orders, payments & payouts

Everything in this section is **Planned, unscheduled** — the `Order`,
`Payment`, and `Cart` models do not exist in the codebase yet (explicitly
named as the Phase 2 blocker throughout `05`'s "Deferred" notes). Listed for
completeness, not because anything is missing from the plan — this domain
is unusually well-specced already.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Guest + user cart, merge-on-login, live re-pricing | Planned, unscheduled | `12` §1 | |
| Checkout flow (address, shipping, promo, tax, review, reserve, confirm) | Planned, unscheduled | `12` §2 | |
| Place-order saga with per-step compensation | Planned, unscheduled | `12` §3 | |
| Order/sub-order lifecycle + escrow release timer | Planned, unscheduled | `12` §4 | |
| Cancellations, returns/refunds (RMA) | Planned, unscheduled | `12` §5–6 | |
| Payment capture timing decision (authorize+capture-on-ship vs capture-now) | Open decision | `12` §7 / `22` Q3 | |
| Escrow + double-entry ledger + payouts | Planned, unscheduled | `13` | |
| Payment provider abstraction + webhooks + reconciliation | Planned, unscheduled | `13` §2,7,8 | |
| Crowdsourced split-pay escrow ledger (multi-party settlement) | Flagged gap | `13` §13.1 / `38` §3.1 | **Tension with Q4**. |
| Trade-in credit deduction + contingent pre-auth hold | Flagged gap | `13` §13.2 / `38` §3.4 | **Hold — Q39** (instant-swap mechanic). |
| Automated price-drop-protection wallet credit ledger | Flagged gap | `13` §13.3 / `38` §3.6 | **Hold — Q40** (anti-gaming design missing). |
| Community pickup-point manager commission ledger | Flagged gap | `13` §13.4 / `38` §3.3 | **Hold — Q37**. |
| DDP landed-cost / cross-docking / trade-in / price-drop checkout flags | Flagged gap | `12` §12 | Same 4 items as above, listed from the checkout side too. |

## 14 — Caching

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Caching strategy design (layers, TTLs, invalidation, stampede protection) | Planned, unscheduled | `14` | Confirmed empirically this session: no read-model/response caching exists anywhere in the codebase today — only Redis for rate-limiting + BullMQ. Consistent with having no public storefront to cache yet. |

## 15 — Realtime & notifications

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Realtime Gateway (Socket.IO, namespaces/rooms, event projection) | Planned, unscheduled | `15` §1 | `apps/realtime` scaffolded only. |
| Notification Service (multi-channel, preferences, templates, delivery tracking) | Planned, unscheduled | `15` §2 | |
| Transactional mail via BullMQ (`mail.send` queue) | Shipped | `15` / `31` §8 | All 5 mail call-sites migrated off inline send. |

## 16 — Security

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Argon2id passwords, rate-limit+lockout, JWT+rotating-refresh, reuse detection | Shipped | `16` §1 | |
| Mandatory staff TOTP MFA + recovery codes | Shipped | `16` §1 | |
| Central `authorize()` + object-level IDOR checks + 404-not-403 | Shipped | `16` §2 | |
| `helmet()` security headers on `apps/api` | Shipped | `16` §3 | Nonce-based CSP for HTML apps not yet needed (no HTML-serving app live). |
| Step-up MFA for high-risk mutations | Flagged gap | `16` §11.1 | Also listed under `03`. |
| Automated GDPR data portability & erasure pipeline | Flagged gap | `16` §11.2 | |
| Buyer social OAuth & optional buyer MFA | Flagged gap | `16` §11.3 | Also listed under `03`. |
| Marketplace-plane account lockout mechanism | Flagged gap | `16` §Account-status table | No lockout exists for buyer/seller plane at all yet (staff-only today). |
| Password-reset `locked`-status edge case | Open decision | `16` §Password-reset table | Latent — nothing sets `status='locked'` yet, so not urgent, but undecided. |

## 17/18/19/20 — Infra, observability, testing, NFRs

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| CI/CD pipeline (lint/typecheck/test/build, preview envs, staged rollout) | Shipped (partial) | `17` §7 | Core pipeline running; canary/progressive-delivery and full staging/prod promotion flow not yet exercised (no prod environment yet). |
| OpenTelemetry + Pino structured logging + Sentry | Shipped (partial) | `18` | Logger/correlation-id wiring in place per `AGENTS.md`; full dashboard/SLO/alert set not yet built (no production traffic). |
| Outbox relay (poll-based, 4 schemas, adaptive cadence) | Shipped | `31` §4 | Shipped 2026-11-11. |
| k6/Artillery load & stress testing (steady/flash-sale/soak scenarios) | Planned, unscheduled | `19` §7 | Specced in detail; no load test has been run yet (nothing transactable to load-test). |
| Stress-test targets: audit-write-on-request-path, Buy-Box advisory-lock contention, bulk-import worker backpressure | Planned, unscheduled | `19` §7 | Added this session — tied to real code that now exists (audit `await` pattern, `pg_advisory_xact_lock`, `bulk-import-queue.service.ts`). |
| Mutation testing (Stryker) on money modules | Planned, unscheduled | `19` §6 | No money modules exist yet to mutation-test. |
| Chaos/resilience testing (Toxiproxy, pod-kill, injected saga failure) | Planned, unscheduled | `19` §1 | |
| DR: PITR backups, monthly restore drill, documented RTO/RPO | Planned, unscheduled | `20` §4 | No production data to protect yet. |

## 21 — Roadmap

Roadmap phases themselves aren't features; see the per-domain rows above for
what's actually in each phase. One structural note:

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| "Phase 5 — Social, Immersive & AI-Driven Commerce" | Planned, unscheduled | `21` | Umbrella phase pointing at `36`/`37`/`38` — see those sections below for the individual capabilities and their holds. |

## 22 — Open decisions (Q1–Q41) not already resolved elsewhere above

| Feature / Decision | Status | Plan doc | Note |
|---|---|---|---|
| Launch country/region | Open decision | `22` Q1 | Drives payment provider, tax, KYC, currency, carriers. Blocks Q2/Q3/Q15/Q24. |
| Payment provider choice | Open decision | `22` Q2 | Depends on Q1. |
| Guest checkout policy | Open decision | `22` Q4 | Leaning: account required, 1-step signup. Blocks the group-split-pay guest-contributor feature above. |
| Variant count cap per product | Open decision | `22` Q27 | Leaning: warn at 100, block at 500. |
| Product activation completeness gate (image/price/stock required before `active`) | Open decision | `22` Q36 | No lean yet; today a product can go live with zero photos/price/stock. |
| Dropshipping policy (undisclosed 3rd-party fulfilment) | Open decision | `22` Q41 | Added this session. Needed before Phase 2 launch. |
| Platform-operated physical logistics (pickup points, cross-docking hubs) | Open decision (HOLD) | `22` Q37 | Contradicts "sellers self-fulfil" launch assumption; needs an explicit business-line decision, not a roadmap slot. |
| "Customs Clearance Guarantee" liability model | Open decision (HOLD) | `22` Q38 | Unbounded insurance-style commitment, no actuarial backing specced. |
| Instant AI trade-in simultaneous courier swap | Open decision (HOLD) | `22` Q39 | Mail-in model may still be viable; the instant-swap mechanic specifically is held. |
| Price-drop-protection anti-gaming design | Open decision (HOLD) | `22` Q40 | Exploitable as specced (seller can cycle price to trigger refunds). |
| Mobile: responsive-only vs native apps on roadmap | Open decision | `22` Q19 | |
| Multi-currency/locale launch requirement | Open decision | `22` Q23 | Leaning: Phase 4. |
| i18n content storage approach (JSONB vs translation table) per entity | Open decision | `22` Q25 | Leaning: JSONB now. |

## 26 — Catalog: options, variants, brands, media

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Category tree (ltree, drag-reorder, breadcrumbs, soft-delete+restore) | Shipped | `26` §15 | |
| Brand management + alias + merge tool + restricted-brand flag | Shipped | `26` §11 | |
| Option types & values (swatch/select/text/number/bool, deprecation) | Shipped | `26` §12 | |
| Value sets (managed value lists scoped to one option type) | Shipped | `26` §13 | |
| Category-option mapping (required/optional/not-applicable, variant-axis flag) | Shipped | `26` §14 | |
| Product base entity + options + variant matrix generation | Shipped | `26` §10 Groups 1–3 | |
| Media gallery (image/video, variant-option tagging, poster/alt text) | Shipped | `26` §10 Group 4 | |
| Offers, multi-warehouse stock, Buy-Box management (admin side) | Shipped | `26` §10 Group 5 | |
| Seller-proposed Option Values / Option Types (admin-gated) | Decided, shipped | `26` §1.1 / `22` Q26,Q34 | Normalization mechanism (free-text+dictionary vs curated palette) still open under Q26. |

## 27 — Merchandising & ranking

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Event capture pipeline (impressions/clicks/ATC/search/dwell) | Planned, unscheduled | `27` §3 | No storefront traffic exists yet to capture. |
| Candidate generators: `best_sellers_*`, `trending_now`, `top_rated`, `new_arrivals`, `deals`, `explore_tail`, `curated` | Planned, unscheduled | `27` §4 | MVP(P2) heuristic set. |
| `for_you`, `because_you_viewed_X`, `buy_again`, `category_you_browsed` | Planned, unscheduled | `27` §4 | P3 — needs order/affinity data. |
| `trending_near_you` (regional/nearby-buyer social proof) | Planned, unscheduled | `27` §4 | Added this session; P3, needs order shipping-region data. |
| `sponsored` (paid placement slots) | Deferred | `27` §4 / `00` §5 | Tied to the deferred "seller ad platform." |
| Scoring/blend layer (rails, de-dup, diversity caps, exploration) | Planned, unscheduled | `27` §5–6 | |
| "Also viewed" / "also bought" / "related" / "more from seller" (PDP) | Planned, unscheduled | `27` §7 | Needs co-view/co-purchase data (orders). |

## 29 — Cart/listing change alerts

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Cart/wishlist baseline-snapshot drift detection (price/stock/status changes) | Planned, unscheduled | `29` | Depends on Cart model existing. |
| "Show once" alert acknowledgement model | Planned, unscheduled | `29` §4 | |

## 30 — Reporting & analytics

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Daily rollup pipeline (sales, traffic, inventory, finance) | Planned, unscheduled | `30` §3 | Needs Orders/Payments to roll up. |
| Seller & Admin dashboards, CSV/XLSX exports, scheduled digests | Planned, unscheduled | `30` §5 | |
| Provisional-vs-final reporting + ledger reconciliation guard | Planned, unscheduled | `30` §4 | |

## 31 — Background jobs & queues

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| BullMQ on Redis (`apps/api` producer / `apps/workers` consumer split) | Shipped | `31` §2–3 | |
| Outbox → relay → queue → worker reliability chain | Shipped | `31` §4 | Shipped 2026-11-11, with historical-baseline migration. |
| `mail.send` queue | Shipped | `31` §8 | |
| `domain-events` queue + processor (strict no-mail policy) | Shipped | `31` §4 | |
| `search.reindex` queue (on `apps/search-indexer`) | Planned, unscheduled | `31` §5 | Indexer app is still a stub. |
| `payout.execute` queue | Planned, unscheduled | `31` §5 | Needs Payments/Payouts context. |
| Per-job idempotency key on `mail.send` | Flagged gap | `31` §5 | Left open on purpose — a double-clicked "resend" isn't deduped. Low-stakes, not a blocker. |

## 33 — Tax & VAT engine

Entire domain is **Planned, unscheduled** — no code yet, needs Orders/Checkout first.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Tax nexus/jurisdiction rules, statutory-rate fallback matrix | Planned, unscheduled | `33` §3 | |
| Avalara/TaxJar live integration + 1500ms-timeout fallback | Planned, unscheduled | `33` §4 | |
| Tax-inclusive vs exclusive display by storefront market | Planned, unscheduled | `33` §2 | |
| DDP landed-cost calculator + HS codes + customs clearance guarantee | Flagged gap | `33` §6 / `38` §3.2 | Clearance-guarantee sub-part is **Hold — Q38**. |

## 34 — Discount & promotion engine

Entire domain is **Planned, unscheduled** — needs Checkout/Orders first.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Coupon/campaign data model + stackability waterfall + floor-price guard | Planned, unscheduled | `34` §2–3 | |
| Platform vs seller coupon management UI | Planned, unscheduled | `34` §5 | |
| Loyalty points, daily check-in streaks, spin-the-wheel vouchers (gamification) | Planned, unscheduled | `34` §3 | |
| Automated price-drop-protection engine (promotion-side) | Flagged gap | `34` §6.1 / `38` §3.6 | Same **Hold — Q40** as the payments/checkout-side rows. |
| Community group-buy tiered bulk discounts | Flagged gap | `34` §6.2 / `38` §3.3 | **Hold — Q37**. |

## 35 — Reviews, ratings, Q&A, disputes

Entire domain is **Planned, unscheduled** — needs verified-purchase order data first.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Verified-purchase product reviews + media + helpful voting + seller reply | Planned, unscheduled | `35` §2–3 | |
| Community Q&A (ask/answer, verified-owner/seller/staff attribution) | Planned, unscheduled | `35` §3 | |
| Fraud/counterfeit/misinformation reporting channel | Planned, unscheduled | `35` §3 | Data model specced; admin triage queue also listed as a gap under `06`. |
| A-to-Z dispute case management (escrow freeze, 72h SLA, adjudication) | Planned, unscheduled | `35` §3–4 | Mediation console also listed as a gap under `06`. |

## 36 — Social, immersive & advanced commerce

Entire domain is **Planned, unscheduled**, flagged with a standing ops-burden
caution (`22` R1) against the project's lean-stack, modular-monolith-first
stance — weigh before scheduling, independent of phase placement.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| In-stream live shopping + pinned Instant-Buy overlay | Planned, unscheduled | `36` §1 | |
| Shoppable vertical video feed + interactive hotspots | Planned, unscheduled | `36` §1 | |
| 3D model viewer (`<model-viewer>`) + AR "View in Your Room" + virtual try-on | Planned, unscheduled | `36` §1 | |
| Collaborative group carts ("Cart Splits") — registered-user version | Planned, unscheduled | `36` §1,4 | Distinct from the *public-link* guest version held under Q4 (`38` §3.1). |
| Smart Re-Order Subscriptions | Planned, unscheduled | `36` §1,4 | Conflicts at face value with `00`'s "no subscriptions" deferral — flagged, not yet reconciled. |

## 37 — AI & ML layer

Entire domain is **Planned, unscheduled**, same `22` R1 ops-burden caution as `36`.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Conversational "Personal Shopper" assistant (RAG, grounded retrieval) | Planned, unscheduled | `37` §1,4 | |
| "Snap & Find" multimodal visual search (`pgvector`/Qdrant embeddings) | Planned, unscheduled | `37` §2 | |
| "Shop the Look" automated hotspot tagging | Planned, unscheduled | `37` §1 | |
| AI product description generator + background removal | Planned, unscheduled | `37` §1 | |
| AI size & fit predictor | Planned, unscheduled | `37` §1,4 | |
| Automated content moderation (toxicity/counterfeit-term/prohibited-item) | Planned, unscheduled | `37` §1,4 | |
| AI customer-support triage + seller demand forecasting + dynamic Buy-Box pricing advice | Planned, unscheduled | `37` §1 | |
| Instant AI trade-in diagnostics & checkout appraisal engine | Flagged gap | `37` §6 / `38` §3.4 | Same **Hold — Q39** as elsewhere. |

## 38 — Future commerce differentiators

All 7 are **Planned, unscheduled**, and 4 of the 7 are additionally **on hold**
pending the open decisions in `22` — listed once here as the canonical row,
cross-referenced from `04`/`05`/`06`/`12`/`13`/`34`/`36`/`37` above rather than
duplicated in full.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| 1. Crowdsourced group carts & split-pay public links | Planned, unscheduled (tension w/ Q4) | `38` §3.1 | Needs unauthenticated guest payers — conflicts with Q4's lean toward required accounts. |
| 2. DDP landed-cost calculator & customs insurance | Planned, unscheduled (partial HOLD — Q38) | `38` §3.2 | Calculator itself fine to plan; "Customs Clearance Guarantee" sub-feature held. |
| 3. Neighborhood drop-points & community group buys | HOLD — Q37 | `38` §3.3 | Platform-operated physical logistics; contradicts self-fulfil launch assumption. |
| 4. Instant AI-verified trade-in at checkout | HOLD — Q39 | `38` §3.4 | Instant-swap mechanic specifically; appraisal concept alone may survive on a mail-in model. |
| 5. Central consolidation hub / cross-docking | HOLD — Q37 | `38` §3.5 | Same physical-logistics objection as #3. |
| 6. Automated price drop protection | HOLD — Q40 | `38` §3.6 | No anti-gaming design; exploitable as specced. |
| 7. Factory-to-doorline provenance badges | Planned, unscheduled | `38` §3.7 | No hold — the one differentiator with no open-decision blocker. |

## 39 — Shipping & delivery rate engine

New doc, added 2026-11-13 to fill a gap `12`/`00` had assumed was already specced. Distinct from
`38` §3.2's DDP/customs layer, which builds on top of this rather than replacing it.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Seller-defined shipping zones (country-code sets, priority-ranked) | Planned, unscheduled | `39` §2,3 | No code yet; required-for-checkout, not deferrable. |
| Flat / weight-tier / price-threshold rate rules | Planned, unscheduled | `39` §3,4 | |
| Per-sub-order shipping calculation (multi-seller cart split) | Planned, unscheduled | `39` §2,4 | |
| Immutable shipping quote snapshot on order placement | Planned, unscheduled | `39` §2,3 | Same pattern as the tax engine's (`33`) line-item snapshot. |
| Free-shipping / promo zeroing (struck-through original fee) | Planned, unscheduled | `39` §2,5 | Ties into `34`'s promotion engine. |
| Live carrier-rate API integration (FedEx/UPS/DHL-style) | Planned, unscheduled (P3) | `39` §6 | Explicitly not a launch blocker — v1 ships on seller-authored static rates only. |

---

## Changelog

- 2026-11-13 — Initial build. Swept all 39 numbered `plan/*.md` docs +
  `plan/22` section A (Q1–Q41) against `AGENTS.md`, live `git status`, and
  spot-checked code (`apps/`, `packages/`) for Shipped/Building calls.
- 2026-11-13 — Re-swept Seller Portal Phase 2 (Bulk CSV Import/Export, Catalog
  Health Analytics, KYC Document Pipeline): all 5 Phase2 rows moved
  Building → Shipped after a multi-round live-verification cycle in Chrome
  (DI boot fix → Buy-Box recalc → catalog-health counts → bulk-import route
  fix → KYC preview binary-proxy fix, each confirmed against running code,
  not just a passing test suite). Added a new `39 — Shipping & delivery rate
  engine` section for the newly-written `plan/39` doc (all rows Planned,
  unscheduled — no code yet).
