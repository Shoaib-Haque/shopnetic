# 22 — Risks & Open Questions

Status: DRAFT

Two lists: **decisions we still owe** (block certain work if unanswered) and a
**risk register**. Keep an owner + a "needed-by" milestone on each open question.
When answered, record it as an ADR and delete/collapse the entry here.

## A. Open decisions

| # | Question | Options / lean | Needed by | Owner |
|---|----------|----------------|-----------|-------|
| Q1 | ~~**Launch country / region**~~ **Decided 2026-11-18** (D1): USA, currency USD. Single currency at launch; non-USD lines blocked (plan/12). | Decided: USA, USD | Phase 0 | 2026-11-18 |
| Q2 | ~~**Payment provider**~~ **Decided 2026-11-18** (D2): Stripe Connect in test mode behind `PaymentProvider` interface. Sellers onboard as connected accounts. | Decided: Stripe Connect | Phase 2 start | 2026-11-18 |
| Q3 | ~~**Payment capture timing**~~ **Decided 2026-11-18** (D3): Authorize at order placement, capture per sub-order when seller ships. Escrow starts at capture. | Decided: Authorize on placement, capture on ship | Phase 2 start | 2026-11-18 |
| Q4 | ~~**Guest checkout**~~ **Decided 2026-11-18** (D10): No true guest checkout. Guests build cart via `sn_anon` cookie; sign-in or 1-step signup required at checkout; guest cart merges into account cart. | Decided: No true guest checkout; 1-step auth at checkout | Phase 2 start | 2026-11-18 |
| Q5 | **Search engine for launch** | Lean: Meilisearch (fast to ship) behind a `SearchService` interface. Alt: OpenSearch now if team comfortable + scale/relevance needs it. See `11`. | Phase 1 | — |
| Q6 | **Search index granularity** | Lean: per-variant document (enables size/color facets + price ranges). Alt: per-product. | Phase 1 | — |
| Q7 | **Message broker** | Lean: RabbitMQ. Alt: NATS (lighter ops). Kafka only if replay/throughput later demands. In-process events acceptable until first extraction. | Phase 1 | — |
| Q8 | **BFF vs API Gateway first** | Lean: Next.js route handlers as BFF for storefront + a Nest BFF for admin/seller; add Kong/Traefik gateway when service count grows. | Phase 1 | — |
| Q9 | **Cloud provider** | AWS / GCP / Azure — pick based on team familiarity + managed service fit (esp. marketplace payments, managed search, managed broker). | Phase 0 | — |
| Q10 | **Self-hosted observability (Grafana stack) vs SaaS (Datadog/Grafana Cloud/Honeycomb)** | Lean: SaaS early (less ops), revisit on cost. | Phase 0 | — |
| Q11 | ~~**Tax computation**~~ **Decided 2026-11-18** (D4): Stripe Tax (platform is marketplace facilitator) behind `TaxService` interface. Tax computed on shipping address at checkout. | Decided: Stripe Tax | Phase 2 | 2026-11-18 |
| Q12 | ~~**Cart quantity merge on login**~~ **Decided 2026-11-18** (D6): Sum quantities, then clamp (offer.maxQty -> available stock -> platform cap 10). Notice on clamped lines. | Decided: Sum then clamp | Phase 2 | 2026-11-18 |
| Q13 | **Reviews**: allow reviews without purchase (unverified, labeled) or verified-only | Lean: verified-purchase only at launch. | Phase 2 | — |
| Q14 | **New base-product creation**: seller-proposes + admin-approves (quality) vs seller-creates-directly (speed) | Lean: propose + approve, with fast-track for trusted sellers later. | Phase 1 | — |
| Q15 | ~~**COD** support at launch?~~ **Decided 2026-11-24** (`42` OL-D20, D23, D24): included in the order lifecycle phase, no amount limit, hidden after 2 unpaid parcels. | Decided: yes | Phase 2 | 2026-11-24 |
| Q16 | **Escrow hold / review window length**, payout schedule (e.g. weekly T+2 after delivery), new-seller reserve % | Config values; need finance/ops input. | Phase 2 | — |
| Q17 | **Commission model**: flat % vs per-category vs tiered by seller volume | Lean: per-category default + per-seller override, snapshot on order. | Phase 2 | — |
| Q18 | **Domain / brand name** confirmed as "Shopnetic"? Affects domains, email sending domain, trademarks. | Phase 0 | — |
| Q19 | **Mobile**: responsive web only for the foreseeable future, or native apps on the roadmap? (affects API/versioning investment) | Lean: responsive/PWA-quality web first. | Phase 3 | — |
| Q20 | **Team size & shape** (drives monolith-vs-services aggressiveness, how much to build vs buy) | — | Phase 0 | — |
| Q21 | **GraphQL** ever? (ADR-0002 says REST now) — revisit if FE needs highly variable graphs / a public partner API. | Phase 3 | — |
| Q22 | **Content moderation**: build heuristics vs integrate a moderation API for images/text | Lean: 3rd-party API for images + keyword/heuristics for text, human queue behind both. | Phase 2–3 | — |
| Q23 | **Multi-currency/locale timing** — confirmed Phase 4? Any launch requirement for >1 locale? | Phase 4 | — |
| Q24 | **Legal entity & compliance**: who is merchant of record (seller vs platform), marketplace facilitator tax obligations, sanctions screening vendor | Phase 2 | — |
| Q25 | **i18n content storage** (`24` section 5): JSONB localized columns (Approach A) vs `*_translation` tables (Approach B), per entity | Lean: JSONB now (single locale), switch high-volume entities to tables when multi-locale lands | Phase 1 | — |
| Q26 | ~~Whether sellers can propose new Option Values~~ **Decided 2026-09-25** (`26` section 1.1): yes, gated by admin approval, same shape as Brand/Product. Still open: the normalization mechanism itself — free text + normalization dictionary vs. a curated master palette sellers map onto | Lean: curated master palette + alias, keeps facets clean | Phase 1 | — |
| Q27 | **Variant count cap per product** (`26` section 9) | Lean: warn at 100, block at 500 combinations; tune | Phase 1 | — |
| Q28 | ~~**Guest checkout account requirement**~~ **Decided 2026-11-18** (D10): Confirmed interaction with cart-merge + `29` alerts — see Q4/D10. | Decided: see Q4 | Phase 2 | 2026-11-18 |
| Q29 | **Admin base-path obfuscation** (`23` section 3): rotate `ADMIN_BASE_PATH` per environment only, or also periodically in prod? | Lean: per-env + on suspected exposure; not on a timer | Phase 0 | — |
| Q30 | **Analytics warehouse** timing (`30` section 8): how long can Postgres summary tables serve reporting before ClickHouse/BigQuery is needed? | Revisit when daily rollup runtime or dashboard latency degrades | Phase 3–4 | — |
| Q31 | ~~Restricted-brand enforcement mechanism~~ **Decided 2026-10-08** (`32` section 3): gate at submission/moderation (status `pending`, "Pending Review"); do not block draft form. Existing approved products stay active unless revoked by sweep | See `plan/32-catalog-lifecycle-and-product-guards.md` | Phase 1–2 | — |
| Q32 | ~~Category archived while live products reference it~~ **Decided 2026-10-08** (`32` section 3): strictly block category archival while non-archived products reference it (`CATEGORY_HAS_PRODUCTS`, 409). Category is immutable post-creation, so dependent products must be archived first | See `plan/32-catalog-lifecycle-and-product-guards.md` | Phase 1 | — |
| Q33 | ~~`anonymized` account status and login~~ **Decided 2026-10-06**: block is intentional (staff plane); give `anonymized` its own `ACCOUNT_ANONYMIZED` error code distinct from `ACCOUNT_LOCKED` (which stays for `locked`/`disabled`), plus a test. Buyer/seller plane out of scope — no lockout mechanism exists there at all yet (`16` section 1, separate gap) | See `plan/CODING-RULES.md` changelog once implemented | Phase 1 | — |
| Q34 | ~~Whether sellers can propose a brand-new Option Type~~ **Decided 2026-09-25** (`26` section 1.1): yes, gated by admin approval, same shape as Brand/Product/Q26. Still open: whether it gets its own typed request table (mirroring `brand_request`) or shares one generalized `catalog_request` table with Q26/brand/product proposals — schema detail, no seller UI exists yet to build either against | Lean: typed table, matches existing `brand_request` precedent | Phase 1–2 | — |
| Q35 | ~~Systemic modal collision containment for floating UI~~ **Decided 2026-10-21**: `ModalContent` exposes reactive `ModalBoundaryContext`; all nested `SelectContent` (and popovers) automatically bind their Floating UI collision boundaries to the active modal | Implemented in `@shopnetic/ui` | Phase 1 | — |
| Q36 | ~~**Product activation readiness gate**~~ **Decided 2026-12-29**: a product can go live only with at least one photo and at least one seller offer with a price. Stock may be 0 (shown as out of stock). The seller sees what is missing. Not built yet: `21` "Order of work to launch", step 3. Today only category-required option axes are checked (`assertRequiredCategoryOptionsConfigured` in `product.service.ts`). **Still open:** what happens to products that are already live without these; proposal: they stay live and staff get a list. | Decided: photo and priced offer required | Step 3 | 2026-12-29 |
| Q37 | **HOLD — Platform-operated physical logistics** (`38` sections 3.3 Community Pickup Points, 3.5 Central Consolidation Hub/Cross-Docking): both require Shopnetic itself to operate physical regional sorting hubs, staging bins, and a pickup-point-manager network — not software, actual warehousing/logistics operations. **Directly contradicts** the stated launch assumption below ("Sellers self-fulfil, no platform logistics"). This is a different kind of business (cf. Amazon FBA, built over a decade *after* Amazon was already a dominant marketplace), not an incremental feature. | Lean: **do not schedule** until the business explicitly commits to operating physical logistics as a line of business — needs its own feasibility/ops study, not a roadmap slot. Flagged 2026-10-28 during gemini-blueprint plan review. | Before any implementation is scheduled (currently unscheduled, sits in `21` Phase 5 — revisit the Phase placement itself once this is resolved) | — |
| Q38 | **HOLD — "Customs Clearance Guarantee" financial liability** (`38` section 3.2): the platform absorbing customs duty revisions and clearance demurrage without billing the buyer is an **unbounded insurance-style liability commitment** with no actuarial or insurance-partner backing described anywhere in the spec. Not in the existing risk register (R2/R3 cover money bugs and payment-provider limits, not platform-as-underwriter risk). | Lean: **do not build as self-underwritten** — needs legal + insurance-partner review and a bounded liability model before this is buildable at all, not just before it's scheduled. | Before any implementation is scheduled | — |
| Q39 | **HOLD — Instant AI Trade-In simultaneous courier swap** (`38` section 3.4): the "courier performs a 60-second hardware verification checklist and exchanges devices on the doorstep" mechanic goes beyond real-world precedent — Amazon/Apple trade-in programs are mail-in with manual post-receipt inspection; no major platform does instant simultaneous courier swaps, likely because couriers aren't device technicians and the fraud surface (swap a damaged unit into the box) is severe. | Lean: hold the **instant-swap mechanic** specifically; the AI photo/sensor appraisal concept on its own may still be worth pursuing on a conventional mail-in model instead. | Before any implementation is scheduled | — |
| Q40 | **HOLD — Automated Price Drop Protection has no anti-gaming design** (`38` section 3.6): current spec has exclusions for clearance stock, tiered sales, and sub-$1 changes, but nothing addresses the obvious abuse vector — a seller (or buyer-seller collusion) temporarily dropping a price to trigger mass automatic wallet refunds, then raising it back. "Automatic, unconditional, no human review" is exploitable as specced. | Lean: **not buildable as currently specced** — needs a documented fraud-prevention design (rate limits, anomaly detection on the triggering price change, human review above a threshold) before this moves past planning. | Before any implementation is scheduled | — |
| Q41 | ~~**Dropshipping policy**~~ **Decided 2026-12-29**: allowed with rules. The seller is fully responsible for delivery time, returns and quality; no other shop's name or invoice is in the box. The rules go into the seller agreement and the shop rules (the owner's legal texts). No new code was decided. | Decided: allowed with rules | Before launch (legal texts) | 2026-12-29 |

## B. Risk register

Likelihood (L) / Impact (I): 1–5. Score = L×I. Mitigations are the plan.

| ID | Risk | L | I | Score | Mitigation | Owner |
|----|------|---|---|-------|-----------|-------|
| R1 | **Over-engineering**: building 12 microservices before product-market fit; team drowns in distributed-systems overhead | 4 | 4 | 16 | Modular monolith first (ADR-0003); hard module boundaries; extract only on trigger; `02` section 1. **Note (2026-10-28)**: the AI layer (`37` — vector DB, RAG/LLM orchestration) and live-shopping (`36` — video transcoding, WebSocket broadcast infra) add substantial new ops burden relative to the current lean Postgres/Redis/BullMQ stack; weigh against this risk before scheduling either, not just against their own phase slot. | — |
| R2 | **Money bugs**: oversell, double charge, wrong refund, unbalanced ledger, lost webhook | 3 | 5 | 15 | Double-entry ledger; saga + compensation; idempotency keys; outbox/inbox; atomic stock decrement; property tests + mutation tests on money modules (`19` section 3); reconciliation job (`13` section 8) | — |
| R3 | **Payment provider limitations** discovered late (no marketplace split, region gaps, capture rules) | 3 | 5 | 15 | `PaymentProvider` abstraction; spike/POC the chosen provider in Phase 0–1 before committing checkout design; keep self-escrow fallback path documented | — |
| R4 | **SEO underperforms** (faceted-nav crawl traps, thin pages, CWV fails, dup content) | 3 | 4 | 12 | `10` rulebook; CI guards (noindex on money pages, JSON-LD valid, sitemap builds); Lighthouse-CI gate; Search Console monitoring; curated facet pages only | — |
| R5 | **Seller payout fraud** (change bank → cash out → vanish) | 3 | 4 | 12 | KYC; bank-change cool-off + re-verify; payout delay T+N after delivery; rolling reserve for new sellers; velocity + dispute monitoring; payout holds (`13` section 6, `16` section 6) | — |
| R6 | **Flash-sale / launch traffic spike** melts DB or causes oversell | 3 | 4 | 12 | Load + spike tests (`19` section 7); cache stampede protection (`14` section 6); atomic decrement; autoscaling with tested targets; queue-based smoothing; read replicas | — |
| R7 | **Catalog quality collapse** (duplicate/counterfeit/spam listings) hurts trust + SEO | 3 | 4 | 12 | Product/Offer split; moderation queue; duplicate detection; image/text auto-moderation; report flow; seller trust gating (`11` section 1, `16` section 6) | — |
| R8 | **Scope creep** delays MVP indefinitely | 4 | 3 | 12 | Explicit MVP cut line (`21`); out-of-scope list (`00` section 5); phase exit gates; ADRs to force decisions | — |
| R9 | **Distributed data drift** (search index, read-model copies, balances out of sync) | 3 | 3 | 9 | Event versioning + idempotent consumers; full-reindex + repair jobs; reconciliation; ledger is single source for balances | — |
| R10 | **Review/rating manipulation** damages trust | 3 | 3 | 9 | Verified-purchase only; velocity + device/IP clustering; moderation queue; graph analysis later (`16` section 6) | — |
| R11 | **PII / data breach** (buyer addresses, KYC, tokens) | 2 | 5 | 10 | Encryption at rest + field-level for sensitive; data minimization (sellers see only their sub-order ship-to); secret manager; SAST/DAST; pen test; least-privilege IAM; log redaction (`16` section 7) | — |
| R12 | **Account takeover** (buyer or seller) | 3 | 4 | 12 | Refresh rotation + reuse detection; MFA (mandatory for staff/sellers); new-device alerts; step-up on payout/bank/email change; breached-password check (`16` section 1) | — |
| R13 | **Vendor lock-in** (payments, search, cloud managed services) | 3 | 3 | 9 | Abstractions (`PaymentProvider`, `SearchService`, `TaxService`); IaC; standard protocols (OTel, S3 API, SQL); document exit cost per vendor | — |
| R14 | **Cost overrun** (search cluster, CDN egress, provider fees, over-provisioned k8s) | 3 | 3 | 9 | Cost observability + attribution (`18` section 11); lean autoscale floors; spot for non-critical; monthly review; per-order cost KPI | — |
| R15 | **Migration causes downtime / data loss** as schema evolves | 2 | 4 | 8 | Expand/contract migrations; rehearse on prod-sized clone; forward-only; PITR backups; never breaking migration + dependent code in one deploy (`17` section 6) | — |
| R16 | **Regulatory / tax mistakes** (marketplace facilitator, VAT/GST, sanctions) | 3 | 4 | 12 | Resolve Q1/Q11/Q24 early; abstract tax; legal review before launch; sanctions screening vendor; per-jurisdiction config | — |
| R17 | **Realtime layer instability** (connection storms, memory, deploy drops) | 2 | 3 | 6 | Separate deployable; Redis adapter; connection caps; graceful drain; polling fallback; load test connections (`15` section 1) | — |
| R18 | **Key-person / knowledge silos** given breadth of system | 3 | 3 | 9 | This `plan/` + ADRs + per-service runbooks; pairing on money/auth/RBAC; mandatory review on critical areas | — |
| R19 | **Notification spam / poor deliverability** harms brand + engagement | 2 | 3 | 6 | Preferences + digests + quiet hours; transactional/marketing split; SPF/DKIM/DMARC + dedicated domain; bounce/complaint handling; provider failover (`15` section 2) | — |
| R20 | **Test suite rot / flakiness** erodes CI trust, slows delivery | 3 | 3 | 9 | Right-layer testing; Testcontainers for realism; quarantine flaky with owner+deadline; coverage floors as floors not goals (`19`) | — |
| R21 | **UI Popover & Dropdown Boundary Collision**: Portaled selects/popovers inside modals overflowing dialog boundaries onto backdrops on narrow/desktop viewports | 2 | 2 | 4 | Two-layer defense: (1) Systemic reactive `ModalBoundaryContext` in `@shopnetic/ui` automatically binds the enclosing `ModalContent` DOM node as `collisionBoundary` (`collisionPadding: 8`) for all nested `SelectContent` components, verified across async mounts and sibling/nested modal transitions; and (2) localized cell/trigger flexbox containment (`min-w-0 flex-1` on triggers, `min-w-0` on parent cells in `ProductMediaDialog` and `ProductOptionsDialog`) to prevent flex blowout. | — |

## C. Assumptions to validate

- Sellers self-fulfil (no platform logistics) at launch. **Tension (2026-10-28, see
  Q37)**: `38`'s Community Pickup Points and Central Consolidation Hub both assume the
  platform operates physical logistics — on hold until Q37 is resolved, not scheduled
  against this assumption. **See Q41**: a seller may
  let a supplier send the item (dropshipping), under rules (decided 2026-12-29).
- Single currency, single locale, single primary region at launch.
- Physical goods only (no digital/downloadable, no subscriptions) at launch. **Note
  (2026-10-28)**: `36`'s Smart Re-Order Subscriptions is a recurring-billing feature
  that contradicts this at face value — already correctly deferred to a later phase,
  but this assumption will need a formal update (or an explicit "post-launch" carve-out)
  once/if subscriptions are actually committed to, rather than silently conflicting.
- One legal/tax jurisdiction for platform operations at launch.
- Team is comfortable with TypeScript across the stack (Next + Nest).
- Buyers accept creating an account to purchase (pending Q4). **Tension (2026-10-28)**:
  `38`'s Crowdsourced Split-Pay explicitly requires unauthenticated guest contributors
  to pay without an account — reconcile with however Q4 is ultimately decided before
  building split-pay.
- A marketplace-capable payment provider is available in the launch region (pending Q1/Q2).
