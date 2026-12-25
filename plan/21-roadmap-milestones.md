# 21 — Roadmap & Milestones

Status: DRAFT
Related: `00-vision-and-scope.md`, `02-architecture.md`

Delivery is **vertically sliced**: each phase ends with something usable
end-to-end, not a pile of half-built services. Build as a modular monolith
(`ADR-0003`); extract services only when a trigger fires.

Timeboxes are relative (P0 = start). Treat as sequencing, not commitments.

---

## Phase 0 — Foundations (P0 → ~P0+3w)

**Goal:** a deployable skeleton with the rails everything else rides on.

- Monorepo (pnpm + Turbo), shared packages scaffolded (`config`, `ui`,
  `contracts`, `auth`, `events`, `observability`, `db`).
- CI/CD: lint/typecheck/test/build, image build+scan, preview envs, deploy to
  staging. Terraform for base infra (cluster, Postgres, Redis, object storage,
  broker, search).
- Observability baseline: OTel wiring, logger, `/healthz`/`/readyz`, one Grafana
  dashboard, Sentry.
- `api` app boots with module structure + per-context Postgres schemas +
  migration/seed pipeline + outbox scaffold.
- Next.js `storefront` app shell with design system, theming, i18n wrapper,
  error/not-found boundaries.
- **Identity & Access**: signup/login/verify, JWT + refresh rotation + reuse
  detection, RBAC `authorize()` + guard, permission seed, audit-event pipeline,
  staff invite flow, TOTP for staff.

**Exit:** a user can register/log in; staff can log into a stub admin; every
merge auto-deploys to staging with traces and dashboards.

---

## Phase 1 — Catalog & Discovery (~P0+3w → P0+8w)

**Goal:** browsable, searchable, SEO-clean storefront (read-only commerce).

- **Catalog**: categories (tree), brands, attributes, products, variants, media
  (signed S3 upload + image pipeline), admin catalog CRUD + moderation queue.
- **Inventory & Offers**: offer + stock model (no reservations yet), buy-box v1.
- **Search**: indexer pipeline + engine (Meili/OpenSearch), facets, autocomplete,
  category browse, zero-result handling.
- **Storefront pages**: home (ISR + CMS blocks), category (ISR), PDP (ISR +
  `generateMetadata` + JSON-LD), seller storefront, search (SSR).
- **SEO infra**: sitemaps, `robots.txt`, canonical rules, structured data,
  Lighthouse-CI gate.
- **Caching**: CDN + Redis read models + event-driven invalidation.
- **Admin**: catalog governance, category/brand/attribute management, CMS for
  home/landing pages.
- **Seller (minimal)**: register shop, create/edit offers, manage stock,
  bulk CSV import.

**Exit:** anonymous users browse/search a real catalog; sellers list products;
pages pass CWV + SEO checks; nothing is purchasable yet.

---

## Phase 2 — Transactional MVP (~P0+8w → P0+16w)  ← **public launch candidate**

**Goal:** end-to-end buying with real money, single currency/locale/region.

- **Cart**: guest (Redis) + user cart, merge on login, live re-pricing.
- **Pricing & Promotions**: coupons (platform + seller), validation, stacking
  rules, redemption limits (race-safe).
- **Stock reservations**: TTL holds, atomic decrement (no oversell), sweeper.
- **Checkout + place-order saga**: multi-seller → order + sub-orders, snapshots,
  address serviceability, shipping options (flat/table rates first), tax
  (single-jurisdiction), idempotent confirm, full compensation paths.
- **Payments & Ledger**: one marketplace-capable provider, authorize/capture
  (capture-on-ship or capture-now per `12` section 7 decision), double-entry ledger,
  escrow, refunds, webhooks + reconciliation job.
- **Order lifecycle**: seller confirm/pack/ship + tracking entry, buyer tracking
  page, cancel (pre-ship) + refund saga, invoices (PDF).
- **Payouts**: seller balance from ledger, scheduled payout run, statements,
  holds.
- **Seller KYC**: document upload + admin review/approve, bank account
  verification, agreement acceptance, go-live gating.
- **Notifications**: service + in-app inbox + email for the order/seller/auth
  catalog; preferences.
- **Realtime**: gateway for order status + seller new-order + notification badge.
- **Reviews**: post-delivery product review (verified purchase), seller rating,
  basic moderation.
- **Trust & Safety (minimal)**: report flow, review moderation queue, manual
  refunds within cap, enforcement actions (hide/suspend).
- **Admin**: buyer/seller management, order view/force-cancel/refund, seller
  approval, platform coupons.
- **Hardening**: rate limits, WAF, security headers, CSP, pen-test round 1, load
  test, DR drill, runbooks.

**Exit / launch gate:** all Phase-2 E2E journeys green (`19` section 2), load test at
Phase-1 scale targets passes, ledger reconciliation clean, security sign-off,
rollback tested, on-call ready. Sign-off list for all of this: `LAUNCH-READINESS.md` section 6 (added 2026-12-24).

---

## Phase 2b — Pre-launch additions (owner decision, 2026-12-10)

The owner moved these eight features from Phase 3 / Deferred into the launch scope. Launch now
waits for them as well as the Phase 2 items above. Each gets its own plan doc (decisions,
batches, UI tests) before any code, the same as `30`, `44`, `45`, `46`.

Order set by the owner on 2026-12-11 (numbers in the table follow it): returns / RMA, messaging,
platform campaigns, shipping, digital goods, recommendations v1, seller depth, fraud.

Design notes that come with this order (each plan doc must follow them):
- Seller sub-accounts (#7) come last among the seller features. So every new seller feature before
  it (returns, messaging, campaigns, shipping, digital goods) gets its own seller permission from the
  start (for example `seller:returns:manage`, `seller:messages:reply`), granted to the shop owner for
  now. Sub-accounts then only hand those permissions out; no seller page needs reworking.
- Returns (#1) come before partial shipments (#4). Returns work per order item, not per whole parcel,
  so partial shipments do not force a rework.
- Fraud (#8) comes after digital goods (#5). Digital goods hold the download or licence key behind one
  release step with a simple guard (for example 3-D Secure passed); the fraud hold hooks into that
  same step later. Launch waits for all eight, so nothing is exposed in between.
- Returns come before messaging, so return conversations start as notes on the return; messaging
  links them into threads later.

| # | Feature | Contents | Size (batches) | Builds on | Needs owner decision first |
| --- | --- | --- | --- | --- | --- |
| 1 | Returns / RMA (plan: `47`, 6 batches RT0–RT5 incl. wallet + replacements) | Return window and reasons, seller approve / decline, pickup by own delivery staff, inspection, full / partial refund or replacement, commission and payout reversal, escalation to disputes | 4–5 | `42` returns with refund, `46` credit notes, `35` disputes | Return window, who pays return shipping, restocking fee |
| 2 | Messaging (plan: `48`, 5 batches MS0–MS4, Shipped 2026-12-15; bell only, no email) | Buyer↔seller threads (pre-sale and per order), attachments, realtime + bell, contact-info filter, staff escalation and moderation | 4 | `15` realtime / notifications, storage | Retention, attachment types, staff read access |
| 3 | Platform campaigns (plan: `49`, batches CM0–CM4, 6 in total, Shipped 2026-12-16) | Flash sales, featured / merchandising slots, campaign budget tracking with funding split | 3 | `34` coupon engine and sale windows | Who can join a campaign, slot pricing (free or paid) |
| 4 | Shipping (plan: `50`, 7 batches SH0–SH6) | Platform shipping zones and rates, multi-warehouse fulfilment, partial shipments; carrier labels, tracking and returns as part 2 | 4–6 (+3 with carriers) | `39`, `42` (one platform price, own delivery staff OL-D3) | Decided 2026-12-16: both, own staff first. Proposals in `50` section 1 wait for the owner |
| 5 | Digital goods | New product type: no shipping, secure download or licence key on payment, own escrow release, digital tax codes, refund rules, invoice lines | 5–6 | catalog, checkout, `42` ledger, `33` Stripe Tax, `46` invoices | Decided 2026-12-21: both; refund until first use (`51`) |
| 6 | Recommendations v1 (`52`, 6 batches RC0–RC5, Shipped 2026-12-23) | View / click capture, nightly "also bought / also viewed", "more from this seller", recently viewed, back-in-stock already built (`29`) | 3–4 | `27`, search, PDP rails | — |
| 7 | Seller depth | Health metrics (ODR, LSR, CR), warning → suppression → suspension ladder, staff sub-accounts with scoped roles, shop policies, traffic and conversion reports, scheduled digests, XLSX export | 5–7 | `30` reports, `43` seller management, `03` RBAC | Metric thresholds, sub-account roles |
| 8 | Fraud | Rules engine, velocity checks, manual review hold at checkout, admin review queue, counterfeit / misinformation report queue | 3–4 | `35` fraud reports, `43` suspend / ban, `44` 3-D Secure | Which signals hold an order vs. only flag it |

After #8 and before launch: the storefront redesign (`54`, batches SRU, SRS and SR0–SR9, owner 2026-12-25), including
a wishlist (SR-D11, moved from Phase 3). Not
counted in the total below.

Total about 32–42 batches (about 5–7 weeks at the 2026-12 pace), plus the planning of each and the
remaining launch work (hardening list above; Reports shipped 2026-12-10). Shipping (partial
shipments), digital goods and seller sub-accounts change shipped core flows, so they carry the
most regression risk and need the widest re-tests.

---

## Phase 3 — Marketplace depth (~P0+16w → P0+28w)

**Goal:** make it competitive and operable at scale.

> 2026-12-10: returns/RMA, messaging, shipping zones / multi-warehouse / partial shipments,
> seller analytics depth and health ladder, platform campaigns, recommendations v1 and the
> fraud rules engine moved to Phase 2b (before launch). What stays here is the rest of each
> bullet (carrier labels if not chosen for 2b, Service Admin console, Super Admin tools,
> service extractions).

- **Returns/RMA** full flow (labels, inspection, replace/partial refund), disputes
  case management, chargeback handling, seller-fault fee.
- **Messaging**: buyer↔seller threads (pre-sale + order), attachments, real-time,
  staff escalation + mediation, content filters.
- **Service Admin console**: full queues (reports, moderation, disputes, tickets),
  SLA timers, canned responses, macros, impersonation (read-only).
- **Shipping**: carrier API integration (label purchase, live tracking webhooks),
  zone/rate management, multi-warehouse, partial shipments.
- **Seller analytics**: sales/traffic/conversion dashboards, quality metrics,
  health score + enforcement ladder, aging inventory, scheduled digests.
- **Promotions v2**: platform campaigns with funding split, flash sales,
  merchandising slots, featured placement, budget tracking.
- **Recommendations v1**: "bought together", "popular in category", recently
  viewed, back-in-stock / price-drop alerts.
- **Follow sellers / Q&A on PDP.** (Wishlist moved before launch, `54` SR-D11.)
- **Super Admin**: custom staff roles UI, global financial config, feature flag
  console, four-eyes approvals, break-glass, full audit search.
- **Reserves & risk**: rolling reserves for new sellers, fraud rules engine,
  velocity checks, manual review queue.
- **First service extractions** as triggers fire (Search, Realtime, Notifications
  already separate; consider Payments, Media).

**Exit:** platform can be operated by a support/ops team without engineering
intervention for daily work.

---

## Phase 4 — Scale & expansion (P0+28w →)

- Multi-currency, multi-locale storefront (i18n hooks already in place).
- Cross-border tax & VAT engine (Avalara / TaxJar live quoting, marketplace facilitator compliance, inclusive vs exclusive display) (`plan/33`).
- Advanced multi-channel promotion engine (BOGO, tiered spend, stackability rules, loyalty points) (`plan/34`).
- Comprehensive reviews, ratings, community Q&A, and A-to-Z dispute mediation center (`plan/35`).
- Analytics warehouse (ClickHouse/BigQuery) + self-serve dashboards.
- Read/write DB split per context where load demands; table partitioning.
- Possible: platform logistics, subscriptions — each its own scoped project (digital goods moved to Phase 2b, 2026-12-10).

---

## Phase 5 — Social, Immersive & AI-Driven Commerce (P0+40w →) [Blueprint 2026 Edition]

**Goal:** next-generation consumer engagement and intelligent automation.

- **In-Stream Live Shopping & Shoppable Feeds**: Live video broadcasts with 1-click buy overlays and vertical shoppable video feeds (`plan/36`).
- **Immersive 3D & Augmented Reality**: `<model-viewer>` 360-degree rotation, AR "View in Your Room" scale placement, and virtual try-ons (`plan/36`).
- **Conversational AI Shopping Assistant**: RAG-powered "Personal Shopper" parsing multi-constraint prompts into instant checkout bundles (`plan/37`).
- **Multimodal Visual Search & Image Hotspots**: "Snap & Find" image-based catalog discovery and automated "Shop the Look" hotspot overlays (`plan/37`).
- **AI Sizing & Catalog Automation**: AI Size & Fit predictor, automatic background removal, and AI SEO product description generator (`plan/37`).
- **Collaborative Group Carts ("Cart Splits")**: Real-time group shopping sessions with split payment settlements (`plan/36`).
- **Crowdsourced Group Carts & Split-Pay Links**: Public shareable payment links for event gifting and milestone escrow releases (`plan/38`).
- **DDP Landed Cost & Customs Clearance Guarantee**: 100% upfront landed cost calculation and zero-surprise customs duty insurance (`plan/38`, `plan/33`).
- **Neighborhood Drop-Points & Community Group Buys**: P2P pickup point manager network and geofenced pooled bulk tier discounts (`plan/38`).
- **Instant AI Trade-In at Checkout**: On-device hardware diagnostics and camera condition appraisal with simultaneous courier exchange (`plan/38`, `plan/37`).
- **Central Cross-Docking & Eco-Box Consolidation**: Multi-vendor order merging into single delivery boxes at regional sorting hubs (`plan/38`, `plan/12`).
- **Automated Price Drop Protection**: Post-delivery price monitoring with automatic store credit wallet refunds (`plan/38`, `plan/34`).
- **Factory-to-Doorline Provenance Badges**: Audited supply chain milestone journeys and ESG certification badges on PDPs (`plan/38`, `plan/26`).
- **Gamification Loops**: Daily check-in streaks, interactive quizzes, and spin-the-wheel voucher generation (`plan/34`).

---

## Cross-cutting, every phase (definition of done)

- Tests at the right layers + coverage floors (`19`).
- Dashboards, SLOs, alerts, runbook for anything new.
- Back-office visibility/moderation for any user-facing feature.
- Audit events for privileged mutations.
- SEO checks for any new indexable page.
- a11y (AA) + responsive (PC + mobile) for any new UI.
- ADR for any non-trivial or hard-to-reverse decision.
- `plan/` docs updated; changelog entries where relevant.

## MVP cut line (what "launch" needs vs. what can wait)

**Must:** auth+RBAC, catalog, search, cart, coupons, checkout saga, payments+
ledger+escrow, order lifecycle up to delivered, pre-ship cancel+refund, seller
KYC+offers+fulfilment, payouts, transactional notifications, basic reviews,
report+basic moderation, essential admin, security hardening, observability, DR.
Added 2026-12-10 (owner, Phase 2b): fraud engine, returns/RMA, messaging, platform
campaigns, seller depth, shipping zones/multi-warehouse/partial shipments (carriers
to be decided), digital goods, recommendations v1.

**Can wait (Phase 3+):** full dispute tooling beyond returns, custom staff roles UI,
Service Admin console (tickets, SLA timers, macros, impersonation), Super Admin
financial config / feature flags / four-eyes / break-glass, multi-currency/locale.
