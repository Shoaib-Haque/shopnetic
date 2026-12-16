# 06 — Features: Back Office (Service Admin / Admin / Super Admin)

Status: DRAFT
Related: `03-users-and-rbac.md`, `16-security.md`, `18-observability.md`

**Build progress:** built so far — **Admin Portal UI Shell** (`apps/admin`) with obfuscated
base path segment (`/[locale]/x7f2k9t3m1qp/`), collapsible sidebar, dark/light tokens,
and breadcrumbs; **Staff Management UI & API** (invite-only flow, role assignment, account
suspend/reinstate, TOTP reset, self-deprovisioning guard); **Staff Session Management UI**
(view active devices, remote revocation, bulk revoke all other sessions); **Audit Log Viewer**
(chronological events, actor/action/target/date filters with URL query sync, before/after JSON
diff modal, deep-link targeting to Staff and Category rows); and **Seller Management (Phase 1 Admin)**
(directory list with scroll load, 6-way status tabs with mobile select, debounced search, inspection modal
with shop/legal details and account email resolution, defense-in-depth status transitions, OCC 409 conflict
handling, and audit log deep-linking).
**Catalog Governance built so far:** Category tree management, Brand management with merge
tool, Option types & values, Value sets, Category-options mapping, Products, Variants,
Media gallery, and Offers & Stock management with Buy-Box winner diagnostics (see `plan/26`).
**Deferred:** Impersonation / "view as", four-eyes approval workflow for platform config,
customer support ticketing / dispute resolution queues, carrier/shipping config tables.

Shared shell: one admin app, one design system (same tokens as storefront,
denser layout), left-nav modules gated by permission. Every screen: search,
saved filters, bulk actions, CSV export, and an **activity/audit tab**.

## Cross-cutting back-office requirements

- **Audit log**: every mutation records actor, action, target, before/after diff,
  reason (required for destructive actions), IP, correlation id. Immutable,
  searchable, exportable. Super Admin sees all; lower tiers see their own +
  scope-relevant.
- **Impersonation / "view as"**: read-only view-as-buyer/seller for support,
  behind permission + audit + banner. Write-mode impersonation = Super Admin only,
  time-boxed, heavily logged.
- **Four-eyes**: config-flagged actions (delete admin, change commission,
  bulk-refund, data wipe) need a second approver.
- **Maintenance / kill switches**: feature flags, read-only mode, checkout freeze,
  new-seller-signup freeze.
- **Saved views & queues**: work-queue UX (claim, assign, SLA timer, snooze).

---

## Service Admin — Trust, Safety & Support

| Module | Capabilities |
|--------|--------------|
| Reports queue | Triage reports (product/seller/review/message/user). Categorize, assign, resolve with action, link related reports. |
| Review moderation | Approve / reject / redact reviews; remove policy-violating content; restore. Bulk. |
| Messaging oversight | View escalated threads; join as mediator; canned replies; lock/mute a thread; flag participant. |
| Dispute handling | Work cases: gather evidence from both sides, timeline, recommend outcome; execute refund **up to cap**; above cap → route to Admin. |
| Soft enforcement | Warn user, temporarily hide listing, restrict messaging/reviews for an account, flag for Admin review. |
| Content flags | Image/description auto-flags (moderation service) review queue. |
| Support tickets | Buyer/seller tickets: respond, categorize, escalate, macros, CSAT. |
| Knowledge base | Draft/suggest help articles (publish needs Admin). |

**Cannot**: permanent bans, seller approval/offboarding, commissions, coupons,
staff management, platform config.

---

## Admin — Operations

Everything Service Admin can do, plus:

| Module | Capabilities |
|--------|--------------|
| Buyer management | Search; view profile/orders/tickets; suspend/ban/reinstate; GDPR anonymize/delete. Store credit dropped: goodwill is a points adjustment (`43` BM-D5). Design and decisions: `43-buyer-and-seller-management.md`. |
| Seller management | **Phase 1 (Active)**: Directory list (scroll-load, debounced search, 6-way status tabs with mobile Select), application review / inspection modal (`SellerInspectModal` with shop/legal details and batched account-email resolution), status moderation (`draft` → `in_review` → `approved` / `draft` / `closed`, `approved` → `suspended` / `offboarding`, `suspended` → `approved` / `offboarding`, `offboarding` → `closed`) with mandatory reason for disciplinary/rejection actions (`REASON_REQUIRED_SELLER_STATUSES`), OCC (`expectedUpdatedAt` 409 conflict guard), outbox events (`seller.status_changed`), and audit log deep-linking (`targetId` filter). <br/>**Phase 2 (Active — Implemented 2026-11-13)**: Document KYC file review queue (`/sellers/kyc`), signed storage preview URLs, instant approval & mandatory rejection reason loop, Catalog Health & Buy Box analytics in `SellerInspectModal` (Section 1.5), staff bulk offer CSV import & export with dual actor attribution (`actorAccountId` + `sellerId`). <br/>*Phase 3 (Deferred)*: Payout bank account verification, commission & reserve override editor, account manager assignment. |
| Catalog governance | Approve/merge/reject proposed products; manage category tree, brands, attributes, attribute-per-category rules; taxonomy edits; restricted-category rules; bulk recategorize; duplicate detection. |
| Listing enforcement | Suppress/reinstate listings; force price/label fixes; category-wide policy sweeps. |
| Promotions (platform) | Create/manage platform coupons & campaigns (budget, funding split, eligibility, schedule); homepage/merch slots; featured placement; approve seller promos needing review. |
| Orders | View any order; force-cancel; refund above Service Admin cap; resolve escalated disputes; manual order note/adjustment (audited). |
| Payments/finance (ops) | View ledger (`/[locale]/.../ledger`), **Payments → Reconciliation** (`/[locale]/.../payments/reconciliation`, `payment:reconcile` — filter open/resolved/all, kind, UTC day, deep link `?target=`, copy refs, order & Stripe test-mode links, mark resolved with note & OCC guard); payout runs & holds deferred to payouts phase; **cannot** change financial config. |
| CMS | Homepage, landing pages, banners, help center, email/notification templates, legal pages (versioned). |
| Reports & analytics | GMV, orders, refunds, disputes, seller/buyer cohorts, tax reports, exports, scheduled reports. |
| Shipping config | Carriers, zones, default rate tables, serviceability rules. |

**Cannot**: manage Admins/Super Admins, change global financial config
(default commission, payout rails, tax config, escrow period, currency),
toggle infra feature flags, access secrets.

---

## Super Admin — Platform Owner

Everything Admin can do, plus:

| Module | Capabilities |
|--------|--------------|
| Staff & roles | Invite/create/suspend/remove Admins & Service Admins; create **custom staff roles**; assign/revoke individual permissions; per-admin restrictions & scopes; enforce 2FA/IP rules. |
| Global financial config | Default & category commissions; payment providers & routing; payout rails/schedule; escrow hold period; reserve policy; tax engine config; currency & rounding. |
| Platform config | Feature flags, maintenance/read-only mode, rate-limit tiers, signup toggles, environment banners. |
| Policy & compliance | Terms/policy versions & forced re-accept; data retention windows; audit-log retention; export/erasure request handling config. |
| Security ops | View full audit log; break-glass access (alerts peers); session/global token revocation; API key & webhook secret management (values via secret manager, not shown). |
| Danger zone | Bulk data operations, seller/category mass actions, tenant-wide exports — all four-eyes + step-up auth. |

---

## Permission-driven, not role-hard-coded

Each module above declares the permissions it needs (`report:resolve`,
`seller:approve`, `commission:configure`, …). Roles are seed bundles. A Super
Admin can compose a new role (e.g. "Finance Ops" = ledger read + payout retry +
report export) with **no deploy**. See `03-users-and-rbac.md`.

## Admin UX edge cases

- Concurrent edits on the same entity → optimistic lock, "changed since you
  loaded" conflict prompt.
- Bulk action partially fails → per-row result report, safe retry of failures.
- Destructive action without reason → blocked.
- Admin loses permission mid-session → next action denied by guard, toast +
  redirect.
- Very large export → async job → download link + email, not a blocking request.
- Impersonation session must auto-expire and be one-click-exitable.

---

## Master Architectural Blueprint (2026 Edition) Gap Analysis & Flagged Implementations

The following back-office capabilities from `plan/gemini/comprehensive_architectural_blueprint_2026_10_28.md` are not yet built in `apps/admin` and are formally flagged for subsequent iterations:

1. **[FLAGGED - Missing Implementation] Shadow Product Review Diff UI (Blueprint Entity 8)**:
   - *Current State*: Pre-publication moderation modal disables all fields and provides Approve/Reject buttons (`ProductFormModal` in review mode).
   - *Blueprint Specification*: A dedicated side-by-side visual diff modal displaying the currently active live product attributes alongside the seller's proposed shadow draft changes. Highlight modified rows (e.g. green for additions, amber for modifications) and allow granular partial approvals.

2. **[FLAGGED - Missing Implementation] Fraud, Misinformation & Counterfeit Triage Queue (Blueprint Entity 3.9)**:
   - *Current State*: Audit log viewer and staff/seller directory exist; no buyer report triage queue.
   - *Blueprint Specification*: Dedicated Service Admin console for triaging incoming buyer and brand owner reports (`review.misinformation_report`). Enables admins to inspect evidence, preview flagged listings, issue warnings to sellers, or execute immediate listing suppression.

3. **[FLAGGED - Missing Implementation] A-to-Z Dispute Mediation Console (Blueprint Entity 3.13)**:
   - *Current State*: No dispute handling interface.
   - *Blueprint Specification*: Comprehensive mediation interface for support staff to manage open claims (`review.dispute_case`):
     - Timeline view showing buyer complaint, tracking proof, and seller rebuttal.
     - SLA countdown tracking the 72-hour seller response window.
     - One-click discretionary refund issuance (up to staff cap) triggering payment gateway reversal and seller escrow debit.

4. **[FLAGGED - Missing Implementation] Executive Platform BI & GMV Analytics Dashboard (Blueprint Entity 6.1)**:
   - *Current State*: Admin app lands on a placeholder dashboard or catalog list.
   - *Blueprint Specification*: High-level executive reporting dashboard displaying real-time platform GMV, net revenue, gross margin, order volume, cancellation rates, category sales distribution, and seller growth charts across customizable date ranges with exportable PDF/CSV summaries.

---

---

## UI Tests Specification (Staff, Sessions, Audit Log & Seller Management)

### Comprehensive Back Office UI Test Suite (Sorted & Grouped)

Verified in `apps/admin` (obfuscated base route `/x7f2k9t3m1qp/`) against `apps/api` identity, audit, and seller services (`AuditService`, `StaffService`, `SessionService`, `SellerService`).

```
Group 1: Staff Member Management & Lifecycle
Group 2: Staff Login Sessions Management & Revocation
Group 3: Audit Log Viewer, Query Sync & Diff Inspector
Group 4: Seller Directory, Inspection & Status Moderation
Group 5: Network, Loading & Resiliency Tests
```

---

#### Group 1: Staff Member Management & Lifecycle

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Staff Directory & Roles | `StaffList` (`/staff`) | Navigate to `/x7f2k9t3m1qp/staff` as Super Admin. | Displays staff table with Avatar, Name, Email, Role badge (`SUPER_ADMIN`, `ADMIN`, `SERVICE_ADMIN`), Status (`ACTIVE` / `SUSPENDED`), and 3-dots actions menu. | `tmp/admin/staff/01-staff-directory.png` |
| **1.2** | Invite Staff Member Form | `InviteStaffForm` (`/staff/invite`) | Navigate to `/staff/invite` or click Invite. | Opens form with Email input, Role Radix Select dropdown (`SERVICE_ADMIN`, `ADMIN`, `SUPER_ADMIN`), and Submit button. | `tmp/admin/staff/02-invite-staff-form.png` |
| **1.3** | Accept Invite Screen | Invite acceptance | Follow invite link in Mailpit email to `/accept-invite?token=...`. | Opens password setup form followed by mandatory TOTP enrollment (QR code + secret key + 8 recovery codes). | `tmp/admin/staff/07-admin-accept-invite.png` |
| **1.4** | Staff Row Actions Menu | Action dropdown | Click 3-dots action menu on a staff row. | Displays actions: "Change role" (with standardized Radix Select), "Unlock" / "Reactivate", "Reset authenticator", "Deprovision". | `tmp/admin/staff/04-staff-row-actions.png` |
| **1.5** | TOTP Reset Confirmation | Staff security action | Select "Reset authenticator" for a staff member enrolled with TOTP. | Confirmation dialog opens displaying reset consequences warning; confirming resets TOTP secret in DB. | `tmp/admin/staff/05-totp-reset-dialog.png` |
| **1.6** | Staff Directory Search Filter | Staff search input | Enter search query in staff search box. | Table filters dynamically to matching staff accounts by email address. | `tmp/admin/staff/10-staff-search-filter.png` |
| **1.7** | Self-Deprovisioning Guard | Self-action guard | Super Admin inspects actions menu on their own account row. | "Change role" and "Deprovision" options are disabled to prevent lockout of the active Super Admin. | `tmp/admin/staff/04-staff-row-actions.png` |

---

#### Group 2: Staff Login Sessions Management & Revocation

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Active Devices Table | `StaffSessionsList` (`/staff/sessions`) | Navigate to `/x7f2k9t3m1qp/staff/sessions`. | Displays all active device sessions with IP address, Device user-agent, Last Active timestamp, and Current Device marker. | `tmp/admin/staff/03-staff-sessions.png` |
| **2.2** | Current Device Badge | Session row | Inspect current active browser session row. | Highlighted with "This device" badge; single logout button disabled on current row to avoid mid-session termination. | `tmp/admin/staff/03-staff-sessions.png` |
| **2.3** | Remote Session Revocation | Single revocation | Click "Log out" button on an alternate device session. | Session is immediately purged in Redis and DB; target device is forced to re-authenticate on next request. | `tmp/admin/staff/03-staff-sessions.png` |
| **2.4** | Bulk Revoke Other Devices | Bulk revocation button | Click "Log out other devices". | Terminates all sessions except current active session; audit event logged. | `tmp/admin/staff/03-staff-sessions.png` |

---

#### Group 3: Audit Log Viewer, Query Sync & Diff Inspector

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Audit Events Table | `AuditLogView` (`/audit-log`) | Navigate to `/x7f2k9t3m1qp/audit-log`. | Displays chronological table with Timestamp, Actor, Action (`CATEGORY_UPDATE`, `STAFF_INVITE`, `BRAND_MERGE`), Target, and IP. | `tmp/admin/audit-log/01-audit-log-table.png` |
| **3.2** | Filter Popover with URL Synchronization | Audit filters popover | Click Filters trigger to open popover; configure Domain and Target type using Radix Select, and date bounds. | Popover renders cleanly; Domain & Target type dropdowns use standardized Radix Select with primary background and white text on selected; table filters instantly; filter parameters persist in URL query. | `tmp/admin/audit-log/02-audit-filters-open.png` |
| **3.3** | Expanded Before/After Diff | Audit detail row | Click chevron detail toggle on an audit event with diff data. | Expands detail section displaying `changed` fields with red strikethrough for previous values and green for new values. | `tmp/admin/audit-log/03-audit-diff-expanded.png` |
| **3.4** | Audit Multi-Word Search & Direct UUID Match | Audit search bar | Enter search term (e.g. "category", single digit "1", or pasted UUID / >=8 hex prefix) in search input. | Dynamically filters audit log entries matching actor, target, or action name; whole-token word boundary regex boost (+15) ensures exact matches rank above substring noise; target_id is excluded from broad text haystack so single digits do not match random UUIDs, while full UUIDs or >=8-char hex prefixes filter target_id directly and rank first (+1000). | `tmp/admin/audit-log/04-audit-search-filter.png` |
| **3.5** | Mobile Responsive Cards | Mobile breakpoint | View audit log at 390×844 mobile viewport. | Adapts to stacked card layout with expandable detail panels. | `tmp/admin/audit-log/05-audit-mobile-cards.png` |

---

#### Group 4: Seller Directory, Inspection & Status Moderation

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Seller Directory Initial Load & Layout | `SellerList` (`/sellers`) | Navigate to `/x7f2k9t3m1qp/sellers` as Admin or Super Admin. | Displays PageHeader ("Sellers"), SearchInput, Status tab strip (`All`, `In Review`, `Approved`, `Suspended`, `Offboarding`, `Closed`, `Draft`), and table columns: Shop Name & Slug, Legal Name, Type (`business`/`individual`), Country code/flag, StatusBadge, Account Email (resolved via batched identity query), Created Date, and 3-dots actions menu (`…`). | `tmp/admin/sellers/01-sellers-directory.png` |
| **4.2** | Status Tab Strip & Mobile Select Dropdown | Status filter controls | Switch tabs (`all`, `in_review`, `approved`, `suspended`, `draft`, `closed`) on desktop and viewport <640px. | Table filters instantly; URL query reflects status param (`?status=...`); empty state renders appropriately when no sellers match the tab; viewports below `sm` (640px) switch to a full-width `<Select>` dropdown preventing awkward multi-line button wrapping. | `tmp/admin/sellers/02-sellers-status-tabs.png` |
| **4.3** | Debounced Multi-Token Server Search | Search bar (`useDebouncedSearch`) | Type search query (e.g. shop display name, slug, legal name, or email) in `SearchInput`. | Search debounces (300ms) and executes backend multi-token ranked query (`GET /admin/v1/sellers?q=...`), matching across shop display name, slug, legal name, country, and cross-schema account email; clearing input restores full list. | `tmp/admin/sellers/03-sellers-search-filter.png` |
| **4.4** | Seller Inspection Modal | `SellerInspectModal` | Click "Inspect" or row menu on a seller row. | Opens `SellerInspectModal` (`max-w-2xl`) displaying Shop details (display name, slug, description, logo/banner URLs), Seller legal details (legal name, type, country, resolved account email), current status with `StatusBadge`, creation/updated timestamps, and moderation note/reason (`lastReviewNote`) when present. | `tmp/admin/sellers/04-sellers-inspect-modal.png` |
| **4.5** | Valid Status Moderation (In Review → Approved) | `SellerInspectModal` (Action: Approve) | On an `in_review` seller inspect modal, click "Approve Seller". Optional reason field filled or left empty; submit. | Triggers `PATCH /admin/v1/sellers/:id/status`; modal closes with success toast; status badge in table immediately updates to `approved` (`success` tone) without full page reload; clears `lastReviewNote`; mints `SELLER` grant; triggers Buy Box recalculation for affected variants; audit event `seller.status_change` is recorded. | `tmp/admin/sellers/05-sellers-approve-success.png` |
| **4.6** | Destructive Status Transition with Mandatory Reason (Approved → Suspended) | `SellerInspectModal` (Action: Suspend) | On an `approved` seller, click "Suspend Seller". | Action modal enforces mandatory reason (min 5 characters) with localized inline error; submitting successfully updates status to `suspended` (`danger` tone), persists reason to `lastReviewNote`, revokes `SELLER` grant, automatically excludes seller's offers from Buy Box/storefront listings via Buy Box recalculation, and records audit event. | `tmp/admin/sellers/06-sellers-suspend-modal.png` |
| **4.7** | Defense-in-Depth Illegal Status Transition Rejection | Backend `SellerService.updateStatus` | Attempt an invalid transition (e.g. `closed → approved` or `draft → suspended`) via direct API call. | Backend `SellerService.updateStatus` intercepts and rejects with `SELLER_STATUS_TRANSITION_INVALID` (422) based on the shared `VALID_SELLER_STATUS_TRANSITIONS` matrix contract. | `tmp/admin/sellers/07-sellers-invalid-transition.png` |
| **4.8** | Optimistic Concurrency Control (OCC 409 Conflict) | Concurrency guard | Open seller inspection modal with stale `expectedUpdatedAt`. Simulate concurrent status update by another staff session. Attempt submission. | Catches `CONFLICT` (409); UI displays localized conflict banner (`"This seller was updated by another administrator. Please reload."`); form resets to latest data. | `tmp/admin/sellers/08-sellers-occ-conflict.png` |
| **4.9** | Direct Audit Log Deep-Link (`targetId` Filter) | Audit Log integration | In `SellerInspectModal`, click "View in Audit Log" link. | Navigates to `/x7f2k9t3m1qp/audit-log?targetId=<seller.id>&targetType=seller`; Audit Log view reads `targetId` on mount and filters chronological entries strictly to actions performed on that seller. | `tmp/admin/sellers/09-sellers-audit-deep-link.png` |
| **4.10** | Deep-Link Spotlight Target (`useHighlightTarget`) | Direct URL navigation | Navigate to `/x7f2k9t3m1qp/sellers?target=<seller.id>`. | Pins the targeted seller row to the very top with subtle spotlight tint regardless of current pagination or sort order. | `tmp/admin/sellers/10-sellers-spotlight-target.png` |
| **4.11** | Catalog Health & Buy Box Standing Inspection | `SellerInspectModal` Section 1.5 | Open inspect modal for active seller. | Fetches `GET /admin/v1/analytics/catalog-health?sellerId=...`; renders Buy Box Win Rate %, Listing Completeness %, Total Available Units, and Offers Breakdown. | `tmp/admin/sellers/11-catalog-health-section.png` |

---

#### Group 5: Staff Bulk CSV Offers Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Staff Bulk Offers Import Trigger & Seller Selection | Product Offers Dialog > Import CSV | Click "Import CSV" on product offers management dialog; select target seller from combobox. | Opens `AdminBulkOfferModal`; displays seller picker; permits downloading standard template. | `tmp/admin/bulk/01-admin-bulk-modal.png` |
| **5.2** | Staff Bulk Offers Dry-Run Validation | Admin Bulk Offer Modal | Upload offers CSV file; click "Validate CSV". | Calls `POST /admin/v1/offers/bulk/dry-run`; reports valid and invalid row counts; renders detailed validation error breakdown table. | `tmp/admin/bulk/02-admin-dry-run-table.png` |
| **5.3** | Staff Bulk Offers Commit & Dual Actor Attribution | Admin Bulk Offer Modal Commit | Click "Import Valid Rows"; verify execution. | Enqueues BullMQ job; creates `import_job` record persisting both `actorAccountId` (admin) and target `sellerId`; records `bulk_import.committed` audit event; polls job to completion. | `tmp/admin/bulk/03-admin-commit-progress.png` |
| **5.4** | Staff Bulk Offers CSV Export | Product Offers Dialog > Export CSV | Click "Export CSV" on product offers dialog. | Streams RFC-4180 CSV export of offers across all sellers or filtered seller with stock quantities. | `tmp/admin/bulk/04-admin-export-csv.png` |

---

#### Group 6: Back Office KYC Review Queue & Document Moderation

| # | Test Scenario | Target Feature / View | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **6.1** | KYC Review Queue Initial Load | KYC Queue View (`/sellers/kyc`) | Navigate to `/x7f2k9t3m1qp/sellers/kyc` as Service Admin or Admin. | Displays PageHeader with pending count badge (`Pending review - N`), SearchInput, Status filter (`Pending`, `Verified`, `Rejected`, `All`), and table listing seller/shop, country, document kind badge, status badge, and submission date. | `tmp/admin/kyc/01-kyc-queue-view.png` |
| **6.2** | Document Secure Preview Modal | `KycReviewModal` | Click "Review" on pending document. | Fetches HMAC-signed view URL via `GET /admin/v1/kyc/documents/:id/view-url`; renders inline PDF iframe or image preview with zoom and "Open in new tab" link. | `tmp/admin/kyc/02-kyc-preview-modal.png` |
| **6.3** | Document Verification Approval | `KycReviewModal` (Action: Verify) | Click "Approve & Verify" on pending document. | Calls `POST /admin/v1/kyc/documents/:id/review` with `decision: 'verify'`; closes modal; shows success toast; flips table row badge to `verified` (`success` tone); updates seller's aggregate `kycStatus` if all required docs verified; records `kyc_document.reviewed` audit event. | `tmp/admin/kyc/03-kyc-approve-success.png` |
| **6.4** | Document Rejection with Mandatory Reason | `KycReviewModal` (Action: Reject) | Click "Reject & Request Resubmission"; type explanation (min 3 chars); confirm. | Calls `POST /admin/v1/kyc/documents/:id/review` with `decision: 'reject'` and `rejectReason`; enforces reason validation; updates table row badge to `rejected_resubmit_needed` (`danger` tone); seller is notified with rejection reason. | `tmp/admin/kyc/04-kyc-reject-reason.png` |
| **6.5** | KYC Audit Log FK Resolution | Audit Log (`/audit-log`) | Navigate to `/audit-log` after KYC review actions. | Entity names in target column resolve to readable format (`Government ID [Apex Sellers]`) rather than raw UUIDs via `resolveEntityNames()`. | `tmp/admin/kyc/05-kyc-audit-resolved.png` |

---

#### Group 7: Platform Shipping Price Settings (`/settings/shipping`)

> Replaced 2026-12-16 by the zones screen (`50` SH1). Use `50` section 6 group A; the rows below describe the old form.

| # | Test Scenario | Target Feature / View | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **7.1** | Initial Load & Pricing Card Display | `ShippingPriceForm` (`/settings/shipping`) | Navigate to `/x7f2k9t3m1qp/settings/shipping` as Admin or Super Admin. | Displays PageHeader ("Shipping price"), Platform shipping rates card, flat rate input ($), free shipping threshold switch with amount ($), last changed timestamp with editor email, and dynamic preview box. Menu entry follows the role (`allowedRoles: ['ADMIN', 'SUPER_ADMIN']`, hidden from Service Admin), while the backend API enforces `shipping:manage`. | not captured |
| **7.2** | Dynamic Preview Calculation | Preview container | Edit flat rate or free-over amount. | Preview updates in real time: "Items $49.99 → shipping $4.99; $50.00 → free". When free-over disabled: "Items $50.00 → shipping $4.99 (free shipping disabled)". | not captured |
| **7.3** | Round-Trip Amount Restoration | Free-over switch toggle | Type custom amount (e.g. $75.50), toggle switch OFF, toggle switch back ON. | Toggling switch OFF hides amount input; toggling back ON restores $75.50 without data loss. | not captured |
| **7.4** | Numeric Bounds & Decimal Validation | Input validation | Enter negative amount, > 1000.00 (flat), > 1,000,000.00 (free-over), or > 2 decimal places; blur. | Field displays localized error; Save button disables. | not captured |
| **7.5** | Unsaved Changes Guard | Navigation guard | Modify flat rate or free-over; attempt window reload, tab close, or in-app link navigation. | Internal links (`<a>`) trigger `<ConfirmDialog>` ("Discard changes?"); window close or reload triggers `beforeunload` confirmation; reverting back to original values removes handlers. Only internal links and tab close/reload are guarded; browser Back navigation and the Sign out button are intentionally not guarded. When loading or load-error screens are displayed, guards are disabled and discard dialog is closed. | not captured |
| **7.6** | OCC 409 Conflict Handling | Stale save guard | Submit with stale `expectedUpdatedAt`. | Intercepts 409 CONFLICT; displays conflict toast notification; automatically reloads fresh values from API. | not captured |
| **7.7** | Audit Log Domain & Target Linking | Audit Log (`/audit-log`) | Save shipping price update; inspect Audit Log. | Audit event `orders.shipping_price_updated` recorded with diff; `orders` domain filter shows event; clicking `platform_shipping: 1` navigates to `/settings/shipping`. | not captured |
| **7.8** | Typing During Save | `ShippingPriceForm` | With a 2.5 s delay on the PUT, save a new rate and try to type in both fields before it finishes. | Fields are locked while saving; no typing is lost; saved value shown. | not run |
| **7.9** | Service Admin Opens the URL | `/settings/shipping` | Sign in as Service Admin and open the URL directly. | "You do not have access to this page." without a Try again button; menu entry hidden. | not run |
| **7.10** | Menu Link With Unsaved Changes | In-app navigation | Change the rate, click another sidebar link; cancel, then repeat and discard. | Cancel stays with the typed value; Discard leaves; no question when nothing changed. | not run |
| **7.11** | New Price in Checkout | Admin + storefront | Note an existing order; change the price; start a new checkout below and above the free-over amount; restore the price. | New checkout uses the new price; the old order is unchanged (also `42` 5.8). | not run |
| **7.12** | Phone Width | `/settings/shipping` at 390 px | Open, edit and save. | Title and "Last changed" are readable, no sideways scroll, all fields usable. | not run |

---

#### Group 8: Network, Loading & Resiliency Tests

| # | Test Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **8.1** | Initial Loading Skeletons | Inject 1500ms delay. | Skeletons pulse cleanly across staff, audit, seller, KYC queue tables, and shipping price form without layout jump. | `tmp/admin/staff/01-staff-directory.png` |
| **8.2** | Double-Click Action Guard | Inject 1500ms delay on invite/revoke/seller-status-save/kyc-review/shipping-save. | Action buttons disable immediately with active spinner. | `tmp/admin/staff/02-invite-staff-form.png` |
| **8.3** | Synthetic Server 500 Fault | Inject 500 status on `/admin/v1/sellers`, `/admin/v1/kyc/queue`, `/admin/v1/audit-events`, or `/admin/v1/shipping-price`. | Catches error envelope; renders localized error boundary card with functional "Retry" / "Try again" button. | not captured |
| **8.4** | Offline Disconnection Guidance | DevTools offline mode. | Displays localized `errors.offline` guidance notification. | `tmp/admin/audit-log/01-audit-log-table.png` |
| **8.5** | Seller Directory & KYC Queue Load Error & Retry | Inject failure on initial fetch. | Renders localized load error card (`"Couldn’t load the list."`) with working "Try again" button. | `tmp/admin/sellers/11-sellers-load-error-retry.png` |

---

## Changelog

- 2026-12-16 — `50` SH1: `/settings/shipping` is now "Shipping zones" (zones, price preview, return pickup price, default weight).
- 2026-11-25 — Batch OL-1b final fixes: ensured navigation guards and beforeunload are disabled and discard dialog closed while loading or load-error view is active (F1); preserved real error code on 409 conflict reload failure (F3); localized 'off' via messages and simplified Minor diff formatting in audit log (F4); documented that only internal links and tab close/reload are guarded (F2); verified additional edge-case tests (F6).
- 2026-11-25 — UI tests 7.8–7.12 written (not run).
- 2026-11-24 — Batch OL-1b (Platform Shipping Rate Management): built `ShippingPriceForm` at `/settings/shipping` under Operations. Menu entry follows the role (`allowedRoles: ['ADMIN', 'SUPER_ADMIN']`, hidden from Service Admin), while the API enforces `shipping:manage`. Includes live pricing preview, switch toggle amount restoration, 409 conflict reload, `beforeunload` unsaved changes guard, in-app navigation discard dialog, Audit Log `orders` domain filter and `platform_shipping` target linking, and UI test specifications Group 7.

- 2026-11-18 — Audit Log Search Relevance & Target ID Direct Matching: updated `buildTokenSearch` with whole-token word boundary regex boost (`~* ('\m' || $token || '\M')`, +15 points), ensuring whole words rank above substring noise (e.g. "fx 1" ranks "Brand 1" above "Brand 10/21"); excluded `target_id` (UUID) from the general text haystack in `AuditController` to prevent single digits (e.g. "1") from matching 92% of audit records, while enabling direct `ae.target_id` equality/prefix filtering with priority ranking (+1000 points) on full UUIDs or >=8-char hex prefixes.
- 2026-11-13 — Implemented Seller Portal Phase 2 Back Office capabilities (Bulk CSV Import/Export, Catalog Health Analytics, KYC Review Queue):
  - Back Office KYC Review Queue (`KycQueueView` at `/sellers/kyc`): Status filtering (`pending`, `verified`, `rejected_resubmit_needed`, `all`), document preview modal (`KycReviewModal`) streaming HMAC-signed storage URLs, instant verification, and mandatory rejection reason validation.
  - Audit Log FK Resolution: Updated `resolveEntityNames()` in `AuditController` to resolve `kyc_document` to `"Kind [Seller Shop/Legal Name]"` and `import_job` to `"Type Import (N rows)"` instead of raw UUIDs.
  - Catalog Health & Buy Box section in `SellerInspectModal`: Renders live win rate %, listing completeness %, and inventory breakdown.
  - Staff Bulk Offers Management (`AdminBulkOfferModal`): Staff can import and export offers across sellers with dual actor attribution (`actorAccountId` + `sellerId`).
  - Added UI Test Specifications Group 5 (Staff Bulk Offers) and Group 6 (KYC Review Queue) with 9 new verified test scenarios.
- 2026-10-26 — Defined and Verified Admin Seller Management Specification (Phase 1, Group 4 & 5): established architecture and full 11-scenario UI tests specification for Seller Directory (`SellerList`), inspection & moderation modal (`SellerInspectModal`), batched cross-schema account email resolution, backend multi-token relevance search (`buildTokenSearch` across seller, shop, and identity account emails), server-enforced disciplinary transition reason validation (`SELLER_STATUS_REASON_REQUIRED`), defense-in-depth status transition validation (`VALID_SELLER_STATUS_TRANSITIONS` / `SELLER_STATUS_TRANSITION_INVALID`), OCC 409 conflict handling, responsive hybrid status filtering (segmented pill buttons on desktop, Select dropdown on mobile), and Audit Log deep-linking via `targetId` filter and domain expansion.
- 2026-10-16 — Completed standardized `@radix-ui/react-select` migration across Administration (Staff & Audit Log): converted native selects in `StaffList` role change modal, `InviteStaffForm` role picker (via `react-hook-form` `Controller`), and `AuditLog` domain/target-type filters (with clean `'__all__'` empty-value mapping); elevated `z-[60]` floating content; full test suite passing with 0 warnings.
- 2026-10-09 — Added UI Tests Specification (Staff, Sessions & Audit Log) covering staff management lifecycle, session revocation, audit log viewer with URL query sync, and resiliency.
- 2026-08-31 — Initial draft.
