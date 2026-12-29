# Feature Index — flat, one row per capability

Status: hand-maintained; full check 2026-12-02 against the code and the review stack; stale open rows updated 2026-12-16 from the plan docs and review results

## Progress (counted 2026-12-25, seller depth SD6 built)

Only **Shipped** counts as done (built, and passed on the review stack). Decision rows (Open decision, HOLD, Decided) are
not features and are left out of the totals.

| | Rows |
|---|---|
| Shipped | 136 |
| Shipped (partial) | 18 |
| Built, review pending | 8 |
| Building | 3 |
| Planned, scheduled | 0 |
| Planned, unscheduled | 37 |
| Flagged gap | 28 |
| Deferred | 15 |
| **Features (total)** | **245** |
| Decision rows (not counted) | 19 |

- **Done: 136 of 245 features = 55.5 %.**
- **Done of the launch scope (Deferred left out): 136 of 230 = 59.1 %.**
- **Before launch (Phase 2b, owner 2026-12-10):** rows marked "Before launch: `21` Phase 2b #N" — in the owner's order (2026-12-11): returns, messaging, platform campaigns, shipping, digital goods, recommendations v1, seller depth, fraud. Search for "Phase 2b #".

Recount in the same change whenever a row's status changes (see "How to keep this honest").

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
| **Shipped** | Built — confirmed against actual code (`apps/`, `packages/`), not just a doc's "Built" claim, since docs can lag reality. For work from `42` onward: also passed on the review stack. |
| **Built, review pending** | Code and tests are in, but the flow has not yet passed in the browser on the review stack. |
| **Building** | Has uncommitted/in-progress code in the working tree right now. |
| **Planned, scheduled** | Specced and assigned to a numbered batch (today none). |
| **Decided** | An earlier open decision that the owner has settled. |
| **Planned, unscheduled** | Fully specced in a plan doc, no code yet, not explicitly deferred. |
| **Deferred** | Explicitly out-of-scope-for-v1 with a stated reason (usually `plan/00` section 5). |
| **Open decision** | Not a feature yet — an unresolved question that needs a person to decide, not code to write (`plan/22` section A, Q1–Q41). |
| **Flagged gap** | The owning doc itself admits the spec exists but the implementation is missing or partial. |

## How to keep this honest

The plan docs and the actual code remain authoritative. Update a row in the
same change as the code (CODING-RULES J5). Move a row to **Shipped** only
after it passed on the review stack; until then it is **Built, review
pending**. If a row looks wrong, check the code, fix the row, and say so in
the commit message.

Every change that builds, verifies or plans a feature updates its row here in the same change, and
recounts the Progress table and the two percentages (owner's rule, 2026-12-02). A batch that passes on
review moves its row to **Shipped** with the batch name in the note, not a custom status text.

---

## 00 — Vision, scope & deferred-for-v1

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Multi-currency / multi-locale storefront | Deferred | `00` section 5 | Schema allows it; storefront launches single-locale/currency. |
| Platform-run logistics (FBA-style) | Deferred | `00` section 5 | Sellers self-fulfil at launch. See also Q37 (hold on `38`'s hub/pickup-point variants). |
| Advanced ML recommendations / personalization | Deferred | `00` section 5 | v1 is heuristic ("popular in category", "bought together"). |
| Subscriptions / recurring orders | Deferred (but fully specced) | `00` section 5 / `36` section 1 | Tension flagged in `22` section C: `36` specs Smart Re-Order Subscriptions in detail while `00` defers "subscriptions" — not yet reconciled. |
| Digital goods / downloads | Shipped | `51` DG0–DG5 | Files and licence keys (six owner decisions DG-D1..6): staff switch per seller, file upload with virus check, keys, staff review; seller + kind parts in checkout, charge right after placement and release; My downloads with 10 downloads a year, 5-minute links and Show key; refund of unused items, A-to-Z, chargeback block, 14-day hold, hourly digital job; admin Digital sales; Digital only filter and badges; reports count digital refunds per unit (DG-T60), ledger check counts wallet money (DG-T61). All batches checked on review 2026-12-22/23, incl. D5 chargeback with Stripe CLI, F1–F3, C rows and the fixes (offline message, Refund gone after first use, all-digital orders read "Ready"). Shipped 2026-12-23 (test mode). Open: E2 by hand in `Manual_UI_tests.txt` T593 (automated re-test passed). |
| Seller ad platform (sponsored listings) | Deferred | `00` section 5 | Revenue feature, not core. |
| Native mobile apps | Deferred | `00` section 5 | Responsive PWA-quality web first. |
| Marketplace lending / seller financing | Deferred | `00` section 5 | Regulatory. |
| Platform-level paid membership (Prime/Walmart+-style) | Deferred | `00` section 5 | Distinct from `36`'s per-product subscriptions. |
| Purchasable gift cards (buy-as-a-present) | Deferred | `00` section 5 | Distinct from refund-triggered store credit. |
| B2B / wholesale buying tier | Deferred | `00` section 5 | Everything planned today is B2C. |

## 01–02 — Stack & architecture decisions (shipped as decisions)

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Modular monolith (not microservices-first) | Shipped | `02` / ADR-0003 | `apps/api` is one NestJS app, per-context Postgres schemas. |
| Monorepo (pnpm + Turborepo) | Shipped | `01` / ADR-0001 | |
| REST + BFF (not GraphQL) | Shipped | `01` / ADR-0002 | |
| Search engine: Meilisearch for MVP, OpenSearch later | Shipped | `01` / `11` section 2 | Meilisearch is wired (`apps/search-indexer`, `apps/api/src/search`). OpenSearch is later. |
| ClickHouse/BigQuery analytics warehouse | Deferred | `01` / `21` Phase 4 | |
| Service mesh (Linkerd) | Deferred | `17` section 9 | Explicitly deferred until mTLS/traffic-splitting needs justify it. |

## 03 — Users & RBAC

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buyer registration/login/email-verify, refresh rotation | Shipped | `03` | Forgot, reset and change password (also sellers) built 2026-12-29, review check open. |
| Staff invite-only onboarding + mandatory TOTP MFA + recovery codes | Shipped | `03` | |
| Dual-plane (marketplace vs staff) token separation | Shipped | `03` | |
| Permission-driven RBAC (`can()`/`assertCan()`, no hard-coded roles) | Shipped | `03` | |
| Custom staff roles UI (Super Admin composes a role at runtime) | Planned, unscheduled | `03` section 3 / `21` Phase 3 | |
| Step-up MFA on sensitive mid-session actions | Flagged gap | `03` section 6.1 / `16` section 11.1 | No `@RequireStepUpMfa()` yet. |
| Buyer social OAuth (Google/Apple) | Flagged gap | `16` section 11.3 | Email/password only today. |
| Buyer optional MFA | Flagged gap | `16` section 11.3 | |

## 04 — Buyer & guest features

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buyer auth (register/verify/login/refresh/logout) | Shipped | `04` | |
| Home / category browse / search / PDP (storefront pages) | Shipped | `04` | Plus brand pages, shop page, dark mode and the Phase 14.5 visual refresh (`40`). A full redesign (`54`) is built behind a switch, off by default; review check open, and dropped parts of the old look are coming back: 15 of 15 built, review check open (`54` section 7). |
| Cart, checkout, order tracking | Shipped | `04` / `12` | Cart, checkout, order history and detail, statuses after placement with cancel and live updates (`42` OL-3 to OL-5). All passed on review. |
| Wishlist / save-for-later + back-in-stock & price-drop alerts | Shipped (partial) | `04` / `29` | Save-for-later and cart price/stock alerts are built. Back-in-stock alerts are not. Wishlist is built behind the redesign switch (`54` SR4, 2026-12-25), review check open. |
| Follow sellers | Planned, unscheduled | `04` | |
| Buyer↔seller messaging, escalation to staff | Shipped | `04` / `02` / `48` | **Before launch: `21` Phase 2b #2.** MS0–MS4 (`48`) passed on review 2026-12-15 after fixes; escalation is by report only, no staff in the chat (MS-D9). |
| Automated Price Drop Protection (store-credit wallet) | Flagged gap | `04` section 8.1 / `38` section 3.6 | **Open decision Q40**: no anti-gaming design yet — not buildable as specced. |
| Crowdsourced group carts & split-pay gifting links | Flagged gap | `04` section 8.1 / `36` / `38` section 3.1 | **Tension with Q4** (guest checkout stance) — see Open decisions below. |
| Community drop-points & bulk group buys | Flagged gap | `04` section 8.1 / `38` section 3.3 | **Hold — Q37** (platform-operated physical logistics). |
| Instant AI-verified trade-in credit at checkout | Flagged gap | `04` section 8.1 / `38` section 3.4 | **Hold — Q39** on the instant-swap mechanic specifically. |

## 05 — Seller features

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Seller onboarding wizard (legal entity, shop profile, slug check, review/submit) | Shipped | `05` section 1 | |
| Seller status state machine + reviewer feedback loop (`lastReviewNote`) | Shipped | `05` section 1 | |
| Shop management (profile, branding, vacation mode) | Shipped | `05` section 2 | |
| Catalog search & attach-to-existing-product offer flow | Shipped | `05` section 3 | |
| Propose new product (seller → moderation queue) | Shipped | `05` section 3 | Photos on proposals (`54` SR-T18) built 2026-12-25, review check open |
| Offer CRUD (price, sale schedule, condition, handling time, min/max qty) | Shipped | `05` section 3 | |
| Multi-warehouse stock, safety stock, backorder, stock→status auto-sync | Shipped | `05` section 3 | |
| Private Buy-Box standing inspector (own standing only, zero competitor leakage) | Shipped | `05` section 3 | |
| Bulk CSV offers/products import & export (dry-run, async job, per-row report) | Shipped | `05` section 1 / Phase2a | Live-verified end-to-end (seller + admin UI) 2026-11-13 after a route-mismatch fix; Buy-Box recalculates correctly on import. |
| Catalog Health & Buy-Box Standing analytics dashboard | Shipped | `05` section 1 / Phase2b | Live-verified 2026-11-13; offer-status-mix counts (incl. `under_review`/`suppressed`) and win-rate math confirmed to reconcile against DB. |
| KYC document upload pipeline (gov ID, business reg, tax ID; signed URLs; review loop) | Shipped | `05` section 1 / Phase2c | Live-verified full round trip (upload→pending→reject w/ reason→reupload) 2026-11-13; preview renders both PDF and image documents correctly. |
| Seller Health/Performance metrics engine (ODR, LSR, CR) | Building | `53` SD0 / `05` section 11.1 | `53` SD0 built 2026-12-24 (not yet checked on review): nightly ODR, LSR, CR and VTR counts per seller, seller "Account health" page, admin card. Ladder in SD1. **Before launch: `21` Phase 2b #7.** |
| Multi-dimensional sales reporting suite for sellers | Shipped (partial) | `05` section 11.2 | Seller reports by day, product and category with charts, date ranges and CSV are shipped (`30`, 2026-12-10). Conversion rate and PDF export are not built. **Before launch: `21` Phase 2b #7.** |
| Automated payout & rolling reserves | Shipped | `05` section 11.4 / `45` | Planned in `45` (2026-12-07): weekly Stripe transfers, $10 minimum, admin-set reserve per seller, owed money from next payouts, COD by transfer or paid outside Stripe, payout terms, monthly PDF + CSV statements; batches P0–P5. P1 built 2026-12-07 (tables, ledger journals, reserve at release + hourly reserve release, eligibility rules, permissions). P2 built 2026-12-07 (weekly run + catch-up + `payout:run` CLI, transfer reversal / bank change / bank payout failed webhooks, payout reconciliation, payout sent notifications). P3 built 2026-12-07 (admin `Payments → Payouts` runs and payouts tabs, Retry failed, Super Admin pause switch, seller window Payouts section with hold / reserve / payment outside Stripe, seller notices), checked on review. P4 built 2026-12-07 (seller `/balance`: reserve and owed cards, next payout or reasons, Payouts tab, payout terms banner and accept), checked on review. P5 built 2026-12-07 (monthly PDF + CSV statements: job on the 1st, `seller:statements` CLI, seller Statements tab, admin seller window list), checked on review 2026-12-08. All batches P0–P5 built and checked on review; Shipped 2026-12-08 (P0–P5). Live mode not switched on; cross-border live-mode check is launch work. |
| Seller staff sub-accounts (scoped RBAC: packer/clerk/accountant) | Built, review pending | `53` SD5–SD6, `05` section 11.5 | Backend checked on review 2026-12-25 (SD5); team pages, menus by access and member notices built and checked on review 2026-12-25 (SD6, a few rows open, see `53`). **Before launch: `21` Phase 2b #7.** |
| Tiered commission & platform fee engine | Flagged gap | `05` section 11.6 | Flat default rate plus a per-seller override is built (rate saved on each sub-order, `42` OL-D15). Tiers and a fee engine are not. |
| Factory-to-doorline provenance & certifications module | Flagged gap | `05` section 11.7 / `38` section 3.7 | |
| Consolidation-hub cross-docking manifests for sellers | Flagged gap | `05` section 11.8 / `38` section 3.5 | **Hold — Q37**. |
| Shop policies (shipping/returns/cancellation/warranty) | Building | `53` SD2, `05` section 2 | **Before launch: `21` Phase 2b #7.** Built and checked on review 2026-12-24: handling time, warranty, return note, own text; versioned; shop and product pages; staff can hide the text. |
| Team members / sub-users (seller-scoped staff) | Built, review pending | `05` section 2 (Phase 3) | Same gap as "staff sub-accounts" above, listed twice in the doc. **Before launch: `21` Phase 2b #7.** |
| Seller order fulfilment (accept/pack/ship/partial-ship/cancel/RMA) | Shipped | `05` section 4 / `42` / `50` | Confirm, pack and cancel (`42` OL-3) and returns (`47`, 2026-12-14) are shipped; delivery is by platform staff (OL-4). Partial ship: `50` SH3, passed on review 2026-12-17. |
| Seller-scoped promotions/coupons within platform rules | Shipped | `05` section 5 / `34` | Verified on review (C1). Seller `/coupons` UI built in C1b (own shop coupons, co-funded accept/stop, order earnings). |
| Seller finance (balance, ledger view, fees, payout schedule, statements) | Shipped | `05` section 6 / `42` | Balance, ledger entries, payouts tab, next payout, reserve and monthly PDF + CSV statements passed on review 2026-12-07/08 (`45` P2–P5). Test mode. |
| Seller analytics & insights (sales, traffic, quality metrics) | Shipped (partial) | `05` section 7 | Sales reports are shipped (`30`). Quality metrics (SD0) and the traffic report (SD3, checked on review) are built in `53`. **Before launch: `21` Phase 2b #7.** |
| Account standing & enforcement ladder (warning→suppression→suspension) | Building | `53` SD1 / `05` section 8 | `53` SD1 built and checked on review 2026-12-24; SD1-fix (appeal PDF upload, copy) checked on review 2026-12-24: warning, offers hidden after 14 days, suspension suggested after 28, staff suspend, offers back after 7 good days, one appeal per action, admin Seller health and Appeals pages, payout release while suspended. **Before launch: `21` Phase 2b #7.** |
| Seller support (reply SLA, canned responses, tickets, dispute console) | Shipped (partial) | `05` section 9 | Replies to buyers with reply speed, reminder and saved replies are shipped (`48`). Seller side of disputes is built, review pending (`35`). Tickets with platform support are not built (Phase 3). |
| Seller notifications catalog | Shipped (partial) | `05` section 10 | Orders, returns, messages, payouts, disputes and campaigns notify the seller, with a preferences page. Low stock, policy change and health score notices are not built. |

## 06 — Back office (Service Admin / Admin / Super Admin)

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Admin shell (obfuscated base path, sidebar, breadcrumbs, dark/light) | Shipped | `06` | |
| Staff management (invite, role assign, suspend/reinstate, TOTP reset) | Shipped | `06` | |
| Staff session management (active devices, remote revoke, bulk revoke) | Shipped | `06` | |
| Audit log viewer (filters, URL sync, before/after diff, deep-linking) | Shipped | `06` | |
| Seller directory, inspection modal, status moderation (Phase 1) | Shipped | `06` | |
| Catalog governance UI (categories, brands, option types, value sets, products, variants, media, offers/stock, Buy-Box diagnostics) | Shipped | `06` / `26` | |
| Staff bulk offer CSV import/export with dual actor attribution | Shipped | `06` section Phase2 | Live-verified 2026-11-13; audit log correctly resolves `import_job` targets (no raw UUIDs). |
| Back-office KYC review queue (preview, verify, mandatory rejection reason) | Shipped | `06` section Phase2 | Live-verified 2026-11-13; dedicated binary-safe preview proxy, correct for both PDF and image documents. |
| Impersonation / "view as" (read-only support, write-mode audited) | Planned, unscheduled | `06` | Deferred per doc header. |
| Four-eyes approval workflow for platform config | Planned, unscheduled | `06` | Deferred per doc header. |
| Customer support ticketing / dispute resolution queues | Planned, unscheduled | `06` | Ticketing not built (Phase 3). The A-to-Z dispute and fraud report queues exist in admin `/disputes` (`35`). |
| Carrier/shipping config tables | Shipped | `06` / `50` | Zone table (`50` SH0), zones screen and checkout (SH1) passed on review 2026-12-17; carrier in SH4: label table and limit built 2026-12-17 (SH4a steps 1 to 3, checked on review); `fallback_rates` and label limit in the settings call built in SH4a steps 4 to 6; zone way and label limit on the admin screen in SH4b 2026-12-18; all of SH4 passed on review 2026-12-18. Shipped with SH6 2026-12-21. |
| Buyer management (search, suspend/ban, GDPR anonymize, self-serve delete) | Shipped | `06` / `43` | BM1–BM4 verified on review (2026-12-01/02); some manual steps left to the owner (`43` section 7). Admin buyers list and page, suspend/ban, anonymize (Super Admin), self-serve delete with 7-day cool-off and nightly `buyer-deletion` job; store credit dropped (`43` BM-D5). |
| Seller rating (from verified product reviews, 12 months) | Shipped | `43` section 5 | BM4 verified on review 2026-12-02. Shop header, PDP "Sold by", admin seller window; "New seller" under 3 ratings; recalculated with each review change and by the nightly `seller-rating` job. |
| Platform-wide promotions/campaigns admin UI | Shipped | `06` / `34` / `49` | **Before launch: `21` Phase 2b #3.** CM0–CM4 (`49`) passed on review 2026-12-16 after fixes: campaigns and flash sales with funding split and budget, seller applications and invitations, campaign prices up to orders and refunds, landing page, reminders, results with CSV, merchandising slots. |
| Shadow Product Review Diff UI | Shipped | `06` section Gap-analysis / `32` section 6 | Doc listed this as a gap, but `32` section 6 shows it's since been fully built (`ShadowDraftDiffModal`, review queue) — stale flag in `06`. |
| Fraud/misinformation/counterfeit triage queue | Built, review pending | `06` section Gap-analysis / `35` | The reports queue is in admin `/disputes` (`35` Batch 15d); same feature as the reporting channel row in section 35. Suppress action not yet run on review. The rules engine is its own row below. **Before launch: `21` Phase 2b #8.** |
| Fraud rules engine, velocity checks, manual review hold at checkout | Building | `55` / `21` Phase 2b / `16` | Added 2026-12-10; plan accepted 2026-12-28 (`55`); FR0 built (signs recorded, card try limit), FR1 built (order hold, off until FR2 passed), FR2 built (staff pages, limits), FR3 built (bank warnings, sales jump note); review check of FR2 and FR3 open. **Before launch: `21` Phase 2b #8.** |
| A-to-Z dispute mediation console | Built, review pending | `06` section Gap-analysis / `35` section 4 | Admin `/disputes` (Phase 15d). The dispute flow has not yet been run on review. |
| Executive platform BI & GMV analytics dashboard | Shipped | `06` section Gap-analysis / `30` | Covered by the admin dashboard and Reports of `30` RP3 (built 2026-12-10, passed on review 2026-12-10). |
| Super Admin: global financial config, feature flags, break-glass, four-eyes | Planned, unscheduled | `06` | |

## 07/25/32 — Data model, DB conventions & catalog lifecycle

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Per-context Postgres schema, outbox pattern, no cross-schema FKs | Shipped | `07` / `02` section 4 | |
| Soft-delete + restore for category/brand/option_type/value_set/product/variant | Shipped (partial) | `07` section Deletion / `25` Part 2 | All six entities, and offers, have restore endpoints. Global soft-delete middleware not built: each service adds `deleted_at IS NULL` by hand. |
| Category/Brand archive guards (`CATEGORY_HAS_PRODUCTS`, `BRAND_HAS_PRODUCTS`) | Shipped | `32` section 3 | Resolves old Q31/Q32. |
| Cascade-disable: archiving Product/Variant soft-deletes attached Offers | Shipped | `32` section 2.4 | With UI cascade-warning modal + undo countdown. |
| Shadow Draft governance (Tier 1/2/3 field-sensitivity classification) | Shipped | `32` section 6 | Full review queue, diff modal, OCC drift detection all built. |
| Hard purge / GDPR erasure path for catalog | Flagged gap | `25` section 2.2 | Deferred, needs infra. |
| Bulk reassign products to another category/brand before archiving | Flagged gap | `25` section 2.2 | Deferred. |
| `category`→products / `brand`→products guards at DB level (not just app-level) | Flagged gap | `07` section Catalog deletion | App-level guard exists; DB-level hardening listed as not-yet-built. |

## 08 — API design

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| REST conventions, RFC-9457 error envelope, cursor pagination | Shipped | `08` | In active use across `apps/api`. |
| Idempotency-Key handling on money/stock-moving POSTs | Shipped (partial) | `08` section 6 | The header is used by the cart add and by place order. Payment calls (capture, refund, payout) carry their own provider keys (`42`, `44`, `45`); other POSTs do not take the header. |
| OpenAPI generation + contract tests (Pact/schema) in CI | Planned, unscheduled | `08` section 9 | |
| API deprecation process (Deprecation/Sunset headers) | Planned, unscheduled | `08` section 12 | |

## 09/23/24/28 — Frontend architecture, project structure, i18n, rendering

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| `app/` thin + `features/` domain split, generic `components/` | Shipped | `23` | Enforced by ESLint boundaries. |
| Admin obfuscated route segment (`ADMIN_BASE_PATH`) | Shipped | `23` section 3 | |
| next-intl locale routing + message catalogs | Shipped | `24` | English-only content today; infra locale-ready. |
| Localized error/validation messages via code→i18n-key mapping | Shipped | `24` section 4 | |
| Back-office list/tree loading states (skeleton on filter change, in-place refresh, optimistic rollback) | Shipped | `28` section 10 | Verified on Categories; project-wide sweep of other surfaces still pending per doc's own note. |
| PDP progressive rendering (Suspense-streamed sections, "no data no section") | Shipped (partial) | `28` section 2–3 | PDP built; the related rail is the streamed section. Not every planned section exists (`28` section 2). |
| Hybrid pagination (SSR page 1 → load-more → auto-scroll → hard cap) | Shipped | `28` section 4 | `listing-grid-stream.tsx` (load-more and numbered pages). |
| Measurement-unit conversion engine (metric↔imperial by locale) | Flagged gap | `24` section 11.1 | |
| Regional trade / hazardous-material restriction flags | Flagged gap | `24` section 11.2 | |

## 10 — SEO

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Rendering-per-page-type rules, canonical/noindex policy | Shipped | `10` | Canonicals and noindex rules on all public pages. |
| JSON-LD structured data (Product/Offer/BreadcrumbList/Store) | Shipped | `10` section 4 | Rating data comes with reviews (`35`, built, review pending). |
| XML sitemaps, robots.txt, HTTP status hygiene | Shipped | `10` section 5 | `sitemap.ts`, `robots.ts` in `apps/storefront`. |

## 11 — Search & catalog

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Buy-Box algorithm (price→stock→handling→createdAt tie-break) | Shipped | `11` section 7 | `apps/api/src/inventory/buybox.service.ts`. |
| Catalog governance (product/offer split, moderation, duplicate detection) | Shipped | `11` section 1 | |
| Search indexing pipeline (event-driven, Meilisearch/OpenSearch) | Shipped | `11` section 2–4 | Outbox to queue to Meilisearch. Open: orphan cleanup on full reindex (A7), `seller.profile_updated` (A8). |
| Full-text, typo-tolerance, autocomplete, facets, synonyms, zero-result fallback | Shipped (partial) | `11` section 5 | Search, facets and autocomplete built. No synonym list found. |
| Search circuit-breaker fallback to Postgres category browse | Planned, unscheduled | `11` section 9 | API answers 503 `SEARCH_UNAVAILABLE`. No general Postgres fallback was found (the shop page reads the database). |

## 12/13 — Cart, checkout, orders, payments & payouts

Cart, checkout and order placement are built (phases 12 and 14) with a fake
payment provider and a fake tax rate. What happens after placement is planned
batch by batch in `42`; see that section below.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Guest + user cart, merge-on-login, live re-pricing | Shipped | `12` section 1 | With alerts, save-for-later and an abandoned-cart purge job. |
| Checkout flow (address, shipping, promo, tax, review, reserve, confirm) | Shipped | `12` section 2 | Address, delivery, Stripe payment (`44`), Stripe Tax (`33`), codes and points (`34`), stock hold and place order all passed on review. Test mode. |
| Place-order saga with per-step compensation | Shipped | `12` section 3 | Hold, authorize per parcel, order, void on failure; capture at pickup and refunds (`42` OL-2, `44`). Test mode. |
| Order/sub-order lifecycle + escrow release timer | Shipped | `12` section 4 / `42` | `42` OL-1 to OL-10 built and passed on review 2026-11-26/27 (rows still open are in `42` section 13). The 7-day escrow release has not yet happened on review. |
| Cancellations, returns/refunds (RMA) | Shipped | `12` sections 5-6 / `42` | Seller, buyer and admin cancel and send-back with refund passed on review (`42`). Returns after delivery (RMA) not built. **Before launch: `21` Phase 2b #1.** Planned in `47` (decisions 2026-12-11, batches RT0–RT5, includes buyer wallet and replacements); RT0–RT2 passed on review 2026-12-11 after fixes; RT3 (return card refunds, fees, tax, points, credit note, reports) built by Claude 2026-12-11, review pending; RT4 (buyer wallet: COD refunds to wallet, wallet at checkout, pro-rata refunds, cash-out with admin mark paid) built by Claude 2026-12-14; checked on review 2026-12-14: money passed, display fixes (wallet part on order, cancel texts, invoice, checkout, admin refresh) passed on review 2026-12-14; RT5 (replacement parcel at $0, send-back trips, escalation into disputes, dispute reasons limited to "not received", admin returns console actions) built by Claude 2026-12-14; checked on review 2026-12-14: not passed, fixes 69932789 passed on review; recheck fixes 15ffe143 passed on review 2026-12-14: RT5 passed. RT4 COD+wallet driver-cash bug fixed (fed0417c), passed on review 2026-12-14. Open checks (F1, F5, F7, F9 deny, escalation emails, resiliency, 390 px) passed on review 2026-12-14. **Shipped 2026-12-14 (RT0–RT5, owner).** |
| Payment capture timing decision (authorize+capture-on-ship vs capture-now) | Decided | `12` section 7 / `22` Q3 / `42` | Authorize at placement, capture when delivery staff pick the parcel up (`42` OL-D5). |
| Escrow + double-entry ledger + payouts | Shipped | `13` / `42` | Ledger and escrow (`42`), escrow release with reserve and weekly Stripe transfers passed on review 2026-12-07 (`45`). Test mode. |
| Payment provider abstraction + webhooks + reconciliation | Shipped (partial) | `13` section 2,7,8 / `44` | Provider interface, fake provider and Stripe (test mode) with webhooks, chargebacks, Connect Express onboarding and reconciliation shipped (`44` S1–S5, rows below). Partial: live mode not switched on. |
| Stripe test-mode card holds, 3-D Secure, capture/void/refund & card fee journal (S1) | Shipped | `44` section 3–4 | S1 + S1-fix passed on review 2026-12-02. Built: (`StripePaymentProvider`, provider-per-authorization registry, `checkout_authorization`, `stripe_customer`, `card_fee_expense`, Payment Element + 3DS loop, `stripe:smoke`). |
| Stripe saved cards, account Payment methods & anonymize cleanup (S2) | Shipped | `44` section 3.5 | S2 passed on review 2026-12-02 (detached-card message moved to S3-fix M2). Built: (`payment.saved_card`, `payment.stripe_customer_cleanup`, `GET/DELETE payments/v1/me/cards`, checkout saved-card radios + save-after-commit + limit 5 + fingerprint dedupe, `/account/payment-methods`, `clearBuyerData` + `stripe-customer-cleanup` worker). |
| Stripe webhooks, event worker & chargeback lifecycle (S3) | Shipped | `44` section 3.6–4 | S3 + S3-fix passed on review 2026-12-03. Built: (`payment.provider_event`, `payment.chargeback`, `POST /payments/v1/stripe/webhook`, `stripe-events` worker, chargeback open/won/lost journals, escrow freeze, admin bell & order parcel banner, S2-L1/L2/L3 fixes). |
| Stripe Connect Express seller onboarding (S4) | Shipped | `44` section 3.9 | S4 + S4-fix + S4-fix2 passed on review 2026-12-03 (GB seller onboarded end to end to Ready; IN seller gets the country message). Every Express account requests `card_payments` + `transfers`; Ready = payouts enabled and both active. Batch S4: `seller.seller` `stripe_*` expand-only columns (raw SQL writes preserve `updated_at`), `GET/POST seller/v1/payouts/stripe(/link)`, `account.updated` webhook, Seller `/balance` Payouts card & `/dashboard` banner, Admin `seller-inspect-modal` status + copyable account id, plus S3-fix leftovers (redrive `attempts < max` filter, bounded 4a sweeper query, `removeFailed` on duplicate webhook, `hold_expired` admin cancel label, isolated escrow-release test). |
| Stripe reconciliation (S5) | Shipped | `44` section 3.10 | S5 + S5-fix + S5-fix2 + S5-fix3 passed on review 2026-12-04 (resolve 200 / second 409 / parallel one wins, won dispute no longer flagged, missed days caught up on start and nightly with a 14-day look-back, today refused, failed day retried; live admin bell not exercised end-to-end, test-covered). `payment.reconciliation_issue` + `succeeded_at` (`20261216100000_stripe_s5`), `balanceTransactions.list` + `accounts.update` wrapper, pure `reconcileStripeDay` + shared `applyCaptureFeeBackfill`, `stripe-reconcile` nightly job (02:30 UTC) + `stripe:reconcile` CLI, processor issue upserts, `payment:reconcile` permission, `GET/POST admin/v1/payments/reconciliation-issues`, Admin `Payments -> Reconciliation` page + bell link, and S4-fix2 leftovers L-1 + L-2. |
| Crowdsourced split-pay escrow ledger (multi-party settlement) | Flagged gap | `13` section 13.1 / `38` section 3.1 | **Tension with Q4**. |
| Trade-in credit deduction + contingent pre-auth hold | Flagged gap | `13` section 13.2 / `38` section 3.4 | **Hold — Q39** (instant-swap mechanic). |
| Automated price-drop-protection wallet credit ledger | Flagged gap | `13` section 13.3 / `38` section 3.6 | **Hold — Q40** (anti-gaming design missing). |
| Community pickup-point manager commission ledger | Flagged gap | `13` section 13.4 / `38` section 3.3 | **Hold — Q37**. |
| DDP landed-cost / cross-docking / trade-in / price-drop checkout flags | Flagged gap | `12` section 12 | Same 4 items as above, listed from the checkout side too. |

## 14 — Caching

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Caching strategy design (layers, TTLs, invalidation, stampede protection) | Shipped (partial) | `14` | Storefront uses Next revalidate times and tags. No event-driven invalidation or Redis read models found. |

## 15 — Realtime & notifications

Batches 16a (schema, migration `20261130100000_realtime_notifications_prefs_templates`, contracts, seed), 16b (Socket.IO gateway with Redis adapter, `/buyer`, `/seller`, `/admin`, `/catalog` namespaces & live bell/PDP hooks), 16c (preferences API, template versioning CMS API, BullMQ `notification-dispatch` worker, Web Push VAPID, `SandboxSmsProvider`), and 16d (Storefront/Seller preferences & push opt-in UI, Admin Template CMS UI) are built.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Realtime Gateway (Socket.IO, namespaces/rooms, event projection) | Shipped | `15` section 1 | Batch 16b + Batch 4: `@socket.io/redis-adapter`, `/buyer`, `/seller`, `/admin`, `/catalog` namespaces, outbox `live-event-publisher`, debounced PDP/order live sync, localized admin bell alerts. Passed on review 2026-11-27: buyer order page, PDP stock, admin bell. |
| Notification Service (multi-channel, preferences, templates, delivery tracking) | Shipped (partial) | `15` section 2 | Batches 16a–16d + Batch 5 + Batch 6 + Batch 7: `notification_pref` (audience-filtered, locked transactional email), `notification_template` (v1 seeded, partial unique active index + 409 conflict handling, test-send to own email @ 10/hr/staff), `notification_delivery` idempotency, quiet-hours delayed BullMQ deferral, `QueueName.NOTIFICATION_DISPATCH`, `safeParse` list skipping, and real VAPID Web Push (`sw.js`, 6 buyer/seller events, takeover/logout revoke). Passed on review 2026-11-27: in-app, email with case templates, preferences, template CMS and test send. Web Push in the browser and quiet hours: built, review pending. |
| Transactional mail via BullMQ (`mail.send` queue) | Shipped | `15` / `31` section 8 | Includes order confirmation, lifecycle emails, and template test-send. HTML version of every email in the redesign look built 2026-12-28 (`54` SR-P14), review check open. |

## 16 — Security

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Argon2id passwords, rate-limit+lockout, JWT+rotating-refresh, reuse detection | Shipped | `16` section 1 | |
| Mandatory staff TOTP MFA + recovery codes | Shipped | `16` section 1 | |
| Central `authorize()` + object-level IDOR checks + 404-not-403 | Shipped | `16` section 2 | |
| `helmet()` security headers on `apps/api` | Shipped | `16` section 3 | Nonce-based CSP for HTML apps not yet needed (no HTML-serving app live). |
| Step-up MFA for high-risk mutations | Flagged gap | `16` section 11.1 | Also listed under `03`. |
| Automated GDPR data portability & erasure pipeline | Shipped (partial) | `16` section 11.2 | Erasure is shipped (`43` BM3: admin anonymize, self-serve deletion). Data export for the buyer is not built. |
| Buyer social OAuth & optional buyer MFA | Flagged gap | `16` section 11.3 | Also listed under `03`. |
| Marketplace-plane account lockout mechanism | Flagged gap | `16` section Account-status table | No lockout exists for buyer/seller plane at all yet (staff-only today). |
| Password-reset `locked`-status edge case | Open decision | `16` section Password-reset table | Latent — nothing sets `status='locked'` yet, so not urgent, but undecided. |

## 17/18/19/20 — Infra, observability, testing, NFRs

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| CI/CD pipeline (lint/typecheck/test/build, preview envs, staged rollout) | Shipped (partial) | `17` section 7 | Core pipeline running; canary/progressive-delivery and full staging/prod promotion flow not yet exercised (no prod environment yet). |
| OpenTelemetry + Pino structured logging + Sentry | Shipped (partial) | `18` | Logger/correlation-id wiring in place per `AGENTS.md`; full dashboard/SLO/alert set not yet built (no production traffic). |
| Outbox relay (poll-based, 4 schemas, adaptive cadence) | Shipped | `31` section 4 | Shipped 2026-11-11 with 4 schemas; now 6 (`cart`, `orders` added). |
| k6/Artillery load & stress testing (steady/flash-sale/soak scenarios) | Planned, unscheduled | `19` section 7 | No load test has been run. Cart, checkout and search can be tested now. |
| Stress-test targets: audit-write-on-request-path, Buy-Box advisory-lock contention, bulk-import worker backpressure | Planned, unscheduled | `19` section 7 | Added this session — tied to real code that now exists (audit `await` pattern, `pg_advisory_xact_lock`, `bulk-import-queue.service.ts`). |
| Mutation testing (Stryker) on money modules | Planned, unscheduled | `19` section 6 | Stryker is not set up. Money modules exist now (checkout, shipping price, commission); mutations are run by hand in verification. |
| Chaos/resilience testing (Toxiproxy, pod-kill, injected saga failure) | Planned, unscheduled | `19` section 1 | |
| DR: PITR backups, monthly restore drill, documented RTO/RPO | Planned, unscheduled | `20` section 4 | No production data to protect yet. |

## 21 — Roadmap

Roadmap phases themselves aren't features; see the per-domain rows above for
what's actually in each phase. One structural note:

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| "Phase 5 — Social, Immersive & AI-Driven Commerce" | Planned, unscheduled | `21` | Umbrella phase pointing at `36`/`37`/`38` — see those sections below for the individual capabilities and their holds. |

## 22 — Open decisions (Q1–Q41) not already resolved elsewhere above

| Feature / Decision | Status | Plan doc | Note |
|---|---|---|---|
| Launch country/region | Decided | `22` Q1 | USA, USD (2026-11-18). |
| Payment provider choice | Decided | `22` Q2 | Stripe Connect; integration planned in `44`. |
| Guest checkout policy | Decided | `22` Q4 | No true guest checkout: guests build a cart, sign-in or sign-up at checkout. |
| Variant count cap per product | Open decision | `22` Q27 | Leaning: warn at 100, block at 500. |
| Product activation completeness gate (photo and priced offer required before `active`) | Decided | `22` Q36 | 2026-12-29: at least one photo and one seller offer with a price; stock may be 0. Not built yet (`21` order of work, step 3). Open: products already live without these. |
| Dropshipping policy (supplier ships straight to the buyer) | Decided | `22` Q41 | 2026-12-29: allowed with rules, the seller is fully responsible. Goes into the seller agreement; no new code. |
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
| Category tree (ltree, drag-reorder, breadcrumbs, soft-delete+restore) | Shipped | `26` section 15 | |
| Brand management + alias + merge tool + restricted-brand flag | Shipped | `26` section 11 | |
| Option types & values (swatch/select/text/number/bool, deprecation) | Shipped | `26` section 12 | |
| Value sets (managed value lists scoped to one option type) | Shipped | `26` section 13 | |
| Category-option mapping (required/optional/not-applicable, variant-axis flag) | Shipped | `26` section 14 | |
| Product base entity + options + variant matrix generation | Shipped | `26` section 10 Groups 1–3 | |
| Media gallery (image/video, variant-option tagging, poster/alt text) | Shipped | `26` section 10 Group 4 | |
| Offers, multi-warehouse stock, Buy-Box management (admin side) | Shipped | `26` section 10 Group 5 | |
| Seller-proposed Option Values / Option Types (admin-gated) | Shipped | `26` section 1.1 / `22` Q26,Q34 | Decided and built. Normalization mechanism (free-text+dictionary vs curated palette) still open under Q26. |

## 27 — Merchandising & ranking

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Event capture pipeline (impressions/clicks/ATC/search/dwell) | Planned, unscheduled | `27` section 3 | Storefront exists; no capture built. **Before launch: `21` Phase 2b #6.** |
| Candidate generators: `best_sellers_*`, `trending_now`, `top_rated`, `new_arrivals`, `deals`, `explore_tail`, `curated` | Shipped (partial) | `27` section 4 | API rails for new arrivals, deals and trending exist (simple search-based). The rest is planned. |
| `for_you`, `because_you_viewed_X`, `buy_again`, `category_you_browsed` | Planned, unscheduled | `27` section 4 | P3 — needs order/affinity data. |
| `trending_near_you` (regional/nearby-buyer social proof) | Planned, unscheduled | `27` section 4 | Added this session; P3, needs order shipping-region data. |
| `sponsored` (paid placement slots) | Deferred | `27` section 4 / `00` section 5 | Tied to the deferred "seller ad platform." |
| Scoring/blend layer (rails, de-dup, diversity caps, exploration) | Planned, unscheduled | `27` section 5–6 | |
| "Also viewed" / "also bought" / "related" / "more from seller" (PDP) | Shipped | `52` RC0–RC5 | RC0 built and checked on review 2026-12-23 (view, search and rail capture with `sn_vid`, "Personalised suggestions" switch, "Clear my history", 180-day retention); fix RC-T48 (view source) checked on review. RC1 built and checked on review 2026-12-23 (hourly lists, nightly pairs, similar products). RC2 built and checked on review 2026-12-23 (rails and compare API, home Trending from units sold); fix RC-T66 checked on review. RC3 built and checked on review 2026-12-23 (storefront rails, compare table, cart, confirmation, empty states, category and search pages); fix RC-T75 checked on review. RC4 built and checked on review 2026-12-23 (home personal rails, Orders "Buy again"). RC5 built and checked on review 2026-12-23 (admin Suggestions page, job runs); fix RC-T88 (lookup step labels) checked on review. Shipped 2026-12-23. Open by hand: `Manual_UI_tests.txt` section 31 (T645, T658, T659 "Recently viewed" 7, T660 empty-job issue) and the partly checked rows in `41` R17. Plan written 2026-12-23 with owner decisions RC-D1..8 (14 rails and places incl. bought together, also viewed, recently viewed, more from seller, compare, best sellers in category, buy again, deals for you, new in your categories, popular near you, search also bought, empty states; first-party view tracking with a switch; trending by units sold; staff switches and hide). Proposals RC-P1..16 accepted 2026-12-23. **Before launch: `21` Phase 2b #6.** |

## 29 — Cart/listing change alerts

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Cart/wishlist baseline-snapshot drift detection (price/stock/status changes) | Shipped (partial) | `29` | Cart part built. Wishlist part waits for the wishlist. |
| "Show once" alert acknowledgement model | Shipped | `29` section 4 | Acknowledge one or all alerts. |

## 30 — Reporting & analytics

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Daily rollup tables (sales, products, platform and seller money, operations) with backfill and rebuild command | Shipped | `30` RP-D2, RP-D3 / RP0–RP1 | Paid date and refund date (RP-D2); UTC days; every 15 minutes (`report-rollup` + `report:rebuild` CLI). Built 2026-12-09. |
| Final days + ledger check (`report_ledger_mismatch` issue) | Shipped | `30` RP-T4 / RP1 | Day final when 2+ days old and equal to the ledger; mismatch raises/resolves `report_ledger_mismatch`. Built 2026-12-09. |
| Seller reports: dashboard tiles, Reports page (Sales, Products, Money), CSV | Shipped | `30` RP-D1 / RP2 | Previous period and last-year deltas, `@shopnetic/ui` charts, CSV on click, closing balances. Built 2026-12-10. |
| Admin reports: dashboard, Reports page (Sales, Sellers, Categories, Products, Money), seller drill, CSV | Shipped | `30` RP-D1, RP-D4 / RP3 | Money tab, Commission, Platform net and all finance fields/columns need `report:finance:read` (checked live with a report:read-only role). Built 2026-12-10; RP3 + RP3-fix + RP3-fix2 passed on review 2026-12-10. |
| Admin operations report (onboarding, KYC, disputes, reports, late parcels; right-now counts) | Shipped | `30` RP-D1 / RP3 | Built 2026-12-10. |
| XLSX, async exports, scheduled email digests, traffic / funnel / cohorts | Planned, unscheduled | `30` sections 8, 9 | XLSX and the weekly seller email are built in `53` SD4, traffic in SD3 (checked on review, scheduled runs open); async exports, funnel and cohorts are later phases. **Before launch: `21` Phase 2b #7.** |

## 31 — Background jobs & queues

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| BullMQ on Redis (`apps/api` producer / `apps/workers` consumer split) | Shipped | `31` section 2–3 | |
| Outbox → relay → queue → worker reliability chain | Shipped | `31` section 4 | Shipped 2026-11-11, with historical-baseline migration. |
| `mail.send` queue | Shipped | `31` section 8 | |
| `domain-events` queue + processor (strict no-mail policy) | Shipped | `31` section 4 | |
| `search.reindex` queue (on `apps/search-indexer`) | Shipped | `31` section 5 | Processor in `apps/search-indexer`, plus the sale-window sweeper in `apps/workers`. |
| `payout.execute` queue | Shipped | `31` section 5 | Built as the weekly payout run job in `apps/workers` (`45` P2), passed on review 2026-12-07. |
| Per-job idempotency key on `mail.send` | Flagged gap | `31` section 5 | Left open on purpose — a double-clicked "resend" isn't deduped. Low-stakes, not a blocker. |

## 33 — Tax & VAT engine

`TaxService` has a fake fixed-rate provider (default 8.25 %, dev and tests) and, since TX2 (2026-12-08), a Stripe Tax provider (`TAX_PROVIDER=stripe_tax`). Stripe Tax phase planned 2026-12-08 (`33` TX-D1–TX-D8, batches TX0–TX3); the earlier worldwide draft is Deferred (`33` section 8).

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Stripe Tax at checkout (one calculation per parcel, cached; block and retry when Stripe Tax fails) | Shipped | `33` section 3.3 / TX2 | Replaces the fake rate; US, every sales-tax state + DC registered in test mode. TX2 built 2026-12-08 and passed on review 2026-12-08 (B1–B5, D1–D4; D1 has no tax-line spinner, by design). |
| Tax codes per category with product override (admin), seller read-only | Shipped | `33` section 3.2 / TX1 | Stripe tax codes; default general goods. TX1 built 2026-12-08: admin picker in category and product edit, seller read-only line on offers and proposals. Passed on review 2026-12-08; Shipped. |
| Tax recorded in Stripe at capture / COD delivery, reversals on refund and lost chargeback, reconciliation | Shipped | `33` section 3.4 / TX3 | Reports stay in Stripe's dashboard (TX-D5). TX3 built 2026-12-08 and passed on review 2026-12-08 (pickup, cancel, COD, full refund, refused at the door, lost chargeback, Stripe down + recovery): minute sweep + `tax-record` job, full / lines-only / shipping reversals, `tax_not_recorded` issues, admin order tax block. |
| Tax-exempt buyers marked by admin | Shipped | `33` section 3.5 / TX1 | Reason + optional end date, `buyer:tax`, audited. TX1 built 2026-12-08: card on the admin buyer page; checkout use comes in TX2. Passed on review 2026-12-08; Shipped. |
| Tax nexus/jurisdiction rules, statutory-rate fallback matrix | Deferred | `33` section 8.3 | Not needed with Stripe Tax and block-on-failure (TX-D3). |
| Tax-inclusive vs exclusive display by storefront market | Deferred | `33` section 8.2 | US only at launch; for a later cross-border phase. |
| DDP landed-cost calculator + HS codes + customs clearance guarantee | Flagged gap | `33` section 6 / `38` section 3.2 | Clearance-guarantee sub-part is **Hold — Q38**. |

## 34 — Discount & promotion engine

C1 (percent/fixed codes) and C2 (free-shipping codes) are verified on review; C3 (automatic spend tiers) is verified on review; C4 (buy X, get Y) is verified on review; C5 (seller volume prices) is verified on review; C6a (loyalty points) and C6b (check-in and expiry) are verified on review (`34` section 12).

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Coupon/campaign data model + stackability waterfall + percent/fixed codes | Shipped | `34` section 7 | Verified on review (C1). C1a backend built: `promotion` schema, percent & fixed codes (`platform`/`seller`/`co_funded`), claims/redemption, ledger `promotion_expense`, cancel reversal. UI in C1b. |
| Platform vs seller coupon management UI | Shipped | `34` section 5 | Verified on review (C1). C1b built: Admin `/coupons`, Seller `/coupons` + co-funded offers, Storefront checkout promo codes, public PDP/Shop badges, order/email/ledger discounts. |
| Free-shipping codes (platform + seller, own slot, cap per parcel) | Shipped | `34` section 8 | Verified on review (C2). Threshold "free over $X" now on items after discounts (CP-D19); ledger shipping discount lines incl. buyer_refused seller rule. |
| Automatic spend tiers (platform + seller, 1–5 fixed steps, nudges & stacking) | Shipped | `34` section 9 | Verified on review (C3). `promotion.spend_tier` / `step` / `use`, Step 0a/0b evaluation before codes, cart nudges + progressbar, PDP/Shop badges, Admin & Seller `/spend-tiers`, `409 PROMOTION_CHANGED` budget lock & cancel reversal. C3-fix applied (session sync, order/email discount split, local datetime-local, L1/L4/L5). |
| Buy X, get Y deals (platform + seller, automatic, nudges & stacking) | Shipped | `34` section 10 | Verified on review (C4). `promotion.bogo_deal` / `bogo_deal_product` / `bogo_deal_use`, step −1 evaluation before tiers and codes, cart nudges and FREE lines, PDP/Shop badges, Admin & Seller `/bogo-deals`, `409 PROMOTION_CHANGED` lock, cancel reversal. |
| Seller volume prices (% per quantity break, all variants together) | Shipped | `34` section 11 | Verified on review (C5). `promotion.volume_price` / `volume_price_step`, `volume_bps` on checkout and order lines, price before deals/tiers/codes (lower of sale and volume), cart nudge and line note, PDP table, search/shop badge, Seller `/volume-prices` (soft delete + undo), Admin `/volume-prices` (pause). |
| Loyalty points (earn on delivery, use at checkout, give back, admin adjust) | Shipped | `34` section 12 | Verified on review (C6a). `promotion.points_account` / `points_entry` / `points_allocation`, `points_liability` ledger account, checkout "Use points", `/account/points`, Admin `/points`, `points:adjust`. |
| Daily check-in streaks and points expiry | Shipped | `34` section 12 | Verified on review (C6b). `promotion.points_checkin`, nightly `points-expiry` job, 14-day email `buyer.points_expiring`, check-in card and expiring lines. |
| Spin-the-wheel vouchers (gamification) | Planned, unscheduled | `34` section 3 | |
| Automated price-drop-protection engine (promotion-side) | Flagged gap | `34` section 6.1 / `38` section 3.6 | Same **Hold — Q40** as the payments/checkout-side rows. |
| Community group-buy tiered bulk discounts | Flagged gap | `34` section 6.2 / `38` section 3.3 | **Hold — Q37**. |

## 35 — Reviews, ratings, Q&A, disputes

Batches 15a (schema, migration `20261129100000_review_disputes`, contracts, events), 15b (verified reviews, photos, helpful votes, rating sync, PDP/Order UI, Admin moderation queue), 15c (seller public replies, community Q&A on PDP & Seller Portal), and 15d (fraud reporting, A-to-Z disputes, escrow freeze, 72h SLA auto-refund sweeper) are built.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Verified-purchase product reviews + media + helpful voting + seller reply | Built, review pending | `35` section 2–3 | Batches 15a–15c: verified buyer gating, 4-photo upload, auto-screening, rating/Meili sync, JSON-LD, Admin queue, Seller reply. 2026-11-26: buyer writes fixed (BFF body), hidden stays hidden on edit, reply only by the selling seller. |
| Community Q&A (ask/answer, verified-owner/seller/staff attribution) | Built, review pending | `35` section 3 | Batch 15c: PDP Q&A + Seller Portal `/reviews` Q&A tab. |
| Fraud/counterfeit/misinformation reporting channel | Built, review pending | `35` section 3 | Batch 15d + Batch 7: PDP & review reporting, Admin `/disputes` reports queue (suppresses targeted seller's offers only, buy box recalc, contracts-parsed responses, 422 field errors). Passed on review 2026-11-27: report, buy-box seller saved and pre-filled, 422 fields, live admin alert. The suppress action has not yet been run there. |
| A-to-Z dispute case management (escrow freeze, 72h SLA, adjudication) | Built, review pending | `35` section 3–4 | Batch 15d: buyer dispute modal, seller evidence response, escrow freeze, 72h SLA sweeper, Admin adjudication console. 2026-11-26: delivered card parcels in the escrow window only; unrefundable SLA cases go to an admin. |

## 36 — Social, immersive & advanced commerce

Entire domain is **Planned, unscheduled**, flagged with a standing ops-burden
caution (`22` R1) against the project's lean-stack, modular-monolith-first
stance — weigh before scheduling, independent of phase placement.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| In-stream live shopping + pinned Instant-Buy overlay | Planned, unscheduled | `36` section 1 | |
| Shoppable vertical video feed + interactive hotspots | Planned, unscheduled | `36` section 1 | |
| 3D model viewer (`<model-viewer>`) + AR "View in Your Room" + virtual try-on | Planned, unscheduled | `36` section 1 | |
| Collaborative group carts ("Cart Splits") — registered-user version | Planned, unscheduled | `36` section 1,4 | Distinct from the *public-link* guest version held under Q4 (`38` section 3.1). |
| Smart Re-Order Subscriptions | Planned, unscheduled | `36` section 1,4 | Conflicts at face value with `00`'s "no subscriptions" deferral — flagged, not yet reconciled. |

## 37 — AI & ML layer

Entire domain is **Planned, unscheduled**, same `22` R1 ops-burden caution as `36`.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Conversational "Personal Shopper" assistant (RAG, grounded retrieval) | Planned, unscheduled | `37` section 1,4 | |
| "Snap & Find" multimodal visual search (`pgvector`/Qdrant embeddings) | Planned, unscheduled | `37` section 2 | |
| "Shop the Look" automated hotspot tagging | Planned, unscheduled | `37` section 1 | |
| AI product description generator + background removal | Planned, unscheduled | `37` section 1 | |
| AI size & fit predictor | Planned, unscheduled | `37` section 1,4 | |
| Automated content moderation (toxicity/counterfeit-term/prohibited-item) | Planned, unscheduled | `37` section 1,4 | |
| AI customer-support triage + seller demand forecasting + dynamic Buy-Box pricing advice | Planned, unscheduled | `37` section 1 | |
| Instant AI trade-in diagnostics & checkout appraisal engine | Flagged gap | `37` section 6 / `38` section 3.4 | Same **Hold — Q39** as elsewhere. |

## 38 — Future commerce differentiators

All 7 are **Planned, unscheduled**, and 4 of the 7 are additionally **on hold**
pending the open decisions in `22` — listed once here as the canonical row,
cross-referenced from `04`/`05`/`06`/`12`/`13`/`34`/`36`/`37` above rather than
duplicated in full.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| 1. Crowdsourced group carts & split-pay public links | Planned, unscheduled (tension w/ Q4) | `38` section 3.1 | Needs unauthenticated guest payers — conflicts with Q4's lean toward required accounts. |
| 2. DDP landed-cost calculator & customs insurance | Planned, unscheduled (partial HOLD — Q38) | `38` section 3.2 | Calculator itself fine to plan; "Customs Clearance Guarantee" sub-feature held. |
| 3. Neighborhood drop-points & community group buys | HOLD — Q37 | `38` section 3.3 | Platform-operated physical logistics; contradicts self-fulfil launch assumption. |
| 4. Instant AI-verified trade-in at checkout | HOLD — Q39 | `38` section 3.4 | Instant-swap mechanic specifically; appraisal concept alone may survive on a mail-in model. |
| 5. Central consolidation hub / cross-docking | HOLD — Q37 | `38` section 3.5 | Same physical-logistics objection as #3. |
| 6. Automated price drop protection | HOLD — Q40 | `38` section 3.6 | No anti-gaming design; exploitable as specced. |
| 7. Factory-to-doorline provenance badges | Planned, unscheduled | `38` section 3.7 | No hold — the one differentiator with no open-decision blocker. |

## 39 — Shipping & delivery rate engine

New doc, added 2026-11-13 to fill a gap `12`/`00` had assumed was already specced. Distinct from
`38` section 3.2's DDP/customs layer, which builds on top of this rather than replacing it.

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Seller-defined shipping zones (country-code sets, priority-ranked) | Shipped | `50` SH1 / `39` section 2 | Platform zones by state and ZIP (`50` SH-P1), not seller zones. SH1, passed on review 2026-12-17. |
| Platform shipping price: admin screen, API, audit event | Shipped | `42` OL-1b / `06` group 7 | `/settings/shipping`, `shipping:manage`. Replaced by the zones screen in `50` SH1. |
| Flat / weight-tier / price-threshold rate rules | Shipped (partial) | `39` section 3,4 | Flat rate and free-over threshold built, platform-wide. No weight tiers. |
| Per-sub-order shipping calculation (multi-seller cart split) | Shipped | `39` section 2,4 | Calculated per parcel, from the address's zone since `50` SH1. |
| Immutable shipping quote snapshot on order placement | Shipped | `39` section 2,3 | Shipping amount is saved on the sub-order; zone, weight and days too since `50` SH1. |
| Free-shipping / promo zeroing (struck-through original fee) | Shipped | `39` section 2,5 | Free-over threshold and free-shipping codes with the old fee struck through (`34` C2), passed on review 2026-11-30. |
| Live carrier-rate API integration (FedEx/UPS/DHL-style) | Shipped | `50` SH4–SH6 / `39` section 6 | Owner 2026-12-16: carrier next to own staff, as part 2: labels, tracking, returns. SH4a and SH4b passed on review 2026-12-18. SH5a with SH5a-fix passed on review 2026-12-18. SH6a (carrier returns, backend) passed on review 2026-12-21; SH6b (return screens, costs by zone) passed on review 2026-12-21. Shipped 2026-12-21 (test mode; live key not switched on). SH5b passed on review 2026-12-21: buyer, seller and admin order tracking lists + `trackingUrl`, admin `attentionReason` filter + `Mark as checked` + `Lost by carrier` UI, `seller.carrier_no_scan` & `seller.carrier_problem` notices, manual tests T552–T569. |

## 42 — Order lifecycle, delivery, COD and ledger

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| OL-1a Statuses, state rules, parcel/capture/refund tables, commission snapshot, auto-accept at placement | Shipped | `42` | The seller's auto-accept switch came with OL-3. |
| OL-1b Platform shipping price | Shipped | `42` | Verified on 2026-11-25 (27c2d14). |
| OL-2a Ledger schema and service | Shipped | `42` section 9 | |
| OL-2b Capture, void, refund, settle sweeper | Shipped | `42` section 9 | |
| OL-3 Seller orders: list, confirm, pack, cancel, auto-accept | Shipped | `42` section 9 | |
| OL-4a Delivery role, take, give back, pickup with capture (type or scan), parcel label | Shipped | `42` section 9 | |
| OL-4b Attempts, deliver with code, return, received back, admin reassign | Shipped | `42` section 9 | |
| OL-5 Buyer statuses, timeline, delivery code, cancel, emails | Shipped | `42` section 9 | |
| OL-6 Cash on delivery, cash hand-in, blocked buyers | Shipped | `42` section 9 | |
| OL-7a Admin orders, cancel, send back, flag checked, old-orders script | Shipped | `42` section 9 | |
| OL-7b Deadline sweeper, reminders, daily overdue mail | Shipped | `42` section 9 | Batch 7: `&list=all` mail links, `(auth_expires_at, id)` pickup sort, shared `returnCommittedStock`. Passed on review 2026-11-27: late label, ship-by reminders once, Waiting for pickup sort. Overdue list had no rows on review. |
| OL-8 Bell and notifications | Shipped | `42` section 9 | Passed on review 2026-11-27: in-app rows written, seller count shown, admin bell live. Read-clears and 99+ in the manual tests. |
| OL-9 Seller balance, escrow release, admin ledger view | Shipped | `42` section 9 | Admin ledger passed on review 2026-11-27; seller balance and escrow release passed 2026-12-07 with `45`. |
| OL-10 Resiliency sweep, docs, manual tests | Shipped | `42` section 9 | |

---

## 46 — Invoices, credit notes and packing slips

Planned 2026-12-08 (`46` INV-D1–INV-D12, batches INV1–INV3). All batches passed on review; Shipped 2026-12-09 (Stripe test mode).

| Feature | Status | Plan doc | Note |
|---|---|---|---|
| Seller business address (onboarding, shop settings, admin seller page) | Shipped | `46` INV-D11 / INV1 | Seller of record address on invoices; default warehouse used while empty. INV1 built 2026-12-08; passed on review and Shipped 2026-12-09. |
| Invoice PDF per parcel at the paid moment, gap-free yearly numbering | Shipped | `46` INV-D1–D6 / INV1–INV3 | Seller of record, facilitator tax line, stored in the private bucket, never changed. INV1, INV2a (+fix), INV2b, INV3 (+fix, fix2) passed on review; Shipped 2026-12-09. |
| Credit note per refund (full, refused at the door) | Shipped | `46` INV-D9 / INV2–INV3 | No credit note for a lost chargeback. INV2a, INV2b & INV3 passed on review; Shipped 2026-12-09. |
| Invoice and credit note downloads (buyer, seller, admin) and email attachments | Shipped | `46` INV-D7 / INV2–INV3 | Attached to picked up / delivered / refunded emails (INV2b) and downloadable via signed URLs from buyer / seller / admin order pages (INV3, 2026-12-09). Older parcels get documents from the INV2a sweep (INV-D10). Passed on review; Shipped 2026-12-09. |
| Packing slip on demand (seller, admin), no prices | Shipped | `46` INV-D12 / INV3 | Made on click (`packingSlipPdf`, confirmed+ parcels), not stored; parcel code shown once packed (INV3-fix). Passed on review; Shipped 2026-12-09. |

---

## Changelog

- 2026-12-29 — `03`: forgot, reset and change password for buyers and sellers built (RV-4), review check open. No row of its own; Done unchanged at 136/245.
- 2026-12-29 — Q36 (incomplete products) and Q41 (dropshipping) Open decision → Decided. Decision rows are not counted; Done unchanged at 136/245.
- 2026-12-28 — `54` SRL (23 points of the old storefront brought back) built behind the redesign switch, checked on review in Chrome. No status changes; Done unchanged at 136/245.
- 2026-12-28 — `54` SR-P12 seller tile preview built, review check open. No status changes; Done unchanged at 136/245.
- 2026-12-28 — `54` SR-T3 staff field for the department colour built, review check open. No status changes; Done unchanged at 136/245.
- 2026-12-28 — `54` SRS (size tables per category and brand, fit votes in reviews) built behind the redesign switch, review check open. No status changes; Done unchanged at 136/245.
- 2026-12-28 — `54` SR-T10 (campaign panel on home) built behind the redesign switch, review check open. No status changes; Done unchanged at 136/245.
- 2026-12-25 — `53` Seller depth SD6 (team pages, member notices) built, review check open: both sub-account rows Building → Built, review pending (Building 5 → 3, Built, review pending 6 → 8). Done unchanged at 136/245 = 55.5 % (launch 59.1 %).
- 2026-12-25 — `53` Seller depth SD3 (traffic report) built, review check open. No status changes; Done unchanged at 136/245 = 55.5 % (launch 59.1 %).
- 2026-12-25 — `53` SD3, SD4 and SD5 checked on review (a few rows open, see `53`). No status changes; Done unchanged at 136/245.
- 2026-12-25 — `53` Seller depth SD5 (team backend) built, review check open: sub-account rows Flagged gap → Building and Planned, unscheduled → Building (Flagged gap 29 → 28, Planned, unscheduled 38 → 37, Building 3 → 5). Done unchanged at 136/245 = 55.5 % (launch 59.1 %).
- 2026-12-25 — `53` Seller depth SD4 (weekly email, Excel downloads) built, review check open. No status changes; Done unchanged at 136/245.
- 2026-12-24 — `53` Seller depth SD1 built: enforcement ladder row Planned, unscheduled → Building (Planned, unscheduled 40 → 39, Building 1 → 2). Done unchanged at 136/245 = 55.5 % (launch 59.1 %).
- 2026-12-24 — `53` Seller depth SD0 built: health metrics row Flagged gap → Building (Flagged gap 30 → 29, Building 0 → 1). Done unchanged at 136/245 = 55.5 % (launch 59.1 %).
- 2026-12-23 — `52` Recommendations v1 Shipped: Building → Shipped (Building 1 → 0, Shipped 135 → 136). Done 136/245 = 55.5 % (launch 59.1 %). RC0–RC5 and fixes RC-T48, RC-T66, RC-T75, RC-T81, RC-T88 checked on review; by-hand rows in `Manual_UI_tests.txt` section 31.
- 2026-12-23 — `52` RC0 built: recommendations Planned, scheduled → Building (1 → 0, Building 0 → 1). Done unchanged 135/245 = 55.1 % (launch 58.7 %).
- 2026-12-23 — `52` Recommendations v1 planned: Planned, unscheduled → Planned, scheduled (41 → 40, 0 → 1). Done unchanged 135/245 = 55.1 % (launch 58.7 %).
- 2026-12-23 — `51` Digital goods Shipped (test mode): Building → Shipped (Building 1 → 0, Shipped 134 → 135). Done 135/245 = 55.1 % (launch 58.7 %). Last checks on review: D5 chargeback, F1–F3, C rows, offline message, all-digital orders read "Ready" on the order page, orders list and account card. E2 by hand stays in `Manual_UI_tests.txt` T593.
- 2026-12-22 — `51` DG5c checked on review; DG-T61 (ledger check counts wallet money, also fixes the open 14 Dec mismatch of `30`/`47`) and the product page fix checked on review; D3, D4, D9, F5 passed; manual tests added (`Manual_UI_tests.txt` section 30, `41` R16). Row note only, stays Building, 134/245 unchanged.
- 2026-12-22 — `51` DG5c built (reports fix and re-test): row note only, stays Building, 134/245 unchanged.
- 2026-12-22 — `51` DG5b built (storefront filter, badges, product page): row note only, stays Building, 134/245 unchanged.
- 2026-12-22 — `51` DG5a built (staff digital sales): row note only, stays Building, 134/245 unchanged.
- 2026-12-22 — `51` DG3 + DG4 buyer path checked on review: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG4 built: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG3 built: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG2 fixes checked on review, DG2 done: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG2 checked on review, fixes built: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG2 built: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG1 checked on review: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG1 built: row note only, stays Building. Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-22 — `51` DG0 built: digital goods Planned, scheduled → Building (1 → 0, Building 0 → 1). Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-21 — `51` Digital goods planned: Planned, unscheduled → Planned, scheduled (42 → 41, 0 → 1). Done unchanged 134/245 = 54.7 % (launch 58.3 %).
- 2026-12-21 — `50` Shipping Shipped (SH0 to SH6): config tables and carrier integration Building → Shipped (Building 2 → 0). Done 132 → 134/245 = 54.7 % (launch 134/230 = 58.3 %).
- 2026-12-21 — `50` SH6b checked on review: carrier row text only (stays Building until the two display fixes are looked at). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-21 — `50` SH6b built (carrier return screens, live return page, shipping costs by zone): carrier row text only (stays Building until it passes on review). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-21 — `50` SH6a built and passed on review (backend): carrier row text only (stays Building until SH6b). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-21 — `50` SH5b passed on review: carrier row text only (stays Building until SH6). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-18 — `50` SH5b built: carrier tracking UIs, `attentionReason` filter & `Mark as checked`, `Lost by carrier` UI, carrier notices, manual tests T552–T559 (stays Building until SH6). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-18 — `50` SH5a with SH5a-fix passed on review: carrier row text only (stays Building until SH5b + SH6). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-18 — `50` SH5a built: carrier integration status text updated (stays Building until SH5b + SH6). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-18 — `50` SH4a and SH4b passed on review; SH5 planned: status text of the config tables and carrier rows only; both stay Building until SH6. Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-18 — `50` SH4b built: status text of the config tables and carrier rows only; both stay Building. Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-17 — `50` SH4a steps 4 to 6 built: status text of the config tables and carrier rows only; both stay Building. Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-17 — `50` SH4a steps 1 to 3 built: carrier integration Planned, scheduled → Building (Building 1 → 2, Planned, scheduled 1 → 0). Done unchanged 132/245 = 53.9 % (launch 57.4 %).
- 2026-12-17 — `50` SH0 to SH3 passed on review: zones Building → Shipped, seller fulfilment Shipped (partial) → Shipped (partial ship built). Done 130 → 132/245 = 53.9 % (launch 132/230 = 57.4 %). Config tables stay Building until the carrier (SH4).
- 2026-12-17 — `50` SH3 built (partial shipments: split, cancel, send back and refund per box). Review check pending. Done unchanged 130/245.
- 2026-12-16 — `50` SH2b built (box screens). Review check pending. Done unchanged 130/245.
- 2026-12-16 — `50` SH2a built (boxes: data, API, jobs; no screens). No row changes status before the screens. Done unchanged 130/245.
- 2026-12-16 — `50` SH1 built (zones for admin and buyers); rows stay Building until the review check. Done unchanged 130/245.
- 2026-12-16 — `50` SH0 built (tables and rules, nothing visible): zones and config tables Planned, scheduled → Building (3 → 1, Building 0 → 2). Done unchanged 130/245.
- 2026-12-16 — `50` Shipping planned: zones and config tables Planned, unscheduled → Planned, scheduled (44 → 42), carrier integration Deferred → Planned, scheduled (16 → 15). Done unchanged 130/245; launch scope 229 → 230 = 56.5 %.
- 2026-12-16 — Catch-up of rows that later phases had overtaken; no code change. To Shipped (8): order tracking, seller
  finance, checkout flow, place-order saga, escrow + ledger + payouts, `payout.execute`, promo zeroing, OL-9. To Shipped
  (partial) (5): seller sales reports, seller analytics, seller support, seller notifications, GDPR erasure. To Built,
  review pending (1): fraud report queue. Notes only: seller fulfilment, Idempotency-Key. Done 122 → 130/245 = 53.1 %
  (launch 130/229 = 56.8 %).
- 2026-12-16 — `49` Campaigns (CM0–CM4) Shipped after the review recheck: row Building → Shipped (1 → 0). Done 121 → 122/245 = 49.8 % (launch 122/229 = 53.3 %).
- 2026-12-16 — `49` Campaigns CM4 built (admin Slots, home hero, curated rails, category banner, search "Featured" row), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-16 — `49` Campaigns CM3b built (buyer "Remind me", landing refresh retry, `buyer.campaign_started` bell/push, admin & seller results + CSV), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-16 — `49` Campaigns CM3a built (banner upload, landing page, countdown, claimed %, price state), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-15 — `49` Campaigns CM2b built (shown prices, badges, buy box, search, notices and bells), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-15 — `49` Campaigns CM2a built (campaign price in cart, checkout and orders), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-15 — `49` Campaigns CM1 built (admin and seller screens, sweeper, notices), review pending: row stays Building. Done unchanged: 121/245 = 49.4 %.
- 2026-12-15 — `49` Campaigns started, CM0 foundation built: campaigns row Planned, unscheduled → Building (49 → 48; Building 0 → 1). Done unchanged: 121/245 = 49.4 %.
- 2026-12-15 — `48` Messaging (MS0–MS4) Shipped after the review recheck: row Built, review pending → Shipped (8 → 7). Done 120 → 121/245 = 49.4 % (launch 121/229 = 52.8 %).
- 2026-12-15 — `48` Messaging verified on review, issues fixed in main; status stays Built, review pending until the recheck. No count changes: 120/245.
- 2026-12-15 — `48` Messaging MS0–MS4 built: row Planned, scheduled → Built, review pending (7 → 8; Planned, scheduled 1 → 0). Nothing Shipped, Done unchanged: 120/245 = 49.0 %.
- 2026-12-14 — `47` cash-plus-wallet driver amount fixed (RT4 leftover) and passed on review (fed0417c). No status or count change.
- 2026-12-14 — `47` RT5 fixes passed on review; 4 recheck fixes made and passed on review (15ffe143): RT5 passed. No status or count change.
- 2026-12-11 — `47` RT0–RT2 checked on review; 7 fixes made in main (seller list path, code out of email, attempt gap, pool privacy, line tax, store layout, labels). No status change.
- 2026-12-11 — `49` Campaigns plan written (CM-D1–CM-D8, batches CM0–CM4); campaigns row points to it. No status or count changes.
- 2026-12-11 — `48` Messaging plan written (MS-D1–MS-D12, batches MS0–MS4); messaging row points to it. No status or count changes.
- 2026-12-11 — `47` RT3 built (return card refunds and their money); RMA row updated. Not shipped, so no count change.
- 2026-12-11 — `47` Returns plan written (RT-D1–RT-D13, batches RT0–RT5); RMA row points to it. No status or count changes until batches ship.
- 2026-12-11 — Owner set the Phase 2b order (`21`): returns, messaging, campaigns, shipping, digital goods, recommendations v1, seller depth, fraud. "Phase 2b #N" tags renumbered to match; no status changes.
- 2026-12-10 — `30` Reports Shipped (RP0–RP3 with RP2-fix, RP3-fix, RP3-fix2 all passed on review): 6 rows Built, review pending → Shipped (rollups, final days + ledger check, seller reports, admin reports, admin operations report, executive BI). `Built, review pending` 13 → 7. Shipped 119/245 = 48.6 %, launch 119/229 = 52.0 %.
- 2026-12-10 — `30` RP3 built (admin reports API, BFF export stream, admin dashboard & `/reports` page, seller inspect link): 3 rows Planned, scheduled → Built, review pending (`Built, review pending` 13, `Planned, scheduled` 0). Shipped unchanged (113/245 = 46.1 %, launch 113/229 = 49.3 %).

- 2026-12-10 — Owner moved 8 features into the launch scope (`21` Phase 2b): 19 rows tagged "Before launch: `21` Phase 2b #N"; digital goods Deferred → Planned, unscheduled; new row "Fraud rules engine, velocity checks, manual review hold" (Planned, unscheduled). Total 245; Done 113/245 = 46.1 % (launch 113/229 = 49.3 %).

- 2026-12-09 — `30` RP0 built (foundation: `@shopnetic/ui` charts, `report:finance:read`, `reports.ts` contracts, `report` schema tables + indexes, `report_ledger_mismatch` enum + label): daily rollup row Planned, scheduled → Building (`Building` 1, `Planned, scheduled` 5). Shipped unchanged (113/244 = 46.3 %, launch 113/227 = 49.8 %).

- 2026-12-09 — `30` reports planned (RP-D1–RP-D10, batches RP0–RP3): section 30 rows replaced by 5 Planned, scheduled rows + 1 Planned, unscheduled (later phases); executive BI row Flagged gap → Planned, scheduled. Total 244; Done 113/244 = 46.3 % (launch 113/227 = 49.8 %).
- 2026-12-09 — `46` INV3, INV3-fix, INV3-fix2 passed on review; invoices phase done: invoice, credit note, downloads/attachments and packing slip rows Built, review pending → Shipped (`Built, review pending` 7). Done 113/241 = 46.9 % (launch 113/224 = 50.4 %).
- 2026-12-09 — `46` INV3 built (download endpoints, Storefront/Seller/Admin order page documents + packing slip): invoice, credit note, downloads, and packing slip rows → `Built, review pending` (`Built, review pending` 11, `Building` 0, `Planned, scheduled` 0). Shipped unchanged, so Done stays 109/241 = 45.2 % (launch 109/224 = 48.7 %).
- 2026-12-09 — `46` INV2b built (email PDF attachments + 15m wait): downloads/attachments row Planned, scheduled → Building (`Building` 3, `Planned, scheduled` 1). Shipped unchanged, so Done stays 109/241 = 45.2 % (launch 109/224 = 48.7 %).
- 2026-12-09 — `46` INV2a-fix built: `document_not_issued` raises only after a job has run (`attemptsMade >= 1`); `document-issue` worker concurrency 1 for backlog ordering. Row statuses unchanged (`Building`); Done stays 109/241 = 45.2 % (launch 109/224 = 48.7 %).
- 2026-12-09 — `46` INV2a verified on review (pass); owner: the sweep is the backfill (INV-D10), downloads row note updated. No status change, Done stays 109/241.
- 2026-12-09 — `46` INV2a built (issuing invoices and credit notes): credit note row Planned, scheduled → Building; invoice row updated (stays Building). Shipped unchanged, so Done stays 109/241 = 45.2 % (launch 109/224 = 48.7 %).
- 2026-12-09 — `46` INV1 passed on review: business address row Built, review pending → Shipped. Done 109/241 = 45.2 % (launch 109/224 = 48.7 %).
- 2026-12-08 — `46` INV1 built: business address row Planned, scheduled → Built, review pending; invoice row → Building. Shipped unchanged, so Done stays 108/241 = 44.8 % (launch 108/224 = 48.2 %).
- 2026-12-08 — `46` invoices planned: 5 rows added as Planned, scheduled. Total 241; Done 108/241 = 44.8 % (launch 108/224 = 48.2 %).
- 2026-12-08 — `33` TX3 passed on review: 1 row Built, review pending → Shipped. Progress recounted (108/236 = 45.8 %, launch 108/219 = 49.3 %). The Stripe Tax phase (TX0–TX3) is complete.
- 2026-12-08 — `33` TX3 built (tax recorded in Stripe): 1 row Planned, scheduled → Built, review pending. Shipped unchanged, so Done stays 107/236 = 45.3 % (launch 107/219 = 48.9 %).
- 2026-12-08 — `33` TX2 passed on review: 1 row Built, review pending → Shipped. Progress recounted (107/236 = 45.3 %, launch 107/219 = 48.9 %).
- 2026-12-08 — `33` TX2 built (Stripe Tax at checkout): 1 row Planned, scheduled → Built, review pending. Shipped unchanged, so Done stays 106/236 = 44.9 % (launch 106/219 = 48.4 %).
- 2026-12-08 — `33` TX1 passed on review (UI Tests A1–A3, delay / fault / offline): 2 rows Built, review pending → Shipped. Recount: Done 106/236 = 44.9 % (launch 106/219 = 48.4 %).
- 2026-12-08 — `33` TX1 built (tax codes, exempt buyers, TX1 migration): 2 rows Planned, scheduled → Built, review pending. Shipped unchanged, so Done stays 104/236 = 44.1 % (launch 104/219 = 47.5 %).
- 2026-12-08 — `33` TX0 run on review: Stripe Tax active, 46 registrations, probe passed. No row change, no recount.
- 2026-12-08 — `33` TX0 built (Stripe Tax setup and probe scripts only); no feature row change, no recount.
- 2026-12-08 — `33` rewritten for Stripe Tax (TX-D1–TX-D8, batches TX0–TX3): 4 new Planned, scheduled rows (checkout quote, tax codes, record/reverse, exempt buyers; the Avalara/TaxJar row became the Stripe Tax checkout row); nexus/fallback matrix and inclusive display rows → Deferred. Progress recounted (104/236 = 44.1 %, launch 104/219 = 47.5 %).
- 2026-12-08 — `45`: P0–P5 all passed on review; "Automated payout & rolling reserves" row Shipped (was Planned; it had moved from Flagged gap on 2026-12-07 without a recount, so Flagged gap 35 → 34 now). Progress recounted (104/233 = 44.6 %, launch 104/218 = 47.7 %).
- 2026-12-08 — `45` P5 checked on review (D1, D2, E-tests pass). Row note only, no status change, no recount.
- 2026-12-07 — `45` P2 built (weekly run, webhooks, reconciliation, notifications). Row note only, no status change, no recount.
- 2026-12-07 — `45` P1 built (data, ledger, reserve job, permissions; no UI). Row note only, no status change, no recount.
- 2026-12-07 — `45` P0 probe run on review: transfers work (US and GB in test mode); PO-D2 changed to pay every Stripe-Ready seller. No row change, no recount.
- 2026-12-07 — `45` P5 built (monthly statements); row stays Planned, no Shipped change, no recount.
- 2026-12-07 — `45` P4 built (seller payout screens); row stays Planned, no Shipped change, no recount.
- 2026-12-07 — `45` P3 built (admin payout screens); row stays Planned, no Shipped change, no recount.
- 2026-12-07 — `45` P0 built (payout probe script only, no feature row change, no recount).
- 2026-12-07 — `45` created (payouts plan, PO-D1–PO-D12); "Automated payout & rolling reserves" Flagged gap → Planned. No Shipped change, no recount.
- 2026-12-07 — Notes on the two payment rows updated after `44` S1–S5 shipped; Stripe manual tests added (`41` R12, `Manual_UI_tests.txt` section 14). No status change, no recount.
- 2026-12-04 — `44`: S5 + S5-fix + S5-fix2 + S5-fix3 passed on review (reconciliation runs, resolve, won-dispute rule, missed-day catch-up, today refused); S5 row Shipped; Progress recounted (103/233 = 44.2 %, launch 103/218 = 47.2 %). The live admin bell for reconciliation is still to be seen end-to-end (Stripe CLI was on another sandbox).
- 2026-12-04 — `44`: S5-fix3 applied (M1 refuse `day >= today (UTC)` in `runStripeReconcile` & CLI, L1 14-day look-back window bounded by `firstOk`, L2 log failed day & throw after catch-up loop for BullMQ retry); S5 row stays "Built, review pending".
- 2026-12-04 — `44`: S5-fix2 applied (M1 shared `emitAdminBell` onto `REALTIME_GATEWAY_CHANNEL`, M2 `payment.reconciliation_run` + `runStripeReconcileCatchup` on schedule & startup capped at 7 days/run + atomic day claim, L1 `upsertReconciliationIssue` shared via `@shopnetic/payments`); S5 row stays "Built, review pending".
- 2026-12-04 — `44`: S5-fix applied (H1 `updated_at` ms-truncation + `SELECT ... FOR UPDATE` & `resolvedAt: null` write guard, M1 won-dispute reversal `matchDisputeAdjustment`, L1 `ourRefKind` label, L2 `updateAccountCardPayments` idempotency retry, L3 in-tx `audit_event` write, L4 `30_000` ms reconcile tx timeout); S5 row stays "Built, review pending".
- 2026-12-03 — `44`: S5 built (nightly `stripe-reconcile` job + `stripe:reconcile` CLI, `payment.reconciliation_issue` + `succeeded_at`, pure matcher + midnight fallbacks + shared `applyCaptureFeeBackfill`, `payment:reconcile` permission, Admin `Payments -> Reconciliation` page + bell link, and S4-fix2 leftovers L-1 + L-2); row added as "Built, review pending" and Progress recounted (102/233 = 43.8 %, launch 102/218 = 46.8 %).
- 2026-12-03 — `44`: S4 + S4-fix + S4-fix2 passed on review (GB seller onboarded to Ready with card_payments + transfers active, webhook sync keeps `updated_at`, IN pre-check 422 + hidden banner, parallel clicks give 1 account); S4 row Shipped; Progress recounted (102/232 = 44.0 %, launch 102/217 = 47.0 %).
- 2026-12-03 — `44`: S4-fix2 applied (N1 option (a) `card_payments` + `transfers` capabilities, shared `extractStripeAccountColumns` requiring both active, replayed-400 / 4xx retry excluding country refusals, `STRIPE_CONNECT_UNSUPPORTED_COUNTRIES` pre-check + hidden dashboard banner); S4 row stays "Built, review pending".
- 2026-12-03 — `44`: S4-fix applied (M1 param-hashed Connect idempotency key + `idempotency_error` retry, M2 real platform-country 400 match + `Intl.DisplayNames` message, M3 `!detailsSubmitted -> setup_not_finished` & hide `disabledReason` before submit, L1 docs + M4 open decision, L2 locale in return/refresh URLs, L3 20s tx / 15s Stripe timeouts, L4 hide dashboard banner on fake, L5 `useRef` guard, L6 Zod envelope parsing); S4 row stays "Built, review pending".
- 2026-12-03 — `44`: S4 built (Connect Express onboarding: `seller.seller` columns, `GET/POST seller/v1/payouts/stripe(/link)`, `account.updated` webhook, Seller `/balance` card + `/dashboard` banner, Admin `seller-inspect-modal` status, plus S3-fix leftovers M1/L1/L2/L3 & test isolation); row added as "Built, review pending" and Progress recounted (101/232 = 43.5 %, launch 101/217 = 46.5 %).
- 2026-12-03 — `44`: S3 + S3-fix passed on review (webhooks, redelivery, lost chargeback kept from release, Stripe-cancelled hold cancels the parcel, detached saved card message, one alert per dispute, translated banner reason); S3 row Shipped; Progress recounted (101/231 = 43.7 %, launch 101/216 = 46.8 %).
- 2026-12-02 — `44`: S2 passed on review (saved cards, 3-D Secure with a saved card, duplicate, limit, remove); S2 row Shipped; Progress recounted (100/231 = 43.3 %, launch 100/216 = 46.3 %). S3 checked on review: not shipped, S3-fix next.
- 2026-12-02 — `44`: S3-fix applied (H1 lost-in-escrow sweeper freeze + journal guard, H2 duplicate re-enqueue + `stripe-events-redrive` job, M1 deadline sweeper cancels `expired` holds, M2 detached PM 400 match, M3 recon alert dedupe, M5 README `stripe listen --all-snapshot`, L1 translated banner reasons, L3 `plan/42` row, L5 preserve `closed_at`); S3 row stays "Built, review pending".
- 2026-12-02 — `44`: S3 built (webhooks, `stripe-events` worker, chargebacks + escrow freeze + admin banner/bell, S2-L1/L2/L3 fixes); row added as "Built, review pending" and Progress recounted (99/231 = 42.9 %, 99/216 = 45.8 %).
- 2026-12-02 — `44`: S2 built (saved cards at checkout & `/account/payment-methods`, `clearBuyerData` + `stripe-customer-cleanup` worker); row added as "Built, review pending" and Progress recounted (99/230 = 43.0 %, 99/215 = 46.0 %).
- 2026-12-02 — `44`: S1 + S1-fix passed on review (cards-only form, 3-D Secure, holds, capture + card fee, void, refund, two-tab place, sweeper, smoke script); S1 row Shipped; Progress recounted (99/229 = 43.2 %, launch 99/214 = 46.3 %).
- 2026-12-02 — `44`: S1-fix applied (cards-only Payment Element + `link: 'never'`, `pmRef` in PI idempotency key + browser key reset, `tsx` for `stripe:smoke`, `attachPaymentMethod` decline codes, per-session place lock, sweeper SQL join, open-hold void on decline, Step 3 mount/theme fixes).
- 2026-12-02 — `44`: S1 built (Stripe test-mode provider, `checkout_authorization`, `stripe_customer`, `card_fee_expense`, 3-D Secure checkout + Payment Element, `stripe:smoke`); row marked "Built, review pending".
- 2026-12-02 — Progress section with counts and % done (Shipped only); custom statuses ("Verified on review (C4)", "BM4 verified on review", "Decided, shipped" …) normalized to Shipped with the batch in the note; buyer management and seller rating rows Shipped.
- 2026-12-02 — `44`: Stripe payments planned (S1–S5); payment provider rows point to it.
- 2026-12-02 — `43`: seller rating row updated (BM4 built and checked on review).
- 2026-12-02 — `43`: buyer management row updated (BM3a anonymize, BM3b self-serve delete built).
- 2026-12-01 — `34`: C3 verified on review; added C4 buy X get Y row (review pending).
- 2026-12-01 — `34`: C4 verified on review; added C5 seller volume prices row (review pending).
- 2026-12-01 — `34`: C5 verified on review (e483d0e).
- 2026-12-01 — `34`: C6 designed (section 12, CP-D43–CP-D47), split into C6a and C6b.
- 2026-12-01 — `34`: C6a loyalty points built (CP-D48–CP-D51), review pending.
- 2026-12-01 — `34`: C6b check-in and expiry built (CP-D52–CP-D55), review pending.
- 2026-12-01 — `34`: C6a and C6b verified on review (f19b95f).
- 2026-11-30 — `34`: C2 verified on review; added C3 automatic spend tiers row (review pending); C3-fix applied.
- 2026-11-27 — `34`: C1 rows verified on review; new C2 free-shipping row (review pending).
- 2026-11-27 — Hand-maintained from now on (header and "How to keep this honest" rewritten); new status "Built, review pending". Rows checked against the review stack after fix batches 1–7: realtime, OL-7b and OL-8 Shipped; notifications, cancellations, escrow/ledger and seller fulfilment Shipped (partial); seller finance, OL-9, the dispute console and reviews/Q&A/disputes stay Built, review pending. Old rows (seller fulfilment, seller finance, support queues, dispute console, JSON-LD ratings, order lifecycle, cancellations, escrow) brought up to date.
- 2026-11-25 — Re-swept storefront, search, SEO, cart, checkout, payments, tax,
  shipping, jobs and caching rows against the code and `plan/22`; added the `42`
  section and the statuses "Planned, scheduled" and "Decided". Rows for `00`,
  `16`, `32`, `36`, `37` and `38` were not re-checked.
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
- 2026-12-14 — `47` RT4 (buyer wallet) built, review pending; noted on the RMA row. No status or count changes (nothing shipped).
- 2026-12-14 — `47` RT5 (replacements, send-back, escalation, admin returns console) built, review pending; noted on the RMA row. No status or count changes (nothing shipped): Done stays 119/245 = 48.6 % (launch 119/229 = 52.0 %).
- 2026-12-14 — `47` RT4 checked on review: money passed; six display findings fixed in main (RT4-fix), recheck pending. No status or count changes.
- 2026-12-14 — `47` RT4-fix passed on review (E8, E9). No status or count changes (RT5 still to build).
- 2026-12-14 — `47` Returns (RT0–RT5) Shipped by the owner after all review checks passed; RMA row Shipped (partial) → Shipped. Done 119 → 120/245 = 49.0 % (launch 120/229 = 52.4 %).
- 2026-12-14 — `48` Messaging row Planned, unscheduled → Planned, scheduled (next phase, as `48` section 7 says). Done unchanged: 120/245.
- 2026-12-14 — `47` RT5 checked on review: not passed; fixes made in main, recheck pending. No status or count changes.
- 2026-12-24 — `53` SD0 + SD1 checked on review (appeal PDF upload failed; SD1-fix built). Rows unchanged, still Building; 136/245.
- 2026-12-24 — `53` SD1-fix checked on review (ladder row text). SD2 built: Shop policies row Planned, unscheduled → Building (Planned, unscheduled 39 → 38, Building 2 → 3). Done unchanged at 136/245.
- 2026-12-28 — `54` SR9 (background removal of main product photos on our own server) built, off by default, review check open. No status changes; Done unchanged at 136/245.
