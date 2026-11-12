# 32 — Catalog Lifecycle, Product Guards & Corner Cases

Status: DECIDED (2026-10-08)
Related: `07-data-model.md`, `12-cart-checkout-orders.md`, `22-risks-and-open-questions.md`, `25-database-conventions.md`, `26-catalog-options-variants-brands.md`, `29-cart-and-listing-change-alerts.md`

## 1. Problem & Scope

A multi-vendor e-commerce marketplace exhibits complex lifecycle dependencies across taxonomy nodes (Category), attribution (Brand), variant specifications (Option Type, Option Value, Value Set, Category Option), master catalog entities (Product, Variant), merchant offers (Seller Listing), and buyer baskets (Cart, Wishlist, Order).

Without strict lifecycle rules and perimeter guards:
- Archiving a Category leaves products orphaned with broken breadcrumbs, invalid search facets, and undefined tax classification.
- Archiving a Brand leaves products unbranded, violating category brand requirements or creating broken storefront links.
- Mutating variant axes collapses multi-dimensional variant combinations, causing SKU collisions.
- Changing catalog attributes after checkout could silently alter historical financial and fulfillment records.

This document formalizes the universal lifecycle invariants, resolve deferred policy decisions (Q31, Q32), defines the complete 360-degree actor/system state matrix, and specifies the programmatic guards required across the platform.

---

## 2. Core Architectural Invariants

### 1. The Order Invariant (Immutable Order-Line Snapshot)
- When a buyer places an order, Step 3 of the checkout saga (`12-cart-checkout-orders.md`) captures an **immutable `order_line` snapshot** containing:
  - Product title, description snippet, and thumbnail media key
  - SKU code and selected variant combination (e.g. `{"Color": "Navy", "Size": "XL"}`)
  - Unit price (minor currency units) and currency code
  - Tax amount and platform commission accrual rate
  - Seller account ID and fulfillment SLA
- **Immobility Guarantee**: No subsequent mutation to Category, Brand, Option Type, Product status, or Seller account ever alters historical orders. Fulfilled, in-transit, delivered, and refunded orders are 100% immune to catalog changes.

### 2. Reactivity Boundary
- Catalog mutations react strictly across **pre-order surfaces**:
  - Admin catalog authoring & moderation
  - Seller portal inventory & listing management
  - Buyer browse, search, and Product Detail Page (PDP)
  - Buyer active Cart & Wishlist (`29-cart-and-listing-change-alerts.md`)
  - Checkout pre-flight session revalidation (`12-cart-checkout-orders.md` Step 1)

### 3. Guard-Before-Archive Doctrine (`07`, `25`)
- Deletion in the catalog domain is soft deletion (`deleted_at: DateTime?`).
- **Prisma Caveat**: PostgreSQL foreign keys with `ON DELETE RESTRICT` only fire on physical SQL `DELETE`. Because the platform soft-deletes via `UPDATE SET deleted_at = NOW()`, **all relational integrity guards MUST be executed programmatically in service business logic**.
- Archiving is blocked whenever a live dependent entity would be orphaned (`409 Conflict`), providing structured error codes and remediation guidance.

### 4. Separation of Catalog Item vs Seller Offer (Cascade-Disable Invariant)
- In Shopnetic's Amazon-style architecture (`ADR-0003`):
  - **Master Catalog (`Product`, `Variant`)**: Defines global specification, attributes, and media. Managed by Admins or proposed by Sellers via moderation.
  - **Seller Offer (`Offer`)**: Represents an individual merchant's price, stock, handling time, and condition attached to a Variant.
  - **Programmatic Cascade**: Archiving a Product or Variant programmatically soft-deletes and disables all attached Seller Offers (`deletedAt: new Date()`) and publishes `offer.deleted` outbox events (`VariantService.remove`, `ProductService.remove`).
  - **UI Cascade Warning**: Attempting to delete a variant with attached seller offers triggers an explicit confirmation warning (`CascadeVariantOfferDeleteConfirmModal`) querying `status=all` to accurately detail the total count of attached seller offers (active, paused, out-of-stock) that will be disabled, with an actionable undo countdown toast.
  - **Symmetric Cascade Undo & Timestamp Disambiguation**: Restoring an archived Variant (`VariantService.restore`) or Product (`ProductService.restore`) queries offers with `variantId: id, deletedAt: current.deletedAt` (the exact timestamp stamped during the cascade), ensuring that only cascaded offers are restored while any offer independently deleted prior to the cascade remains soft-deleted. Synchronously recalculates buybox after deletion and restoration.

---

## 3. Resolution of Open Policy Decisions

### Q32: Category Archival with Live Products
- **Decision**: **STRICTLY BLOCKED** (`CATEGORY_HAS_PRODUCTS`, 409).
- **Rule**: `category.service.remove()` queries `prisma.product.count({ where: { categoryId: id, deletedAt: null } })`. If `count > 0`, the operation is rejected with `CATEGORY_HAS_PRODUCTS` (409) and detail message: *"Cannot archive category while N product(s) reference it; re-categorize or archive the products first."*
- **Rationale**: Products without a category break URL structures, faceted search filters, tax codes, and breadcrumbs. Archival requires deliberate re-categorization or archival of dependent products.

### Q31: Brand Restriction Enforcement Mechanism
- **Decision**: **GATE AT SUBMISSION / MODERATION (status: `pending`, displayed as "Pending Review")**.
- **Rule**: When `brand.is_restricted = true`, creating or submitting a product proposal under that brand does not crash or block the form. Instead, the product is routed to catalog moderation with status `pending`.
- **Workflow & Ownership**:
  - For new product listings and proposals (current Admin & Moderation scope): The product row is created with `status = 'pending'`. Internal staff reviews and approves/rejects via the moderation workflow.
  - For 3P seller-initiated edits to live products (Phase 1 Seller Portal scope): Edits flow through the `product_edit_request` table rather than mutating the active product directly.
- **Seller Flow**: The seller must submit brand authorization proof / invoices before the product is published.
- **Existing Products**: Existing approved products under the brand remain active unless specifically revoked via a moderation sweep.

### Brand Archival Guard (Sibling Invariant of Q32)
- **Decision**: **STRICTLY BLOCKED** (`BRAND_HAS_PRODUCTS`, 409).
- **Rule**: `brand.service.remove()` queries `prisma.product.count({ where: { brandId: id, deletedAt: null } })`. If `count > 0`, the operation is rejected with `BRAND_HAS_PRODUCTS` (409) and detail message: *"Cannot archive brand while N product(s) reference it; use the merge tool or reassign the products first."*
- **Escape Hatch**: The admin must use the **Brand Merge Tool** (`26` Section 6) to consolidate products into an active brand, or reassign products.

### Restore Safety (Reverse Lifecycle)
- **Category Restore**: Blocked if parent category is archived (`CATEGORY_PARENT_ARCHIVED`, 409) or if name/slug collides with a live category.
- **Brand Restore**: Blocked if the brand was merged into another brand (`BRAND_MERGE_INVALID`, 422) or if name/slug collides with a live brand.
- **Product Restore**: Blocked if parent Category is currently archived (`CATEGORY_PARENT_ARCHIVED`, 409) or if its assigned Brand is currently archived (`BRAND_PARENT_ARCHIVED`, 409).
- **Variant Restore**: Blocked if parent Product is archived, or if combination signature (`comboSignature`) collides with a live variant.

### Product Category Immutability Invariant (`07-data-model.md`)
- Per `07-data-model.md`, **category is strictly fixed after product creation**.
- Re-categorizing an existing product is forbidden (`updateProduct` does not accept `categoryId`; category is displayed read-only in admin edit forms).
- **Rationale**: Changing a product's category after creation breaks variant axes contracts, value sets, tax codes, and historical taxonomy paths.
- **Remediation**: If a product was miscategorized, it must be soft-deleted (archived) and recreated under the correct category.

---

## 4. Master 360-Degree Corner-Case Matrix

| # | Event / Condition | Admin Portal | Seller Portal | Buyer Browse / PDP | Active Cart / Wishlist (`29`) | Checkout & Orders (`12`) |
|---|---|---|---|---|---|---|
| **1** | **Category Archived** (has live products) | **BLOCKED (Q32)**: `CATEGORY_HAS_PRODUCTS` (409). | N/A (Guarded). | N/A (Guarded). | N/A (Guarded). | **100% immune.** Past orders unaffected. |
| **2** | **Category Archived** (0 live products) | Soft-delete succeeds. Excluded from live views. | Category drops from seller product creation picker. | Category listing 404/410. | N/A. | **100% immune.** |
| **3** | **Category Restored** | Blocked if parent archived (`CATEGORY_PARENT_ARCHIVED`). | Re-appears in seller pickers. | Category page active again. | N/A. | N/A. |
| **4** | **Category Moved / Reparented** | Path rewritten in DB transaction. | Breadcrumb path updates in inventory. | Facets & breadcrumbs update dynamically. | Unchanged (same product & price). | **100% immune.** |
| **5** | **Category Brand Rule Changed** (e.g. `optional` → `required`) | New products must select brand. Edit form enforces on save. | Existing live products stay active. Edit form requires brand before saving. | Unchanged. Active products render as-is. | Unchanged. | **100% immune.** |
| **6** | **Category Option Added** (New required attribute) | New products must supply attribute. | Existing products stay live; flagged as "Incomplete specs". | Displayed if present, omitted if legacy. | Unchanged. | **100% immune.** |
| **7** | **Product Category Change Attempt** | **FORBIDDEN (07)**: Category is fixed post-creation (`categoryId` is immutable in API & UI). | N/A (Immutable). | N/A. | N/A. | **100% immune.** |
| **8** | **Brand Archived** (has live products) | **BLOCKED**: `BRAND_HAS_PRODUCTS` (409). Error directs to Brand Merge. | N/A (Guarded). | N/A (Guarded). | N/A (Guarded). | **100% immune.** |
| **9** | **Brand Merged** (Brand B → Brand A) | Brand B soft-deleted. Aliases moved to Brand A. | `product.brandId` updated to Brand A within merge transaction. Seller notified. | Search reindexes under Brand A. Brand B URL 301/410 redirects to Brand A. | Low-severity `info` alert: *"Brand updated to Brand A"*. | **100% immune.** Frozen receipt displays purchased brand. |
| **10** | **Brand Restricted** (`is_restricted = true`) (Q31) | Adding/submitting allowed; product status holds at `pending` ("Pending Review"). | Seller listing gated: must upload authorization/invoices. | Unapproved items hidden. Approved items visible. | Existing active cart items unchanged. | **100% immune.** |
| **11** | **Option Type Deprecated** | Hidden from new Product Option pickers. | Existing variants remain valid and sellable. Cannot create new variants with it. | Swatch/chip renders normally on PDP. Buyable. | Orderable until inventory runs out. | **100% immune.** |
| **12** | **Option Value Deprecated** | Hidden from new variant creation pickers. | Existing variants keep value. Cannot create new variants with it. | Swatch/chip renders normally on PDP. Buyable. | Orderable until inventory runs out. | **100% immune.** |
| **13** | **Option Value Renamed** | Displays updated label across admin pickers. | Displays updated label in inventory table. | PDP dynamically displays new label/swatch. | `info` alert: `option_changed` (*"Color updated"*). Non-blocking. | **100% immune.** Receipt shows frozen snapshot. |
| **14** | **Option Value Pruned from Value Set** | Dropped from category pickers for new products. | Existing variants remain sellable. Cannot create new variants with it. | Existing variant buyable on PDP. | Orderable until inventory runs out. | **100% immune.** |
| **15** | **Offered Value Removed from Product** (variants exist) | **Cascade with warning**: shows `CascadeVariantDeleteConfirmModal` ("Removing {value} will delete {count} existing variants using it"); soft-deletes referencing variants with 5s countdown undo toast. Backend `ProductOptionService.setValues` automatically cascades soft-delete and emits `catalog.variant_deleted` outbox records. | Referencing seller offers disabled. Remaining variants sellable. | Removed swatch/chip disappears from PDP picker. | If buyer had affected variant in cart: `action_required` alert (`variant_gone`). | **100% immune.** Past orders retain immutable snapshot. |
| **16** | **Category-Option Axis Demoted** | Cannot add axis to new products. | **BLOCKED**: `CATEGORY_OPTION_IN_USE` (409) if variants exist. | N/A (Guarded). | N/A (Guarded). | **100% immune.** |
| **17** | **Product Archived by Platform** | Product soft-deleted. All variants and attached seller offers deactivated/soft-deleted. | All seller offers on product disabled. Notification sent. | PDP returns 404 or "Discontinued". Dropped from search. | `blocking` alert: `product_removed`. Moved to Unavailable group. | Step 1 saga revalidation aborts checkout before charge. |
| **18** | **Product Restored** | Blocked if category is archived (`CATEGORY_PARENT_ARCHIVED`) or assigned brand is archived (`BRAND_PARENT_ARCHIVED`). | Seller offers restored to `draft` (require seller re-activation). | PDP goes live once active seller offer exists. | If in saved list, alerts: *"Back in stock"*. | Normal checkout resumes. |
| **19** | **Variant Soft-Deleted / Archived** (offers exist) | **Cascade with warning**: shows `CascadeVariantOfferDeleteConfirmModal` ("{count} seller offers are currently attached"); soft-deletes attached offers with 5s countdown undo toast. Backend `VariantService.remove` automatically cascades soft-delete to attached offers and emits `offer.deleted` outbox records. | Inventory for this SKU zeroed/disabled. Seller notified. | Swatch struck through / disabled on PDP. | `action_required` alert: `variant_gone`. Must pick another variant. | Step 1 saga revalidation blocks unacknowledged line before charge. |
| **20** | **Multi-Seller Stockout (Failover)** | Aggregated stock reflects surviving offers. | Seller 1 offer paused. Seller 2 becomes Buy Box winner. | PDP Buy Box flips to Seller 2. | If buyer had Seller 1: Alert offers 1-click switch to Seller 2. | Seamless if buyer accepts switch. |
| **21** | **Seller Suspended** | Seller locked out of catalog editing. | Seller portal enters **Fulfillment Only** mode. Must ship pending orders. | Seller offers removed from Buy Box. If no other seller, PDP "Unavailable". | `blocking` alert: `seller_suspended`. Offers alternative seller if available. | **Saga blocks new orders.** Seller fulfills existing placed orders. |
| **22** | **Item Exchange on Discontinued Variant** | Returns dashboard notes variant is archived. | Seller cannot fulfill replacement SKU. | N/A. | N/A. | **Returns engine blocks exchange**, issues monetary refund instead. |
| **23** | **Concurrent Archival & Checkout Race** | Admin archives product while buyer clicks "Place Order". | Offer reservation released automatically. | PDP unavailable upon refresh. | Saga Step 1 revalidates DB state; halts before charge; localized error shown. | **Zero orphan orders.** Payment never captured. |

---

## 5. Technical Implementation & Verification Plan

### 1. Error Codes (`packages/contracts/src/error-codes.ts`)
- Add `CATEGORY_HAS_PRODUCTS: 'CATEGORY_HAS_PRODUCTS'`
- Add `BRAND_HAS_PRODUCTS: 'BRAND_HAS_PRODUCTS'`
- Add `BRAND_PARENT_ARCHIVED: 'BRAND_PARENT_ARCHIVED'`

### 2. Service-Level Guards (`apps/api/src/catalog/`)
- **`CategoryService.remove(id)`**:
  ```ts
  const products = await this.prisma.product.count({ where: { categoryId: id, deletedAt: null } });
  if (products > 0) {
    throw new AppError('CATEGORY_HAS_PRODUCTS', 409, {
      detail: `cannot archive category while ${products} product(s) reference it; re-categorize or archive the products first`,
    });
  }
  ```
- **`BrandService.remove(id)`**:
  ```ts
  const products = await this.prisma.product.count({ where: { brandId: id, deletedAt: null } });
  if (products > 0) {
    throw new AppError('BRAND_HAS_PRODUCTS', 409, {
      detail: `cannot archive brand while ${products} product(s) reference it; use the merge tool or reassign the products first`,
    });
  }
  ```
- **`BrandService.restore(id)`**:
  ```ts
  if (current.mergedIntoBrandId) {
    throw new AppError('BRAND_MERGE_INVALID', 422, {
      detail: 'cannot restore a brand that was merged into another brand',
    });
  }
  ```
- **`ProductService.restore(id)`**:
  ```ts
  const category = await this.prisma.category.findUnique({ where: { id: current.categoryId } });
  if (!category || category.deletedAt) {
    throw new AppError('CATEGORY_PARENT_ARCHIVED', 409, {
      detail: 'cannot restore product because its category is archived; restore the category first',
    });
  }
  if (current.brandId) {
    const brand = await this.prisma.brand.findUnique({ where: { id: current.brandId } });
    if (!brand || brand.deletedAt) {
      throw new AppError('BRAND_PARENT_ARCHIVED', 409, {
        detail: 'cannot restore product because its brand is archived; restore or change the brand first',
      });
    }
  }
  ```

### 3. Integration Tests
- Verify `CategoryService.remove()` throws `CATEGORY_HAS_PRODUCTS` when live products exist.
- Verify `BrandService.remove()` throws `BRAND_HAS_PRODUCTS` when live products exist.
- Verify `BrandService.restore()` throws `BRAND_MERGE_INVALID` when brand was merged.
- Verify `ProductService.restore()` throws `CATEGORY_PARENT_ARCHIVED` when category is archived.
- Verify `ProductService.restore()` throws `BRAND_PARENT_ARCHIVED` when brand is archived.

---

## 6. Master Architectural Blueprint (2026) Gap Analysis: Product Update Governance & Shadow Versioning

The Master Architectural Blueprint (Entity 8) introduces a sophisticated governance model for post-publication product updates that extends beyond Shopnetic's initial implementation.

### 1. Field-Level Sensitivity Classification
Instead of treating all updates with a monolithic review check, product updates are categorized into 3 risk tiers:

```mermaid
flowchart TD
    Update[Seller Submits Product Update] --> Evaluate{Classify Modified Fields}
    Evaluate -- "Inventory, Tags, Minor Text" --> Tier1[Tier 1: Low Risk / Auto-Approved]
    Evaluate -- "Secondary Images, Non-critical Specs" --> Tier2[Tier 2: Async Review / Published with Soft Flag]
    Evaluate -- "Price Spikes, Title, Brand, Category, Compliance" --> Tier3[Tier 3: High Risk / Hard Block via Shadow Draft]
    Tier1 --> LiveUpdate[Atomic Update to Live Product Record]
    Tier2 --> LiveWithFlag[Publish to Live + Queue in Back Office Async Audit]
    Tier3 --> ShadowDraft[Create Isolated Shadow Draft Copy\nLive Product Remains Visible & Unchanged]
```

- **Tier 1 (Auto-Approved / Low-Risk)**: Stock counts, warehouse allocations, minor description typo fixes, search keywords. Merges directly to live database.
- **Tier 2 (Async Review / Low-Friction)**: Adding secondary photos, optional attribute updates. Changes go live immediately while logging a task in the Service Admin background audit queue.
- **Tier 3 (Hard Block / Immediate Re-Approval)**: Significant price changes (>30%), title renames, brand/manufacturer changes, category re-mapping, hazardous material disclosures. Generates an isolated Shadow Draft.

### 2. Shadow Versioning Architecture (`product_shadow_draft`)
- When a Tier 3 update is submitted for an active product, the live product row (`catalog.product`) remains active, indexed, and purchasable by buyers.
- The update writes to `catalog.product_shadow_draft` with foreign key `product_id` and status `pending_review`.
- Back Office staff reviews the update via a **Side-by-Side Diff Modal** comparing live attributes against proposed changes.
- **Approval Transition**: Approving the shadow draft executes an atomic transaction that applies the diff to the live product, deletes/archives the shadow draft, and writes a `catalog.product_updated` audit event.
- **Rejection Transition**: Rejection preserves the live product untouched and records reviewer feedback (`lastReviewNote`) on the shadow draft for seller rectification.

### 3. Implementation Status (Done)
- **Database Schema**: `catalog.product_shadow_draft` table with polymorphic owner support (`product`, `offer`, `stock`), JSONB snapshots, OCC tracking via `updated_at`, partial unique index on `(owner_type, owner_id) WHERE status = 'pending_review'`, and foreign key `product_id` with `ON DELETE RESTRICT`.
- **Classification Engine**: `SensitivityClassificationService` categorizing field changes across Products, Offers, and Stock into Tier 1 (auto-approved / live update), Tier 2 (apply + async audit log), and Tier 3 (diverted to shadow draft, gating live row). Includes relative price spike detection ($\ge 30\%$).
- **Operational Invariant for Stock**: While `stock.service.ts` is fully wired to `SensitivityClassificationService` and `ShadowDraftService` as structural scaffolding, all Stock attributes (`onHand`, `safetyStock`, `backorder`, `restockEta`) are hard-coded as Tier 1 by architectural design (zero friction per Amazon operational model). Stock review queue diversion is currently an intentional no-op ready for future governance needs.
- **Draft Management & OCC**: `ShadowDraftService` providing atomic upsert with concurrent edit batching (latest edit wins), reopened draft snapshot isolation (pruning previously-rejected fields from draft snapshots on new resubmissions, preventing accidental resurrection), full approval with atomic entity application and Buy-Box recalculation (`BuyboxService.recalculate`), full rejection with mandatory reason, 3-state partial approval (`approve` | `undecided` / pending | `reject`), and auto-cancellation on product archiving (`cancelPendingDraftsForProduct`).
- **Seller Disciplinary Suspension / Buy-Box Cascade (Row 21)**: Suspending or offboarding a seller triggers query-time offer exclusion across `BuyboxService.recalculate` and public storefront listings (`OfferService.listByVariant`/`listByProduct`), where only offers from `approved` sellers qualify for the Buy Box or are visible to buyers. When `SellerService.updateStatus` executes any transition away from or into `approved`, it queries all distinct variant IDs associated with the seller's offers and recalculates the Buy Box within the transaction, immediately revoking the Buy Box from suspended sellers and restoring it upon reactivation.
- **Review Notification Mailer**: Synchronous transactional email notifications via `MailQueueService` delivering approval, rejection, and partial approval notices with reviewer notes to draft proposers.
- **REST API**: Protected endpoints under `/admin/v1/catalog/shadow-drafts` guarded by `Permission.PRODUCT_APPROVE`.
- **Admin UI**:
  - Review Queue at `/[locale]/x7f2k9t3m1qp/catalog/review-queue` with tabs (`pending`, `approved`, `rejected`, `all`), debounced search, owner type filter, and deep-linking support (`?target=<id>`).
  - Side-by-side diff modal (`ShadowDraftDiffModal`) displaying live values vs proposed values, flattened dotted paths for nested attributes, sensitivity badges, 3-state per-field decision buttons (`[✓ Approve | — Pending | ✗ Reject]`), header quick-action toggles (`All ✓`, `Reset`, `All ✗`), rejection reason validation, and OCC conflict recovery. Fully localized via `next-intl`.

---

## 7. UI Tests Specification: Product Review Queue & Shadow Drafts

### Group 1: Navigation & Initial Render
- **1.1 Nav link & badge counter**: Verify "Review queue" appears under the Catalog sidebar section with `ClipboardCheck` icon. When pending review drafts exist, verify the badge pill displays the count of pending drafts.
- **1.2 Page title & header**: Verify navigating to `/catalog/review-queue` displays dynamic page title ("Review Queue - <Tab>") and fixed pending count badge located under the page title (`Pending - <pendingCount>`, capped at "9+" past 9) always reflecting the pending review drafts count across all tabs.
- **1.3 Empty queue display**: When no drafts exist in the selected view, verify the empty state illustration and explanatory copy ("When sellers propose high-risk changes... they will appear here").

### Group 2: Status Tabs & Filter Controls
- **2.1 Pending tab**: Verify default tab is "Pending review" showing only drafts with `status: 'pending_review'`.
- **2.2 Approved tab**: Verify clicking "Approved" tab filters list to approved drafts and displays "View diff" instead of "Review changes".
- **2.3 Rejected tab**: Verify clicking "Rejected" tab displays rejected drafts with rejection notes and reasons.
- **2.4 Cancelled tab**: Verify clicking "Cancelled" tab displays cancelled drafts (e.g. from seller withdrawal or parent product soft-delete/archive).
- **2.5 All drafts tab**: Verify clicking "All drafts" displays combined drafts across all statuses.
- **2.6 Owner type filter**: Verify selecting "Product", "Offer", or "Stock" filters the list to matching owner entity types.

### Group 3: Search, Pagination & Deep-Linking
- **3.1 Tokenized ranked search**: Type product title, words, or slug in search input; verify debounced query triggers PostgreSQL `buildTokenSearch` ranking against `title_i18n->>'en' || ' ' || slug` without UI freezing or duplicate queries.
- **3.2 Scroll-load pagination**: Verify pagination uses `useScrollLoad` with infinite scroll sentinel (`ScrollLoadFooter`, `ScrollLoadSkeleton`, `ScrollLoadError`) instead of manual page buttons.
- **3.3 Deep-link target spotlight**: Navigate to `/catalog/review-queue?target=<draftId>`; verify the targeted draft is fetched and pinned to the top of the table with highlight tint.

### Group 4: Side-by-Side Diff Inspection & Responsive Views
- **4.1 Open diff modal**: Click "Review changes" on a pending draft; verify `ShadowDraftDiffModal` opens and loads the diff comparison.
- **4.2 Product summary bar & desktop table layout**: Desktop table features a clean 5-column layout (`Product`, `Owner Type`, `Proposed By & At`, `Status`, `Actions`), omitting the wide `changedFields` chips column to avoid ballooned row widths; diff modal header displays product title, slug, and proposed by attribution with timestamp.
- **4.3 Live vs Proposed alignment & Entity Name Resolution**: For each changed field, verify the current live catalog value (with strikethrough) is shown beside the highlighted proposed value. Foreign key UUIDs (e.g. `brandId`, `categoryId`) resolve to entity display names on both live and proposed sides, falling back to raw UUIDs if an entity cannot be found. (Note: `categoryId` resolution is dormant-by-design infrastructure, as category is locked post-creation by `updateProductRequestSchema` and cannot currently reach the queue).
- **4.4 Sensitivity badges**: Verify Tier 3 fields (title, brand, category, slug, currency, condition, price spike $\ge 30\%$) display high-risk red badges; Tier 2 fields display medium-risk amber badges; Tier 1 fields display low-risk muted badges.
- **4.5 Responsive mobile card view & stacked footer**: On viewport widths `< 1024px`, verify both the review queue list and the diff modal render responsive card views (`lg:hidden space-y-3`), and modal footer buttons stack cleanly (`flex-col sm:flex-row`).

### Group 5: Review Actions & Governance Lifecycle
- **5.1 Approve all**: Click "Approve All"; verify all changes are applied to the live catalog entity, the draft transitions to `approved`, any previous `rejectionReason` is cleared to `null` in DB, a success toast appears, and the list updates. In readonly diff views, verify rejection reasons are never rendered on approved drafts.
- **5.2 Rejection reason validation**: Click "Reject All" without providing a rejection reason; verify form validation halts submission with "A rejection reason is required".
- **5.3 Reject all**: Enter rejection reason and feedback note, then click "Reject All"; verify draft transitions to `rejected`, live catalog entity remains completely untouched, and outbox event `catalog.draft_rejected` is emitted.
- **5.4 Partial approval & calmer pending state**: Use per-row `[✓ Approve | — Pending | ✗ Reject]` toggles (where "Pending" uses a distinctive calm amber tone) or header quick action bar (`All ✓`, `Reset`, `All ✗`); verify dynamic `Apply Decisions (X approved · Y pending · Z rejected)` button appears. Click it; verify approved fields are applied to the live entity while unselected/undecided fields stay omitted from payload and remain pending in the draft per Decision 9.
- **5.5 Context-aware review diversion toasts**: When editing a product or offer whose updates divert high-risk fields to a shadow draft, verify the form submit handler displays a distinct `"Submitted for review"` toast copy rather than `"Updated successfully"`.

### Group 6: Concurrency & Lifecycle Resiliency
- **6.1 OCC Conflict detection**: If another admin reviews or seller updates the draft while the diff modal is open, submitting a review action returns `409 CONFLICT`; verify localized toast notification ("Draft was modified concurrently") and automatic reload of fresh diff.
- **6.2 Live entity drift detection (OCC)**: At draft creation/update time, live baseline values are captured inside `snapshot._baseline`. At approval time (`reviewDraft`), if any approved live field values differ from `_baseline`, verify the request is rejected with 409 `LIVE_ENTITY_DRIFTED`, displaying localized guidance copy without clobbering concurrent live changes.
- **6.3 Multi-field spec deep-merging & scaffolding invariant**: Successive seller edits targeting product specifications deep-merge sub-keys (`{ ...existing.spec, ...incoming.spec }`) into the pending draft snapshot instead of overwriting the entire dictionary (verified via unit test `shadow-draft.service.test.ts`; dormant-by-design infrastructure pending future Tier-3 spec governance or seller-facing spec editing).
- **6.4 Parent product archive auto-cancel**: Soft-delete/archive an active product with pending shadow drafts; verify all pending shadow drafts transition to `cancelled` with reason "Product was archived".

### Group 7: Loading, Error & Network Resiliency Tests
- **7.1 Slow network skeleton**: Inject latency via `DEV_RESPONSE_DELAY_MS=1500`; verify initial page load displays skeleton loaders and async action buttons show spinner and disable double submission.
- **7.2 Synthetic 500 server fault**: Inject synthetic 500 via `x-debug-fault: 500`; verify the table and diff modal display localized error message without crashing.
- **7.3 Offline disconnection**: Simulate offline mode in DevTools; verify error banner displays "You appear to be offline. Check your connection and try again." (errors.offline).

