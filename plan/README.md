# Shopnetic — Planning Workspace

This directory holds the **living design plan** for Shopnetic, an Amazon-style
multi-vendor e-commerce platform. Nothing here is code. The goal is to lock the
*logical* decisions (domain model, service boundaries, contracts, roles) before
writing implementation code, so that adding features later is cheap and safe.

## How to read this

Start at `00-vision-and-scope.md`, then `01-tech-stack.md` and
`02-architecture.md`. Everything else is a deep-dive on one concern.

| File | Concern |
|------|---------|
| `CODING-RULES.md` | **How we write code** — the working agreement followed on every PR (read before implementing anything) |
| `LAUNCH-READINESS.md` | **Launch sign-off** — what to test before go-live for this codebase, tooling gaps, live switches, go-live order, sign-off table LR-1 to LR-29 |
| `FEATURE-INDEX.md` | **Flat feature index** — one row per concrete feature/capability with a status (Shipped/Building/Planned/Deferred/Open decision/Flagged gap) and which doc specs it; generated snapshot, re-sweep on request rather than hand-editing |
| `00-vision-and-scope.md` | What we are building, what we are explicitly NOT building (yet), success metrics, glossary |
| `01-tech-stack.md` | Chosen technologies + why each, rejected alternatives |
| `02-architecture.md` | Service decomposition, communication, data ownership, deployment topology |
| `03-users-and-rbac.md` | Actor list, role hierarchy, permission matrix, auth model |
| `04-features-buyer.md` | Buyer / guest feature list, flows, edge cases, auth & onboarding UI tests specification |
| `05-features-seller.md` | Seller feature list, onboarding, shop management, edge cases |
| `06-features-admin.md` | Super Admin / Admin / Service Admin feature list, staff/sessions/audit UI tests specification |
| `07-data-model.md` | Core entities, relationships, per-service schema ownership, key invariants |
| `08-api-design.md` | API style, versioning, pagination, error envelope, idempotency, auth headers |
| `09-frontend-architecture.md` | Next.js app structure, rendering strategy, design system, state, forms |
| `10-seo-strategy.md` | SSR/ISR rules, metadata, structured data, sitemaps, Core Web Vitals |
| `11-search-and-catalog.md` | Catalog modeling, search engine, indexing pipeline, facets, category tree UI tests specification |
| `12-cart-checkout-orders.md` | Cart model, checkout flow, order lifecycle, order-splitting, saga/compensation |
| `13-payments-and-payouts.md` | Payment gateways, escrow, seller payouts, refunds, ledger |
| `14-caching-strategy.md` | Cache layers, keys, TTLs, invalidation, stampede protection |
| `15-realtime-and-notifications.md` | WebSocket use cases, notification service, channels, templates |
| `16-security.md` | AuthN/AuthZ, OWASP, secrets, PII, rate limiting, fraud, compliance |
| `17-infrastructure-devops.md` | Repo layout, containers, orchestration, environments, CI/CD, IaC |
| `18-observability.md` | Logging, metrics, tracing, dashboards, alerting, SLOs |
| `19-testing-strategy.md` | Test pyramid, contract tests, E2E, load tests, test data, coverage gates |
| `20-non-functional-requirements.md` | Performance budgets, availability, scalability targets, data retention |
| `21-roadmap-milestones.md` | Phased delivery plan, MVP cut line, sequencing |
| `22-risks-and-open-questions.md` | Risk register + decisions still owed |
| `23-project-structure.md` | Monorepo + per-app `src/` layout (`app` thin, `features/`), obfuscated admin segment, per-app package.json/.env/README |
| `24-i18n-localization.md` | Locale routing, message catalogs, localized error messages, localized content fields, `Intl` formatting |
| `25-database-conventions.md` | Migration safety (expand/contract), soft vs hard delete + FK behavior, transaction rules |
| `26-catalog-options-variants-brands.md` | Option types/values, per-product option config, variants/SKUs, price+stock, media, brands, UI tests specification |
| `27-merchandising-and-ranking.md` | Landing/category ordering, signal capture, blended multi-layer ranking, "also viewed"/"related" |
| `28-page-loading-and-rendering.md` | Progressive PDP sections, optional-section hiding, hybrid pagination/infinite scroll, image/streaming strategy |
| `29-cart-and-listing-change-alerts.md` | One-time "your cart changed" notices (price/stock/delisted) for returning buyers |
| `30-reporting-and-analytics.md` | Admin & seller business reports — dimensions, rollup pipeline, provisional vs final, exports |
| `31-background-jobs-and-queues.md` | BullMQ on Redis, outbox→relay→queue→worker chain, job catalog, queue-vs-cron, when-to-queue checklist |
| `32-catalog-lifecycle-and-product-guards.md` | Catalog invariants, relational soft-delete guards, brand restrictions, product moderation guards |
| `33-tax-and-vat-engine.md` | Cross-country VAT/GST, US sales tax nexus, Avalara/TaxJar integration, inclusive vs exclusive display |
| `34-discount-and-promotion-engine.md` | Multi-channel promotions, BOGO, spend tiers, stackability waterfall, loyalty streaks & gamification |
| `35-reviews-ratings-and-disputes.md` | Verified-buyer reviews, star ratings, review media, community Q&A, fraud/counterfeit reporting, A-to-Z claims |
| `36-social-immersive-and-advanced-commerce.md` | In-stream live shopping, shoppable video feeds, AR "View in Room" & 3D, group cart splits, subscriptions |
| `37-artificial-intelligence-and-machine-learning.md` | Conversational shopping assistant, multimodal visual search, "shop the look", AI descriptions, sizing & demand prediction |
| `38-future-commerce-differentiators.md` | Crowdsourced group split-pay, DDP landed cost & customs insurance, community pickup points, instant AI trade-in, eco-box cross-docking, price drop protection, provenance badges |
| `50-shipping.md` | Shipping phase (`21` Phase 2b #4): platform zones and prices, several boxes per seller part, partial shipments, own staff and carrier delivery |
| `51-digital-goods.md` | Digital goods phase (`21` Phase 2b #5): files and licence keys, own seller part charged at once, downloads, refund until first use |
| `52-recommendations-v1.md` | Recommendations v1 (`21` Phase 2b #6): view and search capture, best sellers and pairs, product, cart, home and search rails, admin Suggestions page |
| `53-seller-depth.md` | Seller depth (`21` Phase 2b #7): account health metrics, enforcement ladder and appeals, policies, traffic reports, digests, sub-accounts |
| `55-fraud.md` | Fraud (`21` Phase 2b #8): risk signs, order hold, staff review, card attempt limit, early fraud warnings |
| `39-shipping-and-delivery-rate-engine.md` | Base freight/delivery fee calculation (seller zones, flat/weight-tier/price-threshold rates, per-sub-order quoting) — required-for-checkout infrastructure, distinct from `38`'s deferred DDP/customs layer |
| `40-storefront-visual-refresh.md` | Phase 14.5 storefront visual refresh: exact tokens (type, surfaces, radius, elevation, motion), shared components, per-page specs, motion specs, dark mode, 7 batches, verification protocol and Group 16 UI tests |
| `41-storefront-manual-tests.md` | Storefront manual UI tests: step-by-step walk-through with checkboxes, setup, fault injection help and coverage against `04`, `12` and `40` |
| `42-order-lifecycle.md` | Approved order lifecycle: seller confirm/pack, platform delivery staff, capture at pickup, delivery code, COD, ledger, refunds on failed delivery, batches OL-1 to OL-10 and UI tests |
| `43-buyer-and-seller-management.md` | Admin buyer management (suspend, ban, GDPR anonymize, self-serve delete) and seller rating; owner decisions BM-D1..11 |
| `adr/` | Architecture Decision Records — one file per irreversible decision (see `adr/README.md`) |

### ADRs written so far

- `adr/0001-monorepo.md` — monorepo (pnpm + Turborepo)
- `adr/0002-rest-over-graphql.md` — REST + BFF, not GraphQL (for now)
- `adr/0003-modular-monolith-first.md` — modular monolith, extract services on trigger

## Conventions for keeping this updated

1. **Every non-trivial decision becomes an ADR** in `adr/` using
   `adr/0000-template.md`. The deep-dive files link to the ADR; they do not
   re-argue it.
2. **Status tags** at the top of each file: `DRAFT` → `REVIEWED` → `LOCKED`.
   `LOCKED` means changing it requires an ADR that supersedes.
3. **Open questions** live in `22-risks-and-open-questions.md` with an owner and a
   "needed-by" milestone. Do not bury TODOs inside prose.
4. Keep a **Changelog** section at the bottom of files that change often
   (data model, API design, roadmap).
5. Prefer tables and bullet lists over paragraphs. This is a reference, not an essay.

## Current status

Everything is `DRAFT`. First review pass pending.
