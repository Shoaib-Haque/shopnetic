# Shopnetic Independent Full-Sweep Code & Architecture Review Findings

> **Prompt:** Read the `plan/` files first to understand what has been built and planned, then perform an independent fresh sweep of code, Prisma schema/migrations, plan docs, and unit/integration tests in `/var/www/html/idea/shopnetic-review` using `plan/VERIFY_RULES.md` (without relying on previous or Claude claims, without modifying any code/files, covering every shipped/built domain end-to-end across all apps/packages, skipping `Deferred`, `Planned, unscheduled`, and `Flagged gap` items). Write all findings with serials into `tmp/gemini_review_2026_12_23/gemini_code_review_findings_2026_12_23.md`.

- **Date:** 2026-12-23
- **Target Repository:** `/var/www/html/idea/shopnetic-review` (branch `dev-shb`, HEAD `92c275f4`)
- **Methodology:** Independent fresh sweep of code, Prisma schema & migrations, `plan/*.md` specifications, and unit/integration tests against `plan/VERIFY_RULES.md` and `plan/CODING-RULES.md`.
- **Mode:** Read-only code, schema, plan-doc, and static/unit-test inspection (no files modified in `shopnetic-review`; no live browser or review-stack server execution).
- **Scope Filter (`plan/FEATURE-INDEX.md` + `plan/VERIFY_RULES.md` §2):** Audited **Shipped**, **Shipped (partial)**, **Built, review pending**, and **Building** features end-to-end across all apps (`api`, `workers`, `realtime`, `search-indexer`, `admin`, `seller`, `storefront`) and packages (`auth`, `contracts`, `db`, `documents`, `payments`, etc.). Excluded `Deferred`, `Planned, unscheduled`, and `Flagged gap` items.

---

## Summary

| Severity | Count | Serials |
|---|---:|---|
| **CRITICAL** | 1 | `F-001` |
| **HIGH** | 8 | `F-002` – `F-009` |
| **MED** | 13 | `F-010` – `F-022` |
| **LOW** | 15 | `F-023` – `F-037` |
| **Total** | **37** | `F-001` – `F-037` |

### Static & Test Checks Executed on `/var/www/html/idea/shopnetic-review`
- `pnpm typecheck && pnpm lint` — **Passed** (27/27 Turborepo tasks succeeded).
- `pnpm format:check` — **Failed** (exit 1) solely on untracked review helper `REVIEW_ENV.md`; all tracked source files passed Prettier.
- `pnpm test` (full monorepo run) — **23/27 Turborepo tasks passed** (including `@shopnetic/admin`, `@shopnetic/api`, `@shopnetic/seller`, `@shopnetic/storefront`, `@shopnetic/auth`, `@shopnetic/contracts`, `@shopnetic/db`, `@shopnetic/documents`, `@shopnetic/payments`, `@shopnetic/realtime`, `@shopnetic/search-indexer`, `@shopnetic/ui`); `@shopnetic/workers#test` had **1 timeout failure** (`src/media/video-transcode-generator.test.ts` > `15000ms` under parallel CPU load, which **passed standalone in `1.31s`**, `7/7` tests), and `22` integration test files skipped (`RUN_INTEGRATION` unset).
- `pnpm --filter @shopnetic/db exec prisma migrate status` — `126` migrations found, database schema up to date; `prisma migrate diff --from-url ... --to-schema-datamodel prisma/schema.prisma --script` detected live index/constraint/`DEFAULT` drift (recorded as `F-038`).

---

## Domain Coverage Matrix (Shipped / Built / Building Areas)

| Domain / Feature Area | Plan Doc | Result | Findings / Clean Verification Summary |
|---|---|---|---|
| Identity, Auth, RBAC, Staff, Sessions | `03`, `16` | **Findings** | `F-001`, `F-002`, `F-009`, `F-013`, `F-020`, `F-027`, `F-034`, `F-035` |
| Buyers, Sellers, KYC, Ratings | `05`, `06`, `43` | **Findings** | `F-003`, `F-018`, `F-019`, `F-027`, `F-034` |
| Realtime & Notifications (incl. Web Push VAPID) | `15` | **Mostly Clean** | Web Push VAPID (`sw.js`, takeover/404-410 cleanup, TTL) **checked & clean**; template OCC/audit gaps in `F-013`, `F-018` |
| Catalog, Media, Shadow Draft, Search, SEO | `10`, `11`, `26`, `32` | **Findings** | `F-004`, `F-005`, `F-010`, `F-011`, `F-014`, `F-015`, `F-016`, `F-023` |
| Recommendations v1 (incl. RC5 Admin `/suggestions`) | `52` | **Mostly Clean** | RC5 Admin `/suggestions` (`FOR UPDATE`, `expectedUpdatedAt`, audit, Redis cache-version bump, in-place UI patch) **checked & clean**; `clearAccountHistory` Redis gap in `F-017` |
| Cart, Checkout, Order Lifecycle, Sweepers, Delivery | `12`, `29`, `42` | **Mostly Clean** | Order deadline/escrow/return/dispute sweepers (`FOR UPDATE`, idempotent `updateMany`) & Delivery role (`ORDER_DELIVER`, local UI patching) **checked & clean**; cart/checkout gaps in `F-010`, `F-021`, `F-029`, `F-030` |
| Stripe Payments, Connect Onboarding, Payouts, Tax, Invoices | `33`, `44`, `45`, `46` | **Findings** | Stripe Connect Express onboarding (`FOR UPDATE`, raw SQL `stripe_*` sync, webhook dedupe) **checked & clean**; ledger/tax/invoice/payout gaps in `F-006`, `F-007`, `F-008`, `F-028` |
| Coupons & Promotions | `34` | **Mostly Clean** | Controllers/permissions, `Cache-Control`, `expectedUpdatedAt` OCC, workers, and reactive round-trips **checked & clean**; `F-010` (Points check-in), `F-012` (`BogoDealFormModal` seller UUID fallback) |
| Campaigns & Slots | `49` | **Mostly Clean** | Permissions, `lockVersion`/`FOR UPDATE` budget locks, audit trails, reactive budget toggle **checked & clean**; `F-010` (Admin `CampaignDetailView`, Seller `SellerCampaignDetail`, `SlotsView`) |
| Reviews, Q&A, Reports, Disputes | `35` | **Findings** | `F-010`, `F-012`, `F-025`, `F-026`, `F-036`, `F-037` |
| Reports & Analytics | `30` | **Checked & Clean** | `report:read`/`report:finance:read` gating, `Cache-Control: no-store`, `report-rollup` concurrency=1 + ledger check, resolved names — **no bugs found** |
| Returns, Wallet, Messaging, Shipping, Digital Goods | `39`, `47`, `48`, `50`, `51` | **Mostly Clean** | Messaging (`MESSAGE_MODERATE`/`SEND`, `FOR UPDATE`, in-place UI patching) **checked & clean**; `F-010` (`AdminReturnsView`, `ShippingView`, `LabelsView`), `F-012`, `F-031`, `F-032` |
| Schema, Migrations & Cross-Cutting | `08`, `25`, `31` | **Findings** | `F-022`, `F-024`, `F-033`, `F-038` |

---

## Findings

### CRITICAL

#### F-001 — Cross-Plane Authentication & Staff TOTP MFA Bypass
- **Severity:** CRITICAL
- **Domain:** Identity, Auth & Security (`plan/03-users-and-rbac.md` §1, `plan/16-security.md` §1–2)
- **Rule Violated:** Dual-plane (`marketplace` vs `staff`) isolation & mandatory staff TOTP MFA (`plan/03`, `plan/16`, `VERIFY_RULES.md` §3).
- **Files & Symbols:**
  - `apps/api/src/identity/identity.service.ts`: `IdentityService.login` (`:129-182`), `IdentityService.readSession` (`:201-215`)
  - `apps/api/src/identity/session.service.ts`: `SessionService.rotate` (`:181-310`)
  - `apps/api/src/auth/auth.guard.ts`: `AuthGuard.canActivate` (`:18-45`)
- **Evidence:**
  - Unlike `StaffAuthService.authenticatePassword` (`apps/api/src/identity/staff-auth.service.ts:219`, which rejects `account.plane !== 'staff'`), `IdentityService.login` and `IdentityService.readSession` never check `account.plane === 'marketplace'`.
  - `SessionService.rotate(presentedToken, ctx, audience)` issues an access token with the caller-supplied `audience` (`STOREFRONT_AUDIENCE` or `STAFF_AUDIENCE`) without verifying that `session.account.plane` matches `audience`.
  - `AuthGuard.canActivate` verifies `STOREFRONT_AUDIENCE` (`aud=storefront`) but does not verify `actor.plane === 'marketplace'` (unlike `StaffAuthGuard` at `apps/api/src/auth/staff-auth.guard.ts:37`).
  - **Impact:** A staff account's email + password (without TOTP) can log in via `POST /identity/v1/auth/login`, obtain a `Session` refresh token, and pass that refresh token to `POST /identity/v1/staff/auth/token/refresh` (`SessionService.rotate(..., STAFF_AUDIENCE)`), obtaining an `aud=admin` access token with full staff permissions and completely bypassing mandatory TOTP MFA.
- **Suggested Fix:** Reject `account.plane !== 'marketplace'` in `IdentityService.login` and `IdentityService.readSession`, enforce `actor.plane === 'marketplace'` in `AuthGuard.canActivate`, and enforce `session.account.plane` matching `audience` (`staff` for `STAFF_AUDIENCE`, `marketplace` for `STOREFRONT_AUDIENCE`) inside `SessionService.rotate`.

---

### HIGH

#### F-002 — Non-Atomic Single-Use Recovery Code Consumption (Concurrent Replay)
- **Severity:** HIGH
- **Domain:** Identity & Auth (`plan/16-security.md` §1)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Concurrency / Idempotency)
- **Files & Symbols:**
  - `apps/api/src/identity/totp.service.ts`: `TotpService.verifyLoginCode` (`:88-103`)
- **Evidence:**
  - `verifyLoginCode` reads `prisma.recoveryCode.findFirst({ where: { accountId, codeHash: hash, usedAt: null } })` and then runs `prisma.recoveryCode.update({ where: { id: recovery.id }, data: { usedAt: new Date() } })`.
  - Unlike `PasswordResetService.consume` (`apps/api/src/identity/password-reset.service.ts:55-64`) and `StaffInviteService.accept` (`apps/api/src/identity/staff-invite.service.ts:90-98`), it does not use an atomic conditional `updateMany({ where: { id: recovery.id, usedAt: null }, data: { usedAt: new Date() } })` with a `count === 1` check. Two concurrent logins using the same single-use recovery code can both succeed.
- **Suggested Fix:** Replace `update` with atomic `updateMany({ where: { id: recovery.id, usedAt: null }, data: { usedAt: new Date() } })` and return `result.count === 1`.

#### F-003 — KYC Document IDOR Existence Leak (`403` vs `404`) & Non-Transactional Status Recalculation
- **Severity:** HIGH
- **Domain:** Seller Management & KYC (`plan/05-features-seller.md`, `plan/16-security.md` §2)
- **Rule Violated:** `plan/16-security.md` §2 (`404-not-403` IDOR hiding), `CODING-RULES.md` Q1, `VERIFY_RULES.md` §3
- **Files & Symbols:**
  - `apps/api/src/seller/kyc.service.ts`: `KycService.submitDocument` (`:107-130`), `KycService.getViewUrl` (`:163-175`), `KycService.reviewDocument` (`:249-300`)
- **Evidence:**
  - `getViewUrl` throws `AppError('FORBIDDEN', 403)` when `actor.plane === 'marketplace'` and `doc.seller.accountId !== actor.accountId`, confirming that `documentId` exists instead of returning `404 KYC_DOCUMENT_NOT_FOUND`.
  - `reviewDocument` updates `kycDocument`, queries `allDocs`, and updates `seller.kycStatus` outside `prisma.$transaction`; concurrent reviews of two documents for the same seller can race and persist a stale `seller.kycStatus`. `submitDocument` similarly updates `kycDocument` and `seller.kycStatus` without a transaction.
- **Suggested Fix:** Return `404 KYC_DOCUMENT_NOT_FOUND` for unauthorized marketplace callers in `getViewUrl`, and wrap `submitDocument` and `reviewDocument` status recalculations in `prisma.$transaction`.

#### F-004 — Bulk CSV Offer Import Skips Outbox Events & Meilisearch Reindex (and Ignores `backorder`)
- **Severity:** HIGH
- **Domain:** Catalog & Search Indexing (`plan/11-search-and-catalog.md`, `plan/05-features-seller.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Caching & State Invalidation)
- **Files & Symbols:**
  - `apps/workers/src/catalog-import/bulk-import-processor.ts`: `processBulkImportJob` (`:242-340`)
- **Evidence:**
  - After upserting offers/stock (`:242-300`) and calling `recalculateBuybox(db, variantId)` (`:324`), `processBulkImportJob` never writes an `inventory.outbox` event and never enqueues a `search-index` job. Offers, prices, stock availability, and Buy-Box winners updated by bulk CSV import remain stale in Meilisearch.
  - Additionally, `:281-297` auto-sync `offer.status` to `'out_of_stock'` when `totalAvailable === 0` without checking `stocks.some((s) => s.backorder)` (unlike `StockService.syncOfferStatus` at `apps/api/src/inventory/stock.service.ts:313-325`).
- **Suggested Fix:** Emit `inventory` outbox events (or enqueue `search-index` upsert jobs for `affectedVariantIds`) and respect `backorder` flags using the same status-sync rule as `StockService.syncOfferStatus`.

#### F-005 — `MediaService.update`, `remove`, `putTag`, and `removeTag` Omit `ownerType`/`ownerId` from Outbox Payloads
- **Severity:** HIGH
- **Domain:** Catalog Media & Search Indexing (`plan/26`, `plan/11`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Caching & State Invalidation)
- **Files & Symbols:**
  - `apps/api/src/catalog/media.service.ts`: `MediaService.update` (`:452-455`), `remove` (`:508`), `putTag` (`:647-650`), `removeTag` (`:687-689`)
  - `apps/workers/src/outbox/outbox-relay.ts`: `toSearchIndexJob` (`:120-126`)
- **Evidence:**
  - `toSearchIndexJob` resolves `productId`/`variantId` for `aggregate_type === 'media_asset'` exclusively from `payload.ownerType` and `payload.ownerId`, returning `null` if neither is present.
  - While `MediaService.create` (`:198`) and `MediaService.reorder` (`:580`) include `ownerType` and `ownerId`, `update`, `remove`, `putTag`, and `removeTag` omit them. Rejecting, deleting, replacing, or re-tagging a product's primary image therefore never triggers a Meilisearch reindex.
- **Suggested Fix:** Include `ownerType` and `ownerId` in the outbox payload of `MediaService.update`, `remove`, `putTag`, and `removeTag`.

#### F-006 — Lost Chargeback Ledger Journal Imbalance on Wallet + Card Parcels
- **Severity:** HIGH
- **Domain:** Payments, Ledger & Chargebacks (`plan/44-stripe-payments.md`, `plan/47-returns.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (SSoT / double-entry ledger invariants)
- **Files & Symbols:**
  - `packages/payments/src/ledger/journals.ts`: `chargebackOpenedJournal` (`:339`), `buildChargebackLostJournal` (`:375-406`)
  - `apps/workers/src/payments/stripe-events-processor.ts`: `processStripeEvent` (`:369, 489-535`)
- **Evidence:**
  - `stripe-events-processor.ts:369` treats `amountMinor === capture.amountMinor` as a full dispute, and `chargebackOpenedJournal` (`journals.ts:339`) debits `chargeback_hold` for `capture.amountMinor` (`totalMinor - walletPaidMinor`).
  - On `outcome === 'lost'`, `buildChargebackLostJournal` (`journals.ts:399`) credits `ledgerAccounts.chargebackHold` for `amounts.totalMinor` (the full `subOrder.totalMinor`) and debits `sellerAccount` (`escrow` or `seller_receivable`) for the full `sellerNet`. When `walletPaidMinor > 0n` (partial wallet + card payment), `chargeback_hold` is debited for `capture.amountMinor` and credited for `totalMinor`, leaving `chargeback_hold` permanently out of balance by `walletPaidMinor`.
- **Suggested Fix:** Reconcile `walletPaidMinor` in `buildChargebackLostJournal` (credit `chargeback_hold` only for the captured/disputed card portion and credit `buyer_wallet` / `platform` settlement accordingly per wallet chargeback rules).

#### F-007 — Stripe Tax Recording & Sweeper Miss Wallet-Only Paid Parcels
- **Severity:** HIGH
- **Domain:** Tax & VAT Engine (`plan/33-tax-and-vat-engine.md` TX-T13–T15)
- **Rule Violated:** `VERIFY_RULES.md` §3 (SSoT / tax recording completeness)
- **Files & Symbols:**
  - `packages/payments/src/tax/tax-record.ts`: `recordParcelTax` (`:118-156`), `findTaxRecordCandidates` (`:331-335`)
- **Evidence:**
  - `recordParcelTax` only considers `paymentCapture` (`status === 'succeeded'`) or `cashCollection`, returning `{ status: 'not_due' }` otherwise. `findTaxRecordCandidates` similarly restricts its `paid` CTE to `WHERE c."id" IS NOT NULL OR cc."id" IS NOT NULL`.
  - Card parcels paid 100% with buyer wallet (`walletPaidMinor === totalMinor`) have no `payment.capture` or `payment.cash_collection` row (only a `ledger.journal` `type = 'sale'` entry), even though `subOrder.taxCalculationRef` is populated. Consequently, Stripe Tax sales and subsequent refund reversals are never recorded for wallet-only parcels.
- **Suggested Fix:** Include `sub_order.wallet_paid_minor > 0` with a posted `sale` journal (or `sub_order.paid_at` / `ledger.journal` `type = 'sale'`) in both `recordParcelTax` and `findTaxRecordCandidates`.

#### F-008 — Invoice & Credit Note Issuance Misses Wallet-Only Paid Parcels
- **Severity:** HIGH
- **Domain:** Invoices, Credit Notes & Packing Slips (`plan/46-invoices.md` INV-D1, INV-D9)
- **Rule Violated:** `VERIFY_RULES.md` §3 (SSoT / document issuance completeness)
- **Files & Symbols:**
  - `packages/payments/src/documents/issue.ts`: `issueDocument` (`:160-185`), `findDocumentCandidates` (`:331-337`)
  - `apps/api/src/orders/order-documents.service.ts`: `OrderDocumentsService.loadForParcels` (`:88-100`)
- **Evidence:**
  - `issueDocument` returns `{ status: 'not_due' }` when `capture?.status !== 'succeeded' && !cash`, and `findDocumentCandidates` filters its `paid` CTE to `WHERE c."id" IS NOT NULL OR cc."id" IS NOT NULL`. `OrderDocumentsService.loadForParcels` also builds `paidSet` solely from `paymentCapture` and `cashCollection`.
  - Parcels paid 100% via buyer wallet never receive an invoice PDF, and any subsequent refund credit note also returns `'not_due'` because `issueDocument` (`:163-169`) requires the invoice to be due first.
- **Suggested Fix:** Treat wallet-only paid parcels (settled `sale` journal / `walletPaidMinor === totalMinor`) as paid in `issueDocument`, `findDocumentCandidates`, and `OrderDocumentsService.loadForParcels`.

#### F-009 — `RateLimitGuard` Trusts Unvalidated `X-Forwarded-For` Header
- **Severity:** HIGH
- **Domain:** API Security & Rate Limiting (`plan/16-security.md` §1)
- **Rule Violated:** `plan/16-security.md` §1 (Rate limiting integrity)
- **Files & Symbols:**
  - `apps/api/src/common/rate-limit.guard.ts`: `clientIp` (`:58-62`)
  - `apps/api/src/main.ts`: `bootstrap` (`:53`)
- **Evidence:**
  - `main.ts:53` configures `app.set('trust proxy', 1)` so Express computes `req.ip` safely from the rightmost trusted hop. However, `RateLimitGuard` ignores `req.ip` whenever `req.headers['x-forwarded-for']` is present and takes `fwd.split(',')[0]!.trim()` (the leftmost client-supplied value).
  - Any caller can spoof `X-Forwarded-For: <random-ip>` on each request to bypass per-IP rate limits on login, registration, password reset, and checkout endpoints.
- **Suggested Fix:** Use `req.ip ?? req.socket.remoteAddress ?? 'unknown'` directly in `clientIp(req)` so Express's `trust proxy` configuration is respected.

---

### MED

#### F-010 — Full-List Reloads on Mutation Across 10 Admin, Seller, and Storefront UI Surfaces
- **Severity:** MED
- **Domain:** Cross-Cutting UI State Management
- **Rule Violated:** `VERIFY_RULES.md` §3 ("No Full-List Reloads on Mutation")
- **Files & Symbols:**
  1. `apps/admin/src/features/returns/admin-returns-view.tsx:487-494` (`AdminReturnsView` -> `onChanged` calls `void load()`, resetting table to skeleton)
  2. `apps/admin/src/features/shipping/shipping-view.tsx:124-135` (`ShippingView` -> `ZoneFormModal` `onSaved` ignores saved zone and calls `resync()`)
  3. `apps/admin/src/features/carrier-labels/labels-view.tsx:134-149` (`LabelsView.write()` calls `await load()`, setting `setList(null)` skeleton)
  4. `apps/admin/src/features/cash/cash-view.tsx:131` (`CashView.receive` optimistically removes row then immediately calls `void load('holders', true)`)
  5. `apps/admin/src/features/slots/slots-view.tsx:303-310` (`SlotFormModal` `onSaved` calls `list.refresh()` when saved item belongs to active tab)
  6. `apps/seller/src/features/reviews/seller-reviews-view.tsx:163-167` (`submitAnswer` calls `void load()` instead of patching `answers` in place)
  7. `apps/storefront/src/features/reviews/pdp-qa-section.tsx:151-155` (`handleAnswer` calls `void load()` instead of appending returned `ProductAnswerDto`)
  8. `apps/storefront/src/features/reviews/pdp-reviews-section.tsx:182-186` (`handleReviewSaved` calls `void loadReviews()`)
  9. `apps/storefront/src/features/points/points-view.tsx:171-173` (`CheckinCard` `onCheckedIn` calls `void load()`, replacing page with `<Skeleton>`s)
  10. `apps/storefront/src/features/cart/components/cart-view.tsx:145, 304, 327, 352, 376, 395` (`commitDelete`, `handleSaveForLater`, `handleMoveToCart`, `handleRemoveSaved`, `handleAcknowledgeAlert`, `handleAcknowledgeInfoOnly` call `await loadCartData()` instead of patching local state from API responses)
  11. `apps/admin/src/features/catalog/brands/` (creating a brand triggers a full `GET /api/admin/brands` reload)
  12. `apps/admin/src/features/campaigns/campaign-detail-view.tsx:247-248, 257` (`CampaignInviteModal` `onSent` & cancel `ReasonModal` `onSubmit` increment `reloadKey`, forcing a full entries reload)
  13. `apps/seller/src/features/campaigns/seller-campaign-detail.tsx:107-111` (`done()` calls `void load(true)` on accept/withdraw/apply)
- **Suggested Fix:** Patch local list/state in memory using the mutation response (or optimistic update with rollback) rather than triggering full list/page re-fetches.

#### F-011 — `ShadowDraftService.getDiff` Falls Back to Raw UUIDs for Missing Brand/Category
- **Severity:** MED
- **Domain:** Catalog Governance (`plan/32`, `plan/26`)
- **Rule Violated:** `VERIFY_RULES.md` §4 & §6 (Identifier/Foreign-Key Display Resolution)
- **Files & Symbols:**
  - `apps/api/src/catalog/services/shadow-draft.service.ts`: `ShadowDraftService.getDiff` (`:489-555`)
- **Evidence:**
  - For `brandId` (`:498-516`) and `categoryId` (`:529-555`), when the referenced `Brand` or `Category` record is missing, `getDiff` falls back to `liveProduct.brandId`, `proposedVal`, or `liveProduct.categoryId` (raw UUIDs) instead of an explicit `"(deleted)"` / `"(not found)"` display fallback.
- **Suggested Fix:** Return an explicit localized/sentinel fallback (e.g. `"(deleted)"` or `"(not found)"`) whenever a referenced `Brand` or `Category` record cannot be resolved.

#### F-012 — Raw UUID Fallbacks in Admin Reviews, Seller Reviews/Q&A, BOGO Form, and Admin Wallet Cash-outs
- **Severity:** MED
- **Domain:** Reviews, Q&A, Promotions & Wallet (`plan/34`, `plan/35`, `plan/47`)
- **Rule Violated:** `VERIFY_RULES.md` §4 (Identifier/Foreign-Key Display Resolution)
- **Files & Symbols:**
  - `apps/api/src/reviews/reviews.service.ts:653-656` (`ReviewsService.listAdminReviews`)
  - `apps/api/src/reviews/qa.service.ts:329, 442` (`QaService.listSellerReviews`, `QaService.listSellerQuestions`)
  - `apps/admin/src/features/wallet/wallet-cashouts-view.tsx:298` (`WalletCashoutsView`)
  - `apps/admin/src/features/bogo-deals/bogo-deal-form-modal.tsx:322` (`BogoDealFormModal`: `{deal.sellerName ?? deal.sellerId}`)
- **Evidence:**
  - `listAdminReviews` falls back to raw `r.productId` and `r.accountId` when missing (`product ? ... : r.productId`, `emailMap.get(r.accountId) ?? r.accountId`).
  - `listSellerReviews` and `listSellerQuestions` fall back to raw `r.productId` / `q.productId` (unlike `ReportsDisputesService.listAdminReports` at `reports-disputes.service.ts:288-302`).
  - `WalletCashoutsView` renders `{row.buyerEmail ?? row.buyerAccountId}` when `buyerEmail` is `null`.
- **Suggested Fix:** Use explicit `"(deleted)"` / `"(not found)"` fallbacks instead of raw UUIDs.

#### F-013 — Raw UUIDs & Missing Filter Options in Audit Log
- **Severity:** MED
- **Domain:** Audit Log (`plan/06`)
- **Rule Violated:** `VERIFY_RULES.md` §3 & §4 (Audit Trails & FK Display Resolution)
- **Files & Symbols:**
  - `apps/api/src/identity/audit.controller.ts`: `RESOLVED_AUDIT_TARGET_HANDLERS` (`:43-62`), `AuditController.resolveEntityNames` (`:219-498`)
  - `apps/admin/src/features/audit-log/components/audit-log.tsx`: `DOMAINS` (`:65`), `TARGET_TYPES` (`:75-94`), `targetHref` (`:112-150`)
- **Evidence:**
  - `resolveEntityNames` does not resolve `notification_template`, `address`, or `session` target types, leaving raw UUIDs in the Audit Log UI.
  - `DOMAINS` and `TARGET_TYPES` filter dropdowns omit `'buyer'` and `'notification_template'`, and `targetHref` does not link `targetType === 'buyer'` to `/buyers/${event.targetId}`.
- **Suggested Fix:** Register entity name resolvers for `notification_template`, `address`, and `session`, and add missing domain/target-type filters and buyer link routing.

#### F-014 — `handleUpsert` by `productId` Does Not Prune Inactive/Deleted Variants in Meilisearch
- **Severity:** MED
- **Domain:** Search Indexer (`plan/11-search-and-catalog.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Caching & State Invalidation)
- **Files & Symbols:**
  - `apps/search-indexer/src/indexer/search-index-processor.ts`: `handleUpsert` (`:162-177`)
- **Evidence:**
  - When `handleUpsert` runs with `productId` on an `active` product, it queries only `status: 'active', deletedAt: null` variants and calls `index.addDocuments(docs)` without deleting previously indexed variants of that product that became inactive or deleted. (Also confirmed: `handleReindexAll` at `:198-239` does not clean up orphaned documents, matching open item A7 in `plan/FEATURE-INDEX.md`.)
- **Suggested Fix:** Fetch all variant IDs for the product (or filter-delete `productId = ...` in Meilisearch before `addDocuments` / delete inactive variant IDs).

#### F-015 — `robots.ts` Disallow Rules Omit `/[locale]/` Prefix
- **Severity:** MED
- **Domain:** Storefront SEO (`plan/10-seo-strategy.md` §5)
- **Rule Violated:** `VERIFY_RULES.md` §7 (Sitemaps & Robots Management)
- **Files & Symbols:**
  - `apps/storefront/src/app/robots.ts:7-11` (`robots`)
- **Evidence:**
  - `disallow` lists `['/api/', '/account/', '/cart/', '/checkout/', '/*/search']`. Because all storefront pages are locale-prefixed (`/[locale]/account/...`, `/[locale]/cart`, `/[locale]/checkout`), `/account/`, `/cart/`, and `/checkout/` do not match `/en/account/`, `/en/cart`, or `/en/checkout` (unlike `'/*/search'`).
- **Suggested Fix:** Use locale-wildcard paths (`'/*/account/'`, `'/*/cart'`, `'/*/checkout'`) or both prefixed and unprefixed patterns.

#### F-016 — `sitemap.ts` Lacks Resilience Around `fetchCategories()` / `searchProducts()` and Caps Products at 100
- **Severity:** MED
- **Domain:** Storefront SEO (`plan/10-seo-strategy.md` §5)
- **Rule Violated:** `VERIFY_RULES.md` §7 (Sitemaps & Robots Management)
- **Files & Symbols:**
  - `apps/storefront/src/app/sitemap.ts:30, 88` (`sitemap`)
- **Evidence:**
  - `fetchBrandDirectory()` and `fetchPublicCampaigns()` are wrapped in `try/catch`, but `fetchCategories()` (`:30`) and `searchProducts({ page: 1, sortBy: 'relevance', limit: 100 })` (`:88`) are unguarded and will fail the entire `/sitemap.xml` response on a `503 SEARCH_UNAVAILABLE`. Product sitemap entries are also hardcoded to the first 100 hits without pagination.
- **Suggested Fix:** Guard `fetchCategories()` and `searchProducts()` with `try/catch` and paginate/split product sitemaps beyond 100 items.

#### F-017 — `RecoService.clearAccountHistory` Does Not Invalidate Cached Redis Affinity Key
- **Severity:** MED
- **Domain:** Recommendations v1 (`plan/52-recommendations-v1.md` RC-T14)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Caching & State Invalidation)
- **Files & Symbols:**
  - `apps/api/src/reco/reco.service.ts:210-222` (`clearAccountHistory`)
  - `apps/api/src/reco/reco-rails.service.ts:505-512` (`topCategories`)
- **Evidence:**
  - `RecoRailsService.topCategories` caches the account's top-3 affinity categories in Redis under `reco:c:${version}:aff:a:${accountId}` for `RAIL_CACHE_SECONDS` (600s).
  - `RecoService.clearAccountHistory` deletes the DB rows in Postgres but never deletes `reco:c:${version}:aff:a:${accountId}` from Redis, leaving personalized home rails showing cleared history for up to 10 minutes.
- **Suggested Fix:** Delete `reco:c:${version}:aff:a:${accountId}` (and visitor affinity keys if applicable) in Redis after committing `clearAccountHistory`.

#### F-018 — OCC Races & Unclearable Shop Fields in Seller & Notification Template Updates
- **Severity:** MED
- **Domain:** Seller Shop & Notification Templates (`plan/05`, `plan/15`)
- **Rule Violated:** `CODING-RULES.md` H7, `VERIFY_RULES.md` §3
- **Files & Symbols:**
  - `apps/api/src/seller/seller.service.ts`: `SellerService.updateMyShop` (`:622-644`), `SellerService.updateStatus` (`:727-749`)
  - `apps/seller/src/features/shop/shop-settings-form.tsx`: `ShopSettingsForm.handleSubmit` (`:91-94`)
  - `apps/api/src/notifications/notifications.service.ts`: `NotificationsService.upsertTemplate` (`:320-367`)
- **Evidence:**
  - `updateMyShop` checks `expectedUpdatedAt` in memory before `prisma.shop.update({ where: { id } })` rather than using an atomic conditional `updateMany({ where: { id, updatedAt } })`.
  - `ShopSettingsForm.handleSubmit` sends `undefined` for empty `description`, `logoUrl`, and `bannerUrl`, omitting them from JSON so a seller cannot clear those fields once set.
  - `SellerService.updateStatus` checks `expectedUpdatedAt` before opening `$transaction` without `FOR UPDATE`.
  - `NotificationsService.upsertTemplate` has no `expectedUpdatedAt` or `expectedVersion` check, allowing concurrent edits to silently overwrite each other as `version + 1`.
- **Suggested Fix:** Use atomic conditional `updateMany` / `FOR UPDATE` OCC guards on all three backend methods, add version/OCC checking to `upsertTemplate`, and send `null` for cleared optional shop fields.

#### F-019 — Soft-Deleted Addresses & Sellers Not Filtered in Buyer Search/Summary
- **Severity:** MED
- **Domain:** Buyer Management (`plan/43-buyer-and-seller-management.md`)
- **Rule Violated:** `CODING-RULES.md` N1 (Soft delete by default)
- **Files & Symbols:**
  - `apps/api/src/buyers/admin-buyers.service.ts`: `AdminBuyersService.list` (`:132`), `AdminBuyersService.summaryExtras` (`:617, 631`)
- **Evidence:**
  - `list` filters `{ addresses: { some: { fullName: ... } } }` without `deletedAt: null`. `summaryExtras` queries `prisma.address.findMany` and `prisma.seller.findMany` without `deletedAt: null`.
- **Suggested Fix:** Add `deletedAt: null` to those queries.

#### F-020 — Missing `ParseUUIDPipe` & Unchecked Session Existence on Staff Session Endpoints
- **Severity:** MED
- **Domain:** Staff Auth & Session Management (`plan/03`, `plan/06`)
- **Rule Violated:** `CODING-RULES.md` B4, `VERIFY_RULES.md` §3–4
- **Files & Symbols:**
  - `apps/api/src/identity/staff.controller.ts` (`:191, 319, 333, 353, 366, 421, 434, 452, 464`)
  - `apps/api/src/identity/session.service.ts`: `SessionService.revokeOwnSession` (`:449-462`)
  - `apps/api/src/identity/staff-accounts.service.ts`: `StaffAccountsService.revokeSession` (`:289-307`)
- **Evidence:**
  - `:accountId` and `:sessionId` params lack `ParseUUIDPipe`; malformed UUIDs cause Prisma `P2023` -> `500 INTERNAL` in `AllExceptionsFilter`.
  - `revokeOwnSession` and `revokeSession` call `revokeById` (`updateMany`) without checking `count > 0`, returning `204` and writing an `identity.staff_session_revoked` audit row even when `sessionId` does not exist.
- **Suggested Fix:** Add `ParseUUIDPipe` on UUID route params and throw `404` when `revokeById` affects `0` rows before writing the audit event.

#### F-021 — Guest-to-Buyer Cart Merge Can Set `cartItem.qty = 0` & Falls Back to `10` on Lookup Error
- **Severity:** MED
- **Domain:** Cart (`plan/12-cart-checkout-orders.md`)
- **Rule Violated:** `VERIFY_RULES.md` §4 (Validation & Integrity / stock invariants)
- **Files & Symbols:**
  - `apps/api/src/cart/cart.service.ts`: `CartService.mergeCart` (`:768-804`)
- **Evidence:**
  - When `liveOffer.totalAvailable === 0` (`cap = 0`) and `existingBuyerItem` already exists in the buyer's cart, `clampedQty = Math.min(sumQty, cap)` evaluates to `0` and updates `existingBuyerItem.qty` to `0` (unlike new lines, which check `if (cap > 0 ...)`).
  - Additionally, if `offerService.get(guestItem.offerId)` throws, `availableStock` and `maxOfferQty` fall back to `10` (`:769-777`) instead of `0`.
- **Suggested Fix:** Guard `existingBuyerItem` updates against `cap <= 0` (delete or keep out-of-stock alert without writing `qty = 0`) and fail-closed (`0`) when `offerService.get` fails.

#### F-022 — `IdempotencyService` Silently Drops Idempotency Protection on Redis Set/Get Failure or Expired Pending Lock
- **Severity:** MED
- **Domain:** Cross-Cutting API Infrastructure (`plan/08-api-design.md` §6)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Idempotency)
- **Files & Symbols:**
  - `apps/api/src/common/idempotency.service.ts`: `IdempotencyService.run` (`:55-58, 92-104`)
- **Evidence:**
  - If `redis.client.set` (`NX`) or `redis.client.get` throws, `IdempotencyService.run` logs a warning and calls `execute()` without idempotency protection.
  - If `existing` is `null` (pending lock expired at 30s or evicted right after `NX`), `:100-104` immediately call `execute()` without re-acquiring the `NX` lock.
- **Suggested Fix:** On critical money/order-placement scopes, either fail closed (`503` / `409`) or use DB-backed idempotency keys rather than silently bypassing idempotency on Redis errors/eviction.

---

### LOW

#### F-023 — `MediaFormModal` Kind Toggle Only Preserves Video Fields When `getMediaKindFromKey(fileKey)` Matches
- **Severity:** LOW
- **Domain:** Catalog Media UI (`plan/26`)
- **Rule Violated:** `VERIFY_RULES.md` §3 & §4 (Reactive Field Round-Trip Integrity)
- **Files & Symbols:**
  - `apps/admin/src/features/catalog/products/product-media-dialog.tsx:884-942` (`MediaFormModal`)
- **Evidence:**
  - Toggling `Video` -> `Image` only snapshots `clearedVideoFieldsRef.current` (`fileKey`, `posterKey`, `durationS`) when `getMediaKindFromKey(currentFileKey) === 'video'`. Entering `posterKey`/`durationS` (or an extensionless external URL where `getMediaKindFromKey` returns `null`) and toggling `Video` -> `Image` -> `Video` loses those fields.
- **Suggested Fix:** Snapshot `posterKey`/`durationS` (and `fileKey` when non-empty) regardless of `getMediaKindFromKey`, and clear `clearedVideoFieldsRef` only when the admin manually edits those fields.

#### F-024 — `OutboxRelay` Poll List & `plan/FEATURE-INDEX.md` Count Lag
- **Severity:** LOW (Informational / Doc Verification Note)
- **Domain:** Background Jobs & Outbox (`plan/31-background-jobs-and-queues.md`)
- **Files & Symbols:**
  - `apps/workers/src/outbox/outbox-relay.ts:13-21` (`OUTBOX_SCHEMAS`)
  - `packages/db/prisma/schema.prisma`: `Outbox`, `CatalogOutbox`, `SellerOutbox`, `InventoryOutbox`, `CartOutbox`, `OrderOutbox`, `ReviewOutbox`
- **Evidence:**
  - `OUTBOX_SCHEMAS` polls all 7 outbox tables currently defined in `schema.prisma` (`catalog`, `inventory`, `seller`, `identity`, `cart`, `orders`, `review`), which matches the schema. (`plan/FEATURE-INDEX.md` under section `17/18/19/20` still says "now 6 (`cart`, `orders` added)" — minor doc lag for `review`.)

#### F-025 — Non-Message Report Resolution Lacks `FOR UPDATE` / Status Guard
- **Severity:** LOW
- **Domain:** Fraud Reports (`plan/35-reviews-ratings-and-disputes.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Idempotency)
- **Files & Symbols:**
  - `apps/api/src/reviews/reports-disputes.service.ts:375-397` (`ReportsDisputesService.resolveReport`)
- **Evidence:**
  - `SELECT ... FOR UPDATE` and `status IN ('pending', 'investigating')` are gated by `if (isMessage)` (`:375`). Concurrent `resolveReport` calls for `product` or `review` reports can both execute and emit duplicate `DomainEvent.REPORT_RESOLVED` outbox events and audit rows.
- **Suggested Fix:** Apply the `FOR UPDATE` + status transition guard uniformly to all report types.

#### F-026 — Raw Enum Strings Rendered in Seller Reviews/Q&A/Disputes UI
- **Severity:** LOW
- **Domain:** Seller Reviews & Disputes (`plan/35`)
- **Rule Violated:** `CODING-RULES.md` L1, `VERIFY_RULES.md` §9
- **Files & Symbols:**
  - `apps/seller/src/features/reviews/seller-reviews-view.tsx:354, 397`
- **Evidence:**
  - `a.authorType` (`:354`) and `d.status` (`:397`) render raw enum strings instead of translated labels.

#### F-027 — Hard-Coded Tab Labels in Seller Shop Settings & Full-List Reload on Bulk Staff Session Revoke
- **Severity:** LOW
- **Domain:** Seller Shop & Staff Sessions (`plan/05`, `plan/06`)
- **Rule Violated:** `CODING-RULES.md` L1, `VERIFY_RULES.md` §3
- **Files & Symbols:**
  - `apps/seller/src/features/shop/shop-settings-form.tsx:154-160` (hard-coded `'Store Profile'` and `'Identity & KYC Verification'`)
  - `apps/admin/src/features/staff-sessions/components/session-list.tsx:88-90` (`confirmBulk` calls `list.refresh()` instead of patching `list.setItems`)

#### F-028 — Payout Retry Does Not Re-Check `availableMinor - owedMinor >= row.amountMinor`
- **Severity:** LOW
- **Domain:** Seller Payouts (`plan/45-payouts.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3–4 (Payout eligibility invariants)
- **Files & Symbols:**
  - `packages/payments/src/payouts/run.ts:300-303` (`retryOpenRows`)
- **Evidence:**
  - `retryOpenRows` filters out `AMOUNT_REASONS` (`below_minimum`, `nothing_to_pay`) and does not verify `state.balances.availableMinor - state.balances.owedMinor >= row.amountMinor`. Retrying a `failed` payout after a refund or chargeback reduced `availableMinor` sends the original `row.amountMinor` to Stripe, driving `seller_available` negative.

#### F-029 — Escrow Release Notification Payload Ignores Prior Returns & Shipping Adjustments
- **Severity:** LOW
- **Domain:** Escrow & Notifications (`plan/42-order-lifecycle.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (SSoT for money display)
- **Files & Symbols:**
  - `apps/workers/src/orders/escrow-release-sweeper.ts:183-208` (`sweepEscrowRelease`)
- **Evidence:**
  - `payload.amountMinor` is computed as `sub.itemsSubtotalMinor - sub.sellerDiscountMinor - sub.commissionMinor`, whereas `releasedMinor` (`:183-186`) posted to `seller_available` accounts for prior return refunds (`taken`) and shipping/shipping-discount adjustments.

#### F-030 — `PaymentAuthorization.paymentMethodRef` Persisted as `null` for Saved Cards
- **Severity:** LOW
- **Domain:** Checkout & Payments (`plan/44-stripe-payments.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Audit / data integrity)
- **Files & Symbols:**
  - `apps/api/src/checkout/checkout.service.ts:2997` (`CheckoutService.placeOrder`)
- **Evidence:**
  - `tx.paymentAuthorization.create` sets `paymentMethodRef: input.paymentMethodRef ?? null` instead of `pmRef || null`. When `input.savedCardId` is used, `input.paymentMethodRef` is `undefined`, persisting `null`.

#### F-031 — Concurrent Digital Key Checkouts Risk False Out-of-Stock Without `SKIP LOCKED`
- **Severity:** LOW
- **Domain:** Digital Goods (`plan/51-digital-goods.md`)
- **Rule Violated:** `VERIFY_RULES.md` §4 (Corner Cases)
- **Files & Symbols:**
  - `packages/payments/src/digital/key-hold.ts:37-57` (`holdLicenseKeys`)
- **Evidence:**
  - Uses `LIMIT ${input.qty} FOR UPDATE` without `SKIP LOCKED`. Under PostgreSQL `READ COMMITTED`, two concurrent checkouts for the same key offer serialize on the first `qty` free rows; the second sees them held after the first commits and fails with out-of-stock even when more free keys exist. (Double-allocation is safely prevented.)

#### F-032 — Audit Event Written Before Retryable Return Refund Execution
- **Severity:** LOW
- **Domain:** Returns (`plan/47-returns.md`)
- **Rule Violated:** `VERIFY_RULES.md` §3 (Audit Trails)
- **Files & Symbols:**
  - `apps/api/src/orders/returns.service.ts:1409-1435` (`ReturnsService.retryAdminReturnRefund`)
- **Evidence:**
  - `this.prisma.auditEvent.create` (`action: 'returns.refund_retried'`, `:1423-1430`) commits before `this.payments.returnRefund(row.id, ...)` (`:1431`). If `returnRefund` throws, a false audit row remains persisted.

#### F-033 — Untracked/Dirty Files in `shopnetic-review` (`apps/api/src/main.t`, `REVIEW_ENV.md` formatting)
- **Severity:** LOW
- **Domain:** Repository Hygiene
- **Evidence:**
  - `git status --short` in `/var/www/html/idea/shopnetic-review` shows an empty untracked file `apps/api/src/main.t` (0 bytes) and `REVIEW_ENV.md` failing `pnpm format:check`.

#### F-034 — Test Coverage Gaps in Identity & Seller Rating Worker
- **Severity:** LOW
- **Domain:** Testing (`VERIFY_RULES.md` §5)
- **Evidence:**
  - `apps/workers/src/sellers/seller-rating-job.ts` (`refreshSellerRatings`) has no unit or integration test file in `apps/workers/src/sellers/`.
  - `apps/api/src/identity/staff-auth.integration.test.ts` and `apps/api/src/buyers/admin-buyers.integration.test.ts` lack tests for cross-plane login/refresh rejection (`F-001`) and concurrent recovery code replay (`F-002`).

#### F-035 — Plan Doc Drift in `plan/03`, `plan/15`, `plan/16`, `plan/FEATURE-INDEX.md`
- **Severity:** LOW
- **Domain:** Plan Docs (`VERIFY_RULES.md` §5)
- **Evidence:**
  - `plan/03-users-and-rbac.md` §1 claims "an admin token gets `401` on storefront routes" (contradicted by `F-001`).
  - `plan/16-security.md` §1 account-status table marks Buyer/Seller `anonymized` as "Not explicitly handled", whereas `IdentityService.login` and `ActorService.forAccount` actively reject `buyerStatus === 'anonymized'` via `apps/api/src/identity/buyer-gate.ts`.
  - `plan/15-realtime-and-notifications.md` §1 omits `wallet` (`wallet:manage`) and `campaigns` (`campaign:manage`) from the admin ticket queue list (`apps/api/src/notifications/realtime-ticket.service.ts:16-22`).

#### F-036 — Plan Doc Drift & Missing Resiliency Test Group in `plan/35-reviews-ratings-and-disputes.md`
- **Severity:** LOW
- **Domain:** Plan Docs (`VERIFY_RULES.md` §5, `AGENTS.md` §J)
- **Files & Symbols:**
  - `plan/35-reviews-ratings-and-disputes.md:167-220` (§5 UI Tests Specification)
- **Evidence:**
  - Missing the required Loading, Error & Network Resiliency test group at the end of §5; unsorted test IDs in Group 1 (`1.1`, `1.3`, `1.2`) and Group 2 (`2.1`, `2.3`, `2.2`); row `5.5` states `Only "Item not received"` without reflecting digital-order dispute reasons (`disputeReasonFits` in `reports-disputes.service.ts:496`, `plan/51` DG-T16).

#### F-037 — All 4 Features in `plan/35` Remain "Built, review pending"
- **Severity:** LOW (Status / Verification Gate Note)
- **Domain:** Reviews, Q&A, Reports & Disputes (`plan/35`, `plan/FEATURE-INDEX.md`)
- **Evidence:**
  - Verified-purchase reviews, Community Q&A, Fraud reporting (suppress action), and A-to-Z disputes are marked `Built, review pending` in `plan/FEATURE-INDEX.md` (with `F-010`, `F-012`, `F-025`, `F-026`, `F-036` identified in this sweep).

#### F-038 — Prisma Schema vs. Migration / Live DB Drift
- **Severity:** MED
- **Domain:** Database & Migrations (`plan/25-database-conventions.md`, `VERIFY_RULES.md` §3)
- **Files & Symbols:**
  - `packages/db/prisma/schema.prisma` vs `packages/db/prisma/migrations/`
- **Evidence:**
  - `prisma migrate status` reports all `126` migrations applied, but `prisma migrate diff --from-url <review_db> --to-schema-datamodel prisma/schema.prisma --script` emits non-empty DDL drift: missing/renamed indexes (`catalog.category_path_gist_idx`, `orders.sub_order_status_id_idx`, `payment.payment_auth_expires_sub_order_idx`, `payment.reconciliation_issue_kind_provider_our_key`, `messaging.message_source_event_id_uniq`, `messaging.thread_order_sub_order_uniq`, `promotion.coupon_redemption_coupon_account_active_idx`, `seller.seller_stripe_account_ref_key`), renamed FK constraints, and `DEFAULT` mismatches on `id`/`updated_at` across `digital`, `messaging`, `orders`, `payment`, `promotion`, `reco`, and `shipping`.
- **Suggested Fix:** Reconcile `schema.prisma` and future expand-only migrations so `prisma migrate diff` is clean.

---

## Specialized Deep-Dive Audit Additions (2026-12-24)

#### F-039 — Missing `ParseUUIDPipe` Across 22 Additional API Controllers (`P2023` -> `500 INTERNAL`)
- **Severity:** MED
- **Domain:** API Boundary Validation (`plan/08`, `CODING-RULES.md` B4)
- **Files & Symbols:**
  - `catalog/{brand,category,category-option,media,option-type,product,product-option,shadow-draft,value-set,variant}.controller.ts`
  - `inventory/{bulk-offer,inventory}.controller.ts`
  - `orders/buyer-returns.controller.ts` (`:36, 53` `@Param('subOrderId')`)
  - `reviews/{admin-disputes,admin-reviews,reports-disputes,reviews,seller-disputes,seller-reviews}.controller.ts`
  - `seller/{admin-kyc,seller-catalog,seller-kyc,seller}.controller.ts`
- **Evidence:**
  - All `@UseGuards` / `@RequirePermission` decorators across all 35 API modules passed (`0` unguarded private routes). However, the 22 controllers above accept raw `@Param('...Id')` strings without `ParseUUIDPipe`, causing Prisma `P2023` -> `500 INTERNAL` on malformed UUIDs (live-verified `GET /admin/v1/brands/not-a-uuid` -> `500` and `GET /seller/v1/offers/not-a-uuid` -> `500`).

#### F-040 — 7 Additional Cross-Owner `403 FORBIDDEN` Responses Instead of `404` (`plan/16-security.md` §2)
- **Severity:** MED
- **Domain:** API IDOR Existence Hiding (`plan/16-security.md` §2)
- **Files & Symbols:**
  - `payment/seller-statements.service.ts:53` (`SellerStatementsService.download`)
  - `coupons/spend-tier.service.ts:511, 643` (`SpendTierService`)
  - `coupons/coupon.service.ts:1036, 1077, 1123, 1267` (`CouponService`)
  - `coupons/bogo-deal.service.ts:589, 764` (`BogoDealService`)
  - `reviews/reviews.service.ts:479` (`ReviewsService.updateReview`)
  - `reviews/qa.service.ts:275, 368` (`QaService`)
  - `inventory/bulk-offer.service.ts:310` (`BulkOfferService.getJob`)
- **Evidence:**
  - Each method fetches the record by ID (returning `404` if absent) and then throws `403 FORBIDDEN` when owned by a different seller/buyer, leaking existence of another tenant's resource ID.
