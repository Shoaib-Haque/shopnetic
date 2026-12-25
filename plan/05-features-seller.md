# 05 — Features: Seller

Status: ACTIVE (Phase 1: Onboarding & Shop Setup; Phase 2: Transactional & KYC Deferred)  
Related: `03-users-and-rbac.md`, `06-features-admin.md`, `07-data-model.md`, `12-cart-checkout-orders.md`, `13-payments-and-payouts.md`

---

## 1. Onboarding & Verification

### Phase 1 (Active) vs. Phase 2 (Deferred) Scope Partition

- **Phase 1 (Active — Implemented)**:
  - Seller portal onboarding gate in `apps/seller` (`/[locale]/onboarding`).
  - 3-step registration wizard: Legal Entity details, Shop profile with live debounced slug uniqueness validation, and Review & Submit.
  - Client-side form persistence (scoped to authenticated `accountId`), with zero DB writes or slug claims until the final "Submit Application" action.
  - Atomic backend creation at `draft` followed immediately by the guarded transition to `in_review` via the single state transition choke point.
  - Reviewer feedback loop: "Changes Requested" (`in_review -> draft`) persists mandatory feedback in `Seller.lastReviewNote`, displayed prominently in the portal with resubmission support (`draft -> in_review`).
  - Pure RBAC grant invariant: `Grant { role: 'SELLER', scopeType: 'seller', scopeId: seller.id }` exists if and only if `status === 'approved'`.
  - Active shop management: Storefront profile editing (display name, description, branding) and vacation mode toggle (`vacationUntil`).
- **Phase 2 (Active — Implemented 2026-11-13)**:
  - Bulk CSV Import & Export for offers and stock via shared BullMQ async queue engine.
  - Catalog Health & Buy Box Standing analytics (win rate %, listing completeness %, inventory breakdown with zero competitor data leakage).
  - KYC document upload pipeline (Government ID, Business Registration, Tax ID) with signed HMAC storage URLs and rejection resubmission loop.
  - Seller KYC verification status is decoupled from `Seller.status === 'approved'`.
- **Phase 3 (Deferred — Checkout/Orders Milestone)**:
  - Seller Health / Performance metrics engine (ODR, LSR, CR, VTR): built in `53` SD0 (2026-12-24, not yet checked on review); enforcement ladder built in `53` SD1 (2026-12-24, not yet checked on review).
  - Payout bank account routing and automated ledger disbursement.

---

### Onboarding State Machine & Lifecycle Invariants

The seller onboarding lifecycle operates strictly within the real 6-state `SellerStatus` enum (`draft`, `in_review`, `approved`, `suspended`, `offboarding`, `closed`) defined in PostgreSQL schema and `@shopnetic/contracts`:

```mermaid
stateDiagram-v2
    [*] --> draft: Wizard in progress (Client Session)
    draft --> in_review: Submit / Resubmit (Clears lastReviewNote)
    in_review --> approved: Admin Approves (Mints SELLER Grant)
    in_review --> draft: Admin Requests Changes (Mandatory reason -> lastReviewNote)
    in_review --> closed: Admin Denies Application (Terminal)
    approved --> suspended: Disciplinary Action (Revokes SELLER Grant)
    suspended --> approved: Reactivation (Restores SELLER Grant)
    approved --> offboarding: Voluntary / Involuntary Offboarding
    suspended --> offboarding: Offboarding from Suspension
    offboarding --> closed: Account Closed (Terminal)
    closed --> [*]
```

#### Core Architectural Invariants

1. **No Orphaned Drafts in DB**:
   Unsubmitted wizard attempts remain strictly in client-side form state (backed by `sessionStorage` scoped by `accountId`). No DB rows or shop slug claims are created until the final "Submit Application" click, preventing abandoned attempts from clobbering shop slugs or creating DB clutter.
2. **Guarded Registration Choke Point**:
   `POST /seller/v1/register` creates the `Seller` with `status: 'draft'` and associated `Shop`, then immediately executes the internal guarded transition to `in_review` within the same atomic `prisma.$transaction`. This ensures `VALID_SELLER_STATUS_TRANSITIONS` remains the single enforced gate for every status change in the system, writing accurate `seller.created` and `seller.status_changed` outbox events.
3. **Single Source of Truth for Reason-Required Transitions (`REASON_REQUIRED_SELLER_STATUSES`)**:
   Enforced via a single shared constant in `@shopnetic/contracts` used by contract validation, backend service validation, and admin UI:
   ```ts
   export const REASON_REQUIRED_SELLER_STATUSES: readonly SellerStatus[] = [
     'draft',       // Changes requested by reviewer
     'suspended',   // Disciplinary suspension
     'offboarding', // Disciplinary or voluntary offboarding
     'closed',      // Denial or permanent account closure
   ] as const;
   ```
4. **Applicant Feedback & Moderation Reason Channel (`lastReviewNote`)**:
   When staff requests changes (`in_review -> draft`) or takes disciplinary/closure action (`approved -> suspended`, `approved -> offboarding`, `in_review / offboarding -> closed`), the mandatory reason is persisted to `Seller.lastReviewNote`. When the seller resubmits (`draft -> in_review`) or is reinstated/approved (`in_review / suspended -> approved`), `lastReviewNote` is automatically cleared back to `null` within the transition transaction so that stale reviewer notes never linger. When the seller visits the portal while in `draft` with an active note, `GET /seller/v1/me` exposes `lastReviewNote`, displaying a localized callout explaining the reviewer's feedback and allowing the seller to adjust and resubmit. In the Admin Panel, `SellerInspectModal` renders `lastReviewNote` prominently under Status Moderation whenever present.
5. **Pure RBAC Grant Invariant**:
   A `Grant` with `Role.SELLER` (`scopeType: 'seller', scopeId: seller.id`) exists if and only if `status === 'approved'`. On every transition, the grant is recomputed: upserted on `approved`, and purged on any other status (`draft`, `in_review`, `suspended`, `offboarding`, `closed`).
6. **Offer & Buy Box Eligibility Guard on Seller Suspension/Status Change**:
   - Buy Box calculation (`BuyboxService.recalculate`) and public storefront offer listings (`OfferService.listByVariant`/`listByProduct`) filter for `seller.status === 'approved'`. Offers from non-approved sellers are immediately disqualified from winning the Buy Box and hidden from public storefront views.
   - Transitioning a seller away from or into `approved` (`SellerService.updateStatus`) automatically queries all distinct variant IDs associated with the seller's offers and triggers transactional Buy Box recalculations for each variant.
   - This preserves the seller's original offer state (`active` vs `paused`) without destructive status overwrites, so that upon reactivation to `approved`, active offers immediately become eligible again without losing prior seller configurations.
7. **Reapplication Boundary**:
   - Fixable applications transition `in_review -> draft` ("Changes Requested"), allowing the applicant to correct their information and resubmit.
   - Fraudulent or banned applicants transition `in_review -> closed` ("Denied"). Because `closed` has zero outgoing transitions and `Seller.accountId` is unique, closed accounts are permanently barred from selling.

---

### Onboarding Steps

| Step | Scope | Notes / Edge Cases |
|------|-------|--------------------|
| **1. Authenticate & Onboarding Gate** | Phase 1 | Authenticated marketplace account (`plane: 'marketplace'`). If `GET /seller/v1/me` returns `null`, user is routed to `/onboarding`. |
| **2. Legal Entity Details** | Phase 1 | Collects `legalName`, entity `type` (`business` vs. `individual`), and 2-letter ISO `country` code. |
| **3. Shop Profile & Slug** | Phase 1 | `displayName`, `slug` with live debounced uniqueness check (`GET /seller/v1/shops/check-slug`), `description`, and optional `logoUrl` / `bannerUrl`. |
| **4. Review & Submit Application** | Phase 1 | Summary review; atomic submit creates `draft` and transitions to `in_review`, writing outbox events and audit log. |
| **5. Application Under Review** | Phase 1 | Displays pending review screen while awaiting staff moderation in Admin panel. Read-only view with support guidance. |
| **6. Changes Requested & Resubmission** | Phase 1 | If staff transitions `in_review -> draft`, displays prominent alert with `lastReviewNote`. Seller updates form and clicks "Resubmit Application" (`draft -> in_review`). |
| **7. Approval & Grant Minting** | Phase 1 | Staff approves in admin; `SellerService.updateStatus` mints `SELLER` grant; seller gains immediate access to active shop dashboard. |
| **8. KYC & Identity Documents** | Phase 2 | Government ID, business registration certificate, tax ID proof. Upload to secure storage and review queue. |
| **9. Bank & Payout Details** | Phase 2 | Bank routing, IBAN, micro-deposit verification. |

---

## 2. Shop Management

- **Storefront Profile & Branding**: Edit display name, description, logo URL, banner URL via `PATCH /seller/v1/me/shop`.
- **Vacation Mode (`vacationUntil`)**: Date picker to pause buyer orders temporarily without de-listing products.
- **Ownership Scoping**: All mutations require `assertCan(actor, Permission.SHOP_MANAGE, { sellerId })`, ensuring sellers can only modify their own shop.
- **Policies (Phase 2)**: Shipping zones, return windows, cancellation rules, warranty terms.
- **Multi-Warehouse Shipping (Phase 2)**: Origin addresses and warehouse assignments.
- **Team Members (Phase 3)**: Sub-users with scoped seller permissions (`staff` role scoped to `seller:{id}`).

---

## 3. Catalog & Offers

| Feature | Notes / Edge Cases |
|---------|--------------------|
| **Find/attach to existing product** | Search catalog; if product exists, create an **offer** (price, condition, stock, handling time). Maximum handling time is strictly capped at 5 days (`HANDLING_DAYS_MAX = 5`, plan/42 OL-D11). Prevents duplicate catalog entries. Enforces single-sequence protection (`searchSeqRef`) against race conditions, and filters out products with 0 active variants to avoid dead-end cards. |
| **Propose new product** | If not in catalog: submit product data + up to 8 photos (`54` SR-T18; JPEG, PNG, WebP, AVIF; first one is the main photo; under 1000 px on the shorter side only a warning) → Catalog moderation queue. Approved → becomes base product; seller's offer attaches. Requires `PRODUCT_PROPOSE` (`product:propose`) permission (backfilled via migration `20261113110000_backfill_product_propose_permission`). Propose modal renders full hierarchical category breadcrumbs (`Parent > Child > Grandchild`), dynamically supports category `brandRequirement` (`required`, `optional`, `none`) with active brand selection, and renders inline error callouts on API rejection. The category picker is the shared searchable `CategoryCombobox` from `@shopnetic/ui` (same as the admin product form); if the category or brand list fails to load, the modal shows a message with Try again instead of an empty dropdown (2026-11-30). |
| **My proposals & resubmit** | `/proposals` (sidebar: Catalog > Proposals) lists the seller's proposals (`GET /seller/products/proposed`) with status (Pending review / Approved / Rejected / Not submitted), the reviewer note (`lastReviewNote`) and last update. A rejected (`draft`) proposal has **Edit and resubmit**: `PUT /seller/products/proposed/:id` with title, brand, description, base price and `expectedUpdatedAt`; status goes back to `pending`, the note is cleared, audit action `catalog.product_resubmitted`. Category and SKU stay as proposed (a wrong category means proposing a new product). Only the owning seller (else 404) and only from `draft` (else 409 `PRODUCT_NOT_RESUBMITTABLE`); a stale `expectedUpdatedAt` is 409 `CONFLICT` (2026-11-30). |
| **Variants** | Choose variant axes (size, color…). Stock + price per SKU. Proposals automatically create initial default active variant with custom or generated SKU. |
| **Media** | Images (min/max dimensions, no watermarks), alt text, ordering; optional video. |
| **Pricing** | New offers are priced in **USD only** (`OFFER_CURRENCY_CODES`, `offerCurrencySchema` in `@shopnetic/contracts`) because cart and checkout take USD only (`CURRENCY_MISMATCH`); create, update and the CSV import all reject other currencies. Older non-USD offers still read and stay editable (the currency is not resent unless changed). Base price, sale price + optional schedule (`saleStartsAt` / `saleEndsAt`), MSRP/compare-at, min-order-qty, max-per-order. Open-ended sales (`salePriceMinor` with `null` dates) are explicitly supported; when dates are provided, `saleEndsAt > saleStartsAt` is strictly enforced. |
| **Inventory & Warehouses** | Per SKU per warehouse. Safety stock, backorder toggle, restock date. Warehouses maintain canonical list ordering (`isDefault: desc`, `createdAt: asc`) across server responses and optimistic UI updates. Deleting a warehouse is blocked if allocated stock rows exist. |
| **Bulk ops** | CSV/XLSX import & export, template download, dry-run with row-level errors, async job with progress + report. |
| **My Offers list paging** | First page of 20 from the server, then the next page loads when the bottom of the table scrolls into view (cursor from `meta.nextCursor`), with a Load more button and Try again on a failed page. A filter or search change resets to page one and drops late replies for the old filter (2026-11-30). |
| **Offer status & Zero-Stock Guard** | `active / paused / out_of_stock / under_review / suppressed`. Seller offer creation binds strictly to `sellerCreateOfferRequestSchema` (omitting `status` and `sellerId`), preventing zero-stock bypass or unauthorized status self-assignment. Offers created with `initialStock = 0` (or without an attached warehouse) safely initialize as `out_of_stock`. Stock updates return authoritative `offerStatus` in `StockLevel` response to eliminate client/server drift. "All Offers" tab transmits explicit `status=all` to bypass the `active` query default. |
| **Buy-box / ranking hints** | Explain why an offer isn't winning via `getOfferBuyboxStanding`: evaluated strictly against real factors (`price` -> `stock` -> `handlingTime` -> fallback to `stock`), never leaking competitor identities or fake metrics. An offer that is paused, under review or suppressed returns `offerNotActive` with its `offerStatus`, and the dialog says why it cannot compete (2026-11-30). The stock-update response carries `isBuyboxWinner`, so the My Offers Buy Box column updates after Adjust Stock without a reload. |
| **Audit Log Entity Resolution** | Mutations on `warehouse`, `offer`, and `stock` record append-only audit entries with clean, unprefixed target resolution (`warehouse: <name>`, `offer: <Product Title> — <Variant SKU> [<Seller>]`, `stock: <Product Title> — <Variant SKU> @ <Warehouse Name>`), including composite target IDs without duplicated entity-type prefixes. |

---

## 4. Order Fulfilment

> **2026-11-24:** see `42`: manual confirm with an auto-accept switch, pack, pickup by platform delivery staff, seller cancel with a reason before pickup. Carriers, tracking and partial shipments are out of scope.

| Feature | Notes / Edge Cases |
|---------|--------------------|
| **Sub-order queue** | Filter by status, SLA countdown (handling-time breach highlighted). |
| **Accept / confirm** | Optional auto-accept (`seller.shop.auto_accept_orders` boolean flag, plan/42 OL-D1). When enabled, incoming sub-orders transition to `confirmed` automatically at placement time. Reject with reason → refund saga for that sub-order. |
| **Pack & ship** | Mark packed → shipped; enter carrier + tracking (or buy label via Shipping integration). Print packing slip / invoice. |
| **Partial shipment** | Ship available items now, rest later; each shipment tracked separately. |
| **Cancellations** | Buyer-initiated (pre-ship) auto-approved; seller-initiated needs reason; both trigger refund + stock return + metric hit. |
| **Returns / RMA** | Approve/deny per policy; generate return label; on receipt inspect → refund/replace/deny (deny can be disputed). |
| **Delivery confirmation** | From courier webhook or manual; starts review window and escrow-release timer. |

---

## 5. Promotions (Within Platform Rules)

- Seller coupons: code or automatic, %/flat, min spend, usage caps (total/per buyer), date window, eligible products/collections.
- Participate in platform campaigns (opt-in, accept discount funding split).
- Flash sales / time-boxed price drops.
- Guardrails: platform sets max discount %, blocks below-cost if configured, Admin can pull non-compliant promos.

---

## 6. Finance

| Feature | Notes |
|---------|-------|
| **Balance overview** | Available, pending (in escrow), on-hold (disputes), lifetime (`/[locale]/balance`). |
| **Payout setup (Stripe Connect)** | `StripePayoutsCard` on `/[locale]/balance` (Express onboarding requesting `card_payments` + `transfers`, so Stripe asks for merchant details alongside payout bank details; status, due items, Express dashboard link) + `/[locale]/dashboard` setup banner until ready (hidden when `PAYMENT_PROVIDER` is not `stripe` or country is unsupported). See `plan/44`. |
| **Transaction ledger** | Every sale, fee, commission, refund, adjustment, payout — from the double-entry ledger, read-only. |
| **Fees breakdown** | Commission (category-based + overrides), payment processing, optional listing/shipping-label fees. |
| **Payout schedule** | Weekly, T+N after delivery. Next payout date + projected amount. |
| **Statements / invoices** | Monthly PDF; tax summary; downloadable CSV. Built 2026-12-07 in `45` P5 as monthly PDF + CSV statements (balances and entries); tax summary comes with `33`, invoices later. |
| **Reserves** | Platform may hold a rolling reserve for new/high-risk sellers. |

---

## 7. Analytics & Insights

- Sales over time, units, AOV, conversion, traffic (views → add-to-cart → order).
- Best/worst sellers, low-stock, aging inventory.
- Quality metrics: rating, on-time-ship %, cancellation rate, return rate, dispute rate, response time.
- Search terms leading to their products; "customers also viewed".
- Downloadable reports; scheduled email digests.

---

## 8. Account Standing & Enforcement

- Health score from quality metrics; thresholds → warning → listing suppression → suspension → offboarding.
- Appeals flow to Trust & Safety / Admin.
- Suspension: listings hidden, no new orders, existing orders must still be fulfilled or refunded; payouts held pending resolution.
- Offboarding saga: stop new orders → settle open orders → final payout after hold period → archive shop.
- Built in `53` SD1 (2026-12-24, not yet checked on review): rules and timing in `53` SD-P3, SD-P4, SD-P10, SD-P11 and SD-T10 to SD-T17.

---

## 9. Seller Support

- Reply to buyer messages (SLA tracked), canned responses.
- Respond publicly to reviews.
- Open tickets with platform support.
- Dispute console: submit evidence, accept/counter resolution.

---

## 10. Notifications to Sellers

- New order, cancellation, return request, message, payout sent, low stock, policy/agreement change, listing moderation result, health-score threshold, dispute update. Per-channel preferences.

---

## 11. Master Architectural Blueprint (2026 Edition) Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/comprehensive_architectural_blueprint_2026_10_28.md` represent capabilities not yet present in Shopnetic's Phase 1 Seller Portal implementation and are formally flagged for subsequent phases:

1. **[FLAGGED - Missing Implementation] Seller Health & Performance Metrics Engine (Blueprint Entity 2.7)**:
   - *Current State*: Basic account status (`draft`, `in_review`, `approved`, `suspended`, `offboarding`, `closed`). No performance calculation.
   - *Blueprint Specification*: Continuous automated evaluation of core seller operational metrics:
     - **Order Defect Rate (ODR)**: Negative feedback, A-to-Z claims, and credit card chargebacks (Target: < 1.0%).
     - **Late Shipment Rate (LSR)**: Orders shipped past the declared handling-time window (Target: < 4.0%).
     - **Pre-Fulfillment Cancellation Rate (CR)**: Seller-initiated cancellations before shipping (Target: < 2.5%).
     - **Threshold Enforcement**: Automated warning alerts, Buy-Box eligibility suppression, and automated disciplinary status transitions (`approved -> suspended`) with mandatory appeal workflows.

2. **[FLAGGED - Missing Implementation] Multi-Dimensional Sales Reporting Suite (Blueprint Entity 2.3, 6)**:
   - *Current State*: Minimal placeholder dashboard with shop status and settings.
   - *Blueprint Specification*: Comprehensive seller reporting suite providing:
     - Shop-wide, product-wise, and category-wise sales volume, gross revenue, net payout, and unit velocity.
     - Custom and preset date range filters (Daily, Weekly, Monthly, Yearly, Custom range).
     - Interactive visual charts (revenue trends, units sold, conversion rate) and exportable reports (CSV, PDF).

3. **[FLAGGED - Missing Implementation] KYC & Document Verification Pipeline (Blueprint Entity 2.4)**:
   - *Current State*: Text fields for legal entity name, entity type, and country; no file uploads.
   - *Blueprint Specification*: Document upload pipeline for government-issued photo ID (passport / driver's license), official company registration certificates, and bank account verification statements. Includes staff verification queue in Back Office with document status tracking (`pending`, `verified`, `rejected_resubmit_needed`).

4. **[FLAGGED - Missing Implementation] Automated Payout & Rolling Reserves (Blueprint Entity 2.6)**:
   - *Current State*: No financial ledger or automated payout scheduler in `apps/seller`.
   - *Blueprint Specification*: Automated fund disbursement engine enforcing a mandatory rolling reserve hold (e.g. 14-day hold post-delivery confirmation) to absorb returns and chargebacks before releasing funds. Integration with payment gateway split-settlement rails (e.g. Stripe Connect Custom / Express).

5. **[Building, `53` SD5/SD6] Seller Staff Sub-Accounts & Scoped RBAC (Blueprint Entity 2.8)**:
   - *Current State*: Backend built 2026-12-25 (`53` SD-T37 to SD-T44): one owner and up to 10 members per shop, five roles with ticks. The team pages come with SD6. The roles below are the first idea; `53` SD-P5 replaces them.
   - *Blueprint Specification*: Multi-user delegation for merchant organizations. Store owners can invite sub-users with scoped seller roles (`Grant { role: 'SELLER_PACKER', scopeType: 'seller', scopeId: sellerId }`):
     - **Warehouse Packer**: Read orders, print packing slips, enter tracking numbers.
     - **Inventory Clerk**: Adjust stock allocations, receive shipments.
     - **Financial Accountant**: Read-only ledger, export payout reports, tax statements.

6. **[FLAGGED - Missing Implementation] Tiered Commission & Platform Fee Engine (Blueprint Entity 2.5)**:
   - *Current State*: No dynamic commission calculation.
   - *Blueprint Specification*: Platform monetization engine supporting category-specific commission percentages (e.g. 15% Apparel, 8% Electronics), fixed per-order transaction fees, referral fees, and optional monthly store subscription plans.

7. **[FLAGGED - Missing Implementation] Factory-to-Doorline Provenance & Certifications Management (Blueprint Differentiator 7, Plan 38)**:
   - *Current State*: Sellers input basic shop profile information and product listing metadata.
   - *Specification*: Seller portal module allowing verified manufacturers and brands to register tier-1 supply chain facilities (`catalog.supply_chain_node`), upload third-party ethical audit certificates (BSCI, SMETA, ISO 14001), and attach verified milestone journeys to product listings.

8. **[FLAGGED - Missing Implementation] Consolidation Hub Cross-Docking Manifests & Inbound Tracking (Blueprint Differentiator 5, Plan 38)**:
   - *Current State*: Sellers ship directly to the buyer's home address.
   - *Specification*: Regional cross-docking dispatch where sellers receive single-shipment labels to route multi-vendor order items to the central platform sorting hub (`logistics.cross_dock_hub`), with inbound scanning status and delivery SLA tracking.

---

---

## 12. Seller Portal UX refresh (owner, 2026-11-19) — planned for the next seller-portal phase

Not built yet. Do these when work returns to `apps/seller`; tokens and `@shopnetic/ui` only, motion via `@shopnetic/ui/motion`, `prefers-reduced-motion` respected.

1. **Dashboard:** KPI tiles (sales, orders, AOV, Buy Box win rate) with change vs. previous period, sales/orders sparklines, alert cards (low stock, offers out of stock, pending actions). Real numbers come with section 7 / section 11 item 2.
2. **Data tables:** column sort, density toggle, saved views, sticky header, inline edit of price and stock, bulk-select action bar.
3. **Keyboard:** ⌘K command palette (go to page, find offer/SKU, quick actions) and documented shortcuts.
4. **Feedback:** optimistic updates on offer/stock edits with rollback; soft-delete with undo toasts (CODING-RULES G8/G9).
5. **Onboarding delight:** progress ring + setup checklist, a short success moment on approval.
6. **Notification centre:** bell with unread count and live updates (needs `15` realtime; section 10 events).
7. **Shell & theme:** collapsible sidebar matching admin: **built 2026-11-30** (`features/common/shell`: top bar with shop name, bell and account menu; sidebar groups Overview, Sales, Catalog, Promotions, Settings; icon rail saved per browser; drawer on mobile; signed-out pages get a small public header). Dark mode toggle still open.
8. **Mobile-first task views:** check orders, adjust stock, reply to buyers from a phone (390px), 44px targets.

## UI Tests Specification (Seller Portal Onboarding & Shop Setup)

### Comprehensive Seller Portal UI Test Suite (Sorted & Grouped)

Verified in `apps/seller` (port 3001) against `apps/api` seller services (`SellerService`, `SellerCatalogController`).

```
Group 1: Onboarding Gate & Route Guards
Group 2: Multi-Step Registration Wizard & Live Slug Validation
Group 3: Application Review Status, Feedback Loop & Resubmission
Group 4: Approved Shop Management & Dashboard
Group 5: Warehouses & Fulfillment Locations Management
Group 6: Offers Management & Catalog Search
Group 7: Inventory Stock Adjustments & Private Buy-Box Standing
Group 8: Brand-New Product Proposal & Moderation
Group 9: Network, Loading & Resiliency Tests
```

---

#### Group 1: Onboarding Gate & Route Guards

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Unauthenticated Access Redirect | Auth guard (`/onboarding`) | Access `/en/onboarding` while logged out. | Redirects to `/en/login` with `returnTo=/en/onboarding`. | `tmp/seller/onboarding/01-auth-redirect.png` |
| **1.2** | Unonboarded Buyer Gate | Root gate (`/`) | Log in as buyer without seller profile; navigate to `/`. | `GET /seller/v1/me` returns `null`; automatically routes to `/en/onboarding`. | `tmp/seller/onboarding/02-onboarding-welcome.png` |
| **1.3** | Existing Seller Redirection | Root gate (`/onboarding`) | Log in as an approved seller; navigate to `/en/onboarding`. | `GET /seller/v1/me` returns approved seller; routes to main dashboard (`/en/dashboard`). | `tmp/seller/onboarding/03-dashboard-redirect.png` |

---

#### Group 2: Multi-Step Registration Wizard & Live Slug Validation

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Step 1: Legal Entity Validation | Wizard Step 1 (`/onboarding`) | Enter invalid legal name (<2 chars) or blank country; attempt Next. | Inline validation errors display; "Continue" button blocked until fields valid. | `tmp/seller/onboarding/04-step1-legal-validation.png` |
| **2.2** | Step 1 to Step 2 Navigation | Wizard Step 1 $\rightarrow$ Step 2 | Fill valid legal name, select entity type (`business`), enter country (`FR`); click "Continue". | Advances to Step 2; step indicator highlights Step 2; data retained in client state. | `tmp/seller/onboarding/05-step2-shop-profile.png` |
| **2.3** | Step 2: Real-Time Slug Check (Taken) | Wizard Step 2 (Slug input) | Type an existing shop slug (e.g. `apex-goods`) into the slug field. | Debounces query to `GET /seller/v1/shops/check-slug`; shows inline error ("This shop URL is already taken"); "Continue" disabled. | `tmp/seller/onboarding/06-slug-taken-error.png` |
| **2.4** | Step 2: Real-Time Slug Check (Available) | Wizard Step 2 (Slug input) | Type a unique shop slug (e.g. `nouveau-artisan`). | Shows green checkmark ("Shop URL is available"); "Continue" enabled. | `tmp/seller/onboarding/07-slug-available-ok.png` |
| **2.5** | Step 3: Summary Review & Agreement | Wizard Step 3 (Review & Submit) | Review entered legal info and shop profile; toggle agreement checkbox. | Summary renders accurately; "Submit Application" activates only when terms accepted. | `tmp/seller/onboarding/08-step3-review-submit.png` |
| **2.6** | Atomic Registration Submission | Submit Action | Click "Submit Application". | Calls `POST /seller/v1/register`; creates draft and transitions to `in_review`; redirects to `/en/onboarding/status`. | `tmp/seller/onboarding/09-application-submitted.png` |

---

#### Group 3: Application Review Status, Feedback Loop & Resubmission

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | "Under Review" Status Screen | Review status (`/onboarding/status`) | Navigate to portal with seller status `in_review`. | Displays informative "Application Under Review" card with submission date, shop summary, and estimated review time. | `tmp/seller/onboarding/10-status-under-review.png` |
| **3.2** | "Changes Requested" Feedback Banner | Feedback alert (`/onboarding`) | Staff sets `in_review -> draft` with reason "Please provide registered company legal name". Seller reloads portal. | Renders prominent warning banner displaying reviewer's note; form pre-populates with existing data for editing. | `tmp/seller/onboarding/11-changes-requested-banner.png` |
| **3.3** | Application Resubmission & Note Purge | Resubmit action | Seller corrects legal name and clicks "Resubmit Application". | Calls update transition moving `draft -> in_review`; `lastReviewNote` is automatically cleared back to null; status updates back to "Under Review". | `tmp/seller/onboarding/12-application-resubmitted.png` |
| **3.4** | Terminal Rejection / Denied Banner | Review status (`/onboarding/status`) | Staff sets `in_review -> closed`. Seller reloads portal. | Displays terminal "Application Denied" notice with contact support guidance; reapplication blocked. | `tmp/seller/onboarding/13-application-denied.png` |

---

#### Group 4: Approved Shop Management & Dashboard

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Approved Dashboard Landing | Dashboard (`/dashboard`) | Seller with `approved` status logs into portal. | Renders seller dashboard overview with shop status badge (`Approved`), quick links, and shop settings navigation. | `tmp/seller/shop/01-seller-dashboard.png` |
| **4.2** | Shop Profile Settings Form | Shop settings (`/settings/shop`) | Navigate to Shop Settings. | Displays form with display name, description, logo URL, banner URL, and vacation mode controls. | `tmp/seller/shop/02-shop-settings-form.png` |
| **4.3** | Vacation Mode Activation | Vacation toggle (`/settings/shop`) | Set vacation date to future date; submit. | Calls `PATCH /seller/v1/me/shop`; saves `vacationUntil`; displays success toast and active vacation banner. | `tmp/seller/shop/03-vacation-mode-active.png` |
| **4.4** | Optimistic Concurrency Guard | Shop settings save | Submit shop profile update with stale `expectedUpdatedAt`. | Catches 409 CONFLICT; renders localized conflict banner with "Reload" button. | `tmp/seller/shop/04-shop-settings-conflict.png` |

---

#### Group 5: Warehouses & Fulfillment Locations Management

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Warehouse List & Default Badge | Warehouse list (`/warehouses`) | Navigate to Warehouses page. | Renders warehouse cards displaying name, full address, and "Default" badge on primary facility. | `tmp/seller/warehouses/01-warehouse-list.png` |
| **5.2** | Create Warehouse Modal & Combobox | Add Warehouse modal | Click "Add Warehouse"; enter name, select country from searchable popover combobox, enter address. | Saves via `POST /api/seller/warehouses`; displays success toast; updates list immediately. | `tmp/seller/warehouses/02-warehouse-create.png` |
| **5.3** | Edit Warehouse & OCC Conflict | Edit Warehouse modal | Open edit on warehouse; enter updated name/address and save. | Saves via `PATCH /api/seller/warehouses/:id`; guards against concurrent updates with `expectedUpdatedAt`. | `tmp/seller/warehouses/03-warehouse-edit.png` |
| **5.4** | Delete Warehouse with Active Stock Guard | Delete action | Attempt to delete a warehouse that has inventory records with positive on-hand units. | Catches 409 `WAREHOUSE_HAS_STOCK`; displays dedicated explanation dialog guiding seller to clear or relocate inventory first. | `tmp/seller/warehouses/04-warehouse-stock-blocked.png` |

---

#### Group 6: Offers Management & Catalog Search

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **6.1** | Offers List with Filter Tabs & Debounce | Offers page (`/offers`) | Navigate to Offers; switch between "All", "Active", "Paused", "Out of Stock" tabs; enter search query. | Status tabs filter offers immediately; search queries debounce (300ms) with clean URL parameter synchronization. | `tmp/seller/offers/01-offer-list.png` |
| **6.2** | Catalog Search & Variant Selection | Find-or-Create modal | Click "Add Offer"; search catalog for product by name or brand; inspect variants. | Displays live matching products, variant selector with option chips, and "Select" action. | `tmp/seller/offers/02-catalog-search.png` |
| **6.3** | Create Offer with Pricing & Condition | Offer form modal | Fill standard price, optional sale schedule, condition, handling time, and initial inventory units. | Submits `POST /api/seller/offers`; creates offer and initial stock record; refreshes offers list. | `tmp/seller/offers/03-offer-create.png` |
| **6.4** | Duplicate Offer Prevention Guard | Create Offer action | Attempt to create an offer for a variant where the seller already has an existing active offer. | Catches 409 `DUPLICATE_OFFER`; renders prominent alert warning seller to edit existing listing instead. | `tmp/seller/offers/04-duplicate-offer-guard.png` |
| **6.5** | Quick Pause & Resume Actions | Offer row actions | Click pause icon on active offer; click play icon on paused offer. | Calls `PATCH /api/seller/offers/:id` flipping status; displays immediate feedback toast and updates status badge. | `tmp/seller/offers/05-offer-pause-resume.png` |
| **6.6** | Soft Delete with Confirm Dialog | Delete Offer modal | Click delete on offer row; confirm in confirmation modal. | Calls `DELETE /api/seller/offers/:id`; soft-deletes offer; removes from active listings. | `tmp/seller/offers/06-offer-delete.png` |
| **6.7** | Handling Days Limit | Offer form modal | Enter 6, -1, 1.5 and empty in Handling Time, then 0 and 5; save. | Invalid values show "Handling time must be an integer between 0 and 5 days." and send nothing; 0 and 5 save. | not run |

---

#### Group 7: Inventory Stock Adjustments & Private Buy-Box Standing

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **7.1** | Warehouse Stock Adjustment Modal | Stock modal | Click "Adjust Stock" on offer row; select facility; update on-hand units, safety stock, backorder toggle, restock ETA. | Calls `PUT /api/seller/offers/:id/stock/:whId`; saves stock levels; updates table metrics. | `tmp/seller/stock/01-stock-adjust-modal.png` |
| **7.2** | Stock-Driven Offer Status Auto-Sync | Stock adjustment to 0 | Adjust on-hand units to 0 (with backorder disabled) on active offer. | Transaction automatically flips offer status from `active` to `out_of_stock` in real-time. Restocking auto-activates offer. | `tmp/seller/stock/02-stock-auto-sync.png` |
| **7.3** | Private Buy-Box Standing Inspection | Buy-Box standing dialog | Click "Winning Buy Box" badge or "View Buy Box Standing" on offer row. | Displays seller's own Buy-Box standing and factor guidance (`price`, `handlingTime`, `stock`, `offerNotActive` for paused / under review / suppressed offers) without leaking competitor data; after Adjust Stock the Buy Box column updates in place. | `tmp/seller/buybox/01-buybox-standing.png` |

---

#### Group 8: Brand-New Product Proposal & Moderation

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **8.1** | Propose Product Trigger from Empty Search | Catalog search dialog | Search for a non-existent item; click "Propose Brand-New Product". | Opens Propose Product modal pre-populated with search query. | `tmp/seller/propose/01-propose-trigger.png` |
| **8.2** | Propose Product Submission | Propose Product modal | Select category, enter title, SKU, reference price, and description; click "Submit Proposal". | Calls `POST /api/seller/products/propose`; creates product in `pending` status with `proposedBySellerId`; creates initial SKU variant. | `tmp/seller/propose/02-proposal-submitted.png` |
| **8.3** | Back Office Moderation Review Queue | Admin Catalog > Products | Admin opens catalog products in Back Office; filters by `pending` proposals. | Displays proposed product with "3P Vendor Proposal" banner and attached seller shop attribution. | `tmp/seller/propose/03-admin-review-queue.png` |
| **8.4** | Admin Proposal Approval | Admin Product Review modal | Admin clicks "Approve Proposal" on pending product. | Validates category rules; transitions status to `active`; product becomes globally available for all sellers to list offers. | `tmp/seller/propose/04-admin-proposal-approved.png` |
| **8.5** | Admin Proposal Rejection with Notes | Admin Product Reject modal | Admin clicks "Reject", enters rejection feedback (e.g. "Missing standard safety certificates"). | Transitions product to `draft` with `lastReviewNote`; writes audit log event; vendor can see rejection note. | `tmp/seller/propose/05-admin-proposal-rejected.png` |
| **8.6** | Category search in Propose | Propose Product modal | Open the category picker, type "audio". | Only matching categories show, each with its full path ("Electronics > Audio > Headphones"); picking one shows it in the field. | `tmp/seller-fixes/04-category-search.jpg` |
| **8.7** | My proposals list | Sidebar > Catalog > Proposals | Open the page after proposing and after an admin rejection. | Each proposal shows category path, status badge (Pending review / Rejected / Approved) and the reviewer note. | `tmp/seller-fixes/05-proposal-rejected.jpg` |
| **8.8** | Edit and resubmit | Proposals > Edit and resubmit | On a rejected proposal, change the title and click "Resubmit for review". | Dialog shows the reviewer note, category locked, no SKU field; after save the row is Pending review with no note; admin audit log shows `catalog.product_resubmitted`. Pending/approved rows have no resubmit button. | `tmp/seller-fixes/06-resubmit-dialog.jpg`, `07-resubmitted-pending.jpg` |
| **8.9** | USD-only offers | Add Offer / Edit Offer | Open the currency picker on a new offer; edit an older non-USD offer. | New offer: only USD offered. Older offer: shows its own currency (locked) and saves without error. A CSV row with `JPY` is an error row. | not run |
| **8.10** | Offers load more on scroll | My Offers, seller with more than 20 offers | Scroll to the bottom of All Offers; then switch tab and scroll again. | More rows load at the bottom until all are shown (62 for the seed `admin@shopnetic.test` seller); no duplicates; a tab change starts again from page one. | `tmp/seller-fixes/02-offers-all-62-loaded.jpg` |
| **8.11** | Seller sidebar shell | Any signed-in page | Click each sidebar link; collapse the sidebar and reload; open the account menu and sign out; open at 390px width. | Current page is highlighted; collapsed rail stays collapsed after reload; sign out goes to login; on a phone the menu button opens a drawer. | `tmp/seller-fixes/01-shell-offers.jpg` |
| **8.12** | Photos on a proposal | Proposals > Propose new product, at 1366 and 390 px | Add three photos (one under 1000 px), move one, remove one, submit. Staff approve it. Then reject another one, open "Edit and resubmit", change its photos. | Previews with order buttons and "Main photo"; a warning on the small one; the list shows the main photo; the product page shows the photos in the same order after approval. Closing the form deletes photos that were not sent. | `tmp/seller/proposal-photos/` (resubmit with photos: integration test only) |
| **8.13** | Photo problems | Same form | Add a PDF, a text file named .jpg, a photo over 50 MB, a ninth photo; upload with 3 s delay, with a 500, and offline. | Each refused file is named or marked with its reason; Submit waits while photos upload; 500 and offline say so and "Try again" works; a failed photo holds the proposal back. | `tmp/seller/proposal-photos/uploading.png`, `offline.png` |

---

#### Group 9: Bulk CSV Offers Import & Export

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **9.1** | Template Generation & Download | Offers Toolbar > Import CSV | Click "Import CSV", then click "Download Template". | Downloads valid CSV template with required headers (`sku`, `gtin`, `warehouse_name`, `price`, `currency`, `on_hand_units`, `safety_stock`, `backorder_allowed`, `handling_time_days`, `condition`, `condition_notes`, `status`). | `tmp/seller/bulk/01-template-download.png` |
| **9.2** | Client-Side Pre-Flight Validation | Bulk Import Modal Dropzone | Drop empty file or file exceeding 5MB / non-CSV extension. | Immediately displays client-side validation error without network upload. | `tmp/seller/bulk/02-file-validation-error.png` |
| **9.3** | Dry-Run Syntax & Foreign Key Validation | Bulk Import Modal Dry-Run | Upload CSV with 1 valid row, 1 missing price, 1 invalid GTIN, 1 unknown warehouse. | Calls `POST /seller/v1/offers/bulk/dry-run`; reports total rows, valid rows, invalid rows, and detailed row-by-row error table. | `tmp/seller/bulk/03-dry-run-error-table.png` |
| **9.4** | Bulk Commit & BullMQ Queue Processing | Bulk Import Modal Commit | Click "Import Valid Rows (1)"; confirm commit. | Enqueues job to BullMQ `bulk-import` queue; polls `GET /seller/v1/offers/bulk/jobs/:id`; displays real-time progress bar; completes with success summary. | `tmp/seller/bulk/04-commit-progress-success.png` |
| **9.5** | Bulk Offers CSV Export | Offers Toolbar > Export CSV | Click "Export CSV" with active/paused filters applied. | Streams RFC-4180 CSV export of seller's offers and associated stock quantities with UTF-8 BOM. | `tmp/seller/bulk/05-export-csv-download.png` |
| **9.6** | Handling Days Limit in CSV | Bulk Import Modal Dry-Run | Dry-run rows with handlingDays 0, 5 and 6. | 0 and 5 are valid; 6 is an error row "handlingDays must be between 0 and 5". | not run |

---

#### Group 10: Catalog Health & Buy Box Standing Analytics

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **10.1** | Seller Dashboard Analytics Grid | Seller Dashboard (`/dashboard`) | Navigate to Seller Dashboard as approved vendor. | Fetches `GET /seller/v1/analytics/catalog-health`; renders Buy Box Win Rate %, Listing Completeness %, Total Available Units, and Offers Breakdown cards. | `tmp/seller/health/01-dashboard-analytics-grid.png` |
| **10.2** | Zero Competitor Data Leakage Invariant | Network response check | Inspect `GET /seller/v1/analytics/catalog-health` network response payload. | Verified: contains only seller's own win rate, missing media counts, and stock totals. Competitor merchant names, prices, and seller IDs are strictly absent. | `tmp/seller/health/02-zero-competitor-leakage.png` |
| **10.3** | Listing Completeness Score | Catalog Health Completeness Card | Check completeness score when offers are missing product media or descriptions. | Displays percentage score and count of items needing photo or description updates. | `tmp/seller/health/03-listing-completeness.png` |

---

#### Group 11: Seller Identity & KYC Document Verification

| # | Test Scenario | Target Feature / Route | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **11.1** | KYC Settings Tab & Document Overview | Shop Settings (`/settings/kyc`) | Click "Identity & KYC" tab in seller settings. | Renders 3 document requirement cards: Government ID, Business Registration, and Tax ID with current status badges. | `tmp/seller/kyc/01-kyc-settings-overview.png` |
| **11.2** | Presigned URL Upload & Submission | KYC Document Upload | Select valid JPEG/PNG/PDF (under 10MB); drop on card. | Requests presigned upload URL via `POST /seller/v1/kyc/upload-url`; PUT uploads binary buffer; calls `POST /seller/v1/kyc/submit`; flips document badge to "Pending review". | `tmp/seller/kyc/02-document-submitted.png` |
| **11.3** | Private Secure Preview | KYC Preview Button | Click "View Document" on submitted or verified document. | Fetches HMAC-signed view URL via `GET /seller/v1/kyc/documents/:id/view-url`; opens secure preview iframe/image. | `tmp/seller/kyc/03-document-view-url.png` |
| **11.4** | Rejection Feedback & Resubmission Flow | KYC Rejected Document Card | Reviewer rejects document with feedback ("Passport expired"). | Document card shows red alert with rejection reason and "Upload New Document" resubmission button. Submitting new document clears previous rejection. | `tmp/seller/kyc/04-rejection-resubmission.png` |
| **11.5** | Decoupled Approval Invariant | Seller Profile Status | Check seller offer creation and shop status when KYC is unsubmitted or pending. | Seller remains `approved` and is fully permitted to create offers, manage warehouses, and trade. KYC status is independent. | `tmp/seller/kyc/05-decoupled-approval.png` |

---

#### Group 12: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **12.1** | Initial Loading Skeletons | Inject 1500ms delay on `GET /seller/v1/me` and `GET /seller/v1/offers`. | Displays clean pulse skeletons across onboarding gate, offers table, and dashboard without layout shift. | `tmp/seller/resiliency/01-loading-skeleton.png` |
| **12.2** | Double-Click & Double-Submit Guard | Inject 1500ms delay on offer and warehouse mutations. | Save buttons immediately disable with active spinner; duplicate submissions prevented. | `tmp/seller/resiliency/02-submit-spinner-guard.png` |
| **12.3** | Slug Check Server Error Resiliency | Inject 500 status on `GET /seller/v1/shops/check-slug`. | Displays graceful warning ("Unable to verify slug availability right now") without blocking form input. | `tmp/seller/resiliency/03-slug-check-error.png` |
| **12.4** | Synthetic Server 500 Fault on Registration | Inject 500 status on `POST /seller/v1/register`. | Catches error envelope; renders localized inline error card with working "Try again" action. | `tmp/seller/resiliency/04-registration-500-error.png` |
| **12.5** | Offline Disconnection Guidance | DevTools offline mode during offer/stock management. | Displays localized `errors.offline` connection guidance notification. | `tmp/seller/resiliency/05-offline-guidance.png` |

---

## Changelog

- 2026-12-25 — Photos on proposals (`54` SR-T18): `POST /seller/v1/products/photo-upload-url` and `/photo-upload-discard`,
  `photos` on propose, resubmit and the proposals list. A shop can only use its own uploads. Tests 8.12, 8.13.
- 2026-12-03 — `44` S4/S4-fix: added Stripe Connect Express payout setup card on `/[locale]/balance` and setup banner on `/[locale]/dashboard` (hidden when `PAYMENT_PROVIDER` is not `stripe`).
- 2026-11-30 — Owner manual test F–J follow-ups: seller sidebar shell like admin (section 12 item 7), searchable category picker in Propose, My proposals page with edit and resubmit (`PUT /seller/products/proposed/:id`, `catalog.product_resubmitted`), My Offers load more on scroll, USD-only offers (contracts `offerCurrencySchema`), list-load error in Propose. UI tests 8.6–8.11.
- 2026-11-30 — Fixes from the owner's Seller Portal Phase 1 manual tests (Claude): Buy Box standing names a not-live offer (`offerNotActive` + `offerStatus`) instead of the generic text; Buy Box column updates after Adjust Stock (`StockLevel.isBuyboxWinner`); Create Offer header shows the product, variant and SKU; after a 409 on Edit Offer the dialog loads the latest saved offer and says so. Search freshness bug fixed in `11` (new offers now reach search).
- 2026-11-25 — `42` OL-4b: "Received back" (fine or damaged) for parcels that could not be delivered.
- 2026-11-25 — `42` OL-4a: printable parcel label with QR code; "Payment declined" on parcels that cannot be charged.
- 2026-11-25 — Seller orders built (`42` OL-3): `/orders`, `/orders/[id]`, auto-accept; UI tests are `42` section 13 group 1.
- 2026-11-25 — UI tests 6.7 and 9.6 (handling days 0–5) written (not run).
- 2026-11-24 — Section 4 points to `42`.
- 2026-11-19 — Added section 12: Seller Portal UX refresh (dashboard charts, tables, command palette, optimistic UI, onboarding, notification centre, dark mode, mobile), planned for the next seller-portal phase.
- 2026-11-13 — Implemented Seller Portal Phase 2 (Bulk CSV Import/Export, Catalog Health Analytics, KYC Document Upload Pipeline):
  - Phase 2a Bulk CSV Import/Export: Shared BullMQ async worker engine (`QueueName.BULK_IMPORT`), partial-failure tolerance (valid rows commit, invalid rows report line numbers and error reasons), storage service signed HMAC endpoints, 5MB file size limit and 2,000 row cap, Seller & Admin UI modals with progress bars and CSV export.
  - Phase 2b Catalog Health Analytics: `CatalogHealthService` computing Buy Box win rate %, listing completeness %, inventory breakdown, zero competitor data leakage guarantee, Seller dashboard widget, Admin inspect modal Section 1.5.
  - Phase 2c KYC Document Pipeline: Document types (`government_id`, `business_registration`, `tax_id`), status machine (`pending`, `verified`, `rejected_resubmit_needed`), presigned upload/view storage URLs with token signature verification, audit log FK resolution (`kyc_document`), Seller settings upload interface, Admin Back Office KYC review queue (`/sellers/kyc`) with inline document preview, instant approval, and mandatory rejection reason validation.
  - All Seller unit tests (24/24), Admin unit tests (839/839), and API integration tests (21/21) passing.
- 2026-11-13 — Implemented Seller Portal MVP roadmap milestone per plan/05 and plan/21:
  - Batch A: Scoped backend endpoints (`SellerCatalogController` at `/seller/v1/*`), warehouse delete stock guard (decision 4a: 409 `WAREHOUSE_HAS_STOCK`), stock auto-sync transaction (decision 4b: flips between `active` and `out_of_stock`), private buybox standing (decision 2: own standing only with zero competitor leakage).
  - Batch B: Seller UI Warehouses management (`apps/seller/src/features/warehouses/*`), searchable country combobox, warehouse CRUD with default badge and stock-blocked delete modal.
  - Batch C: Seller UI My Offers (`apps/seller/src/features/offers/*`), status tabs (`all`, `active`, `paused`, `out_of_stock`), debounced search, find-or-create flow with catalog search, price & sale schedule editor, duplicate offer guard (corner case #3).
  - Batch D: Stock adjustment modal with per-facility onHand/safetyStock/backorder/ETA, private Buy-Box standing inspector with factor guidance.
  - Batch E: Brand-new product proposal flow (`POST /seller/v1/products/propose`), database migration for `Product.lastReviewNote`, `Permission.PRODUCT_PROPOSE` RBAC grant, admin approval/rejection moderation actions.
- 2026-10-26 — Reconciled Seller Onboarding Architecture with the real 6-state `SellerStatus` machine (`draft`, `in_review`, `approved`, `suspended`, `offboarding`, `closed`): partitioned Phase 1 (active onboarding & shop setup) vs. Phase 2 (deferred KYC & payouts), established client-side wizard draft persistence (zero DB rows until submit), unified single source of truth for reason-required transitions (`REASON_REQUIRED_SELLER_STATUSES`), applicant feedback channel (`lastReviewNote`), pure grant invariant (`newStatus === 'approved'`), single registration transition choke point, and comprehensive 5-group UI Tests Specification.
- 2026-09-10 — Initial draft.
