# 34 — Discount & Promotion Engine: Multi-Channel Rules, Stackability & Gamification

Status: APPROVED SCOPE 2026-11-27 (owner decisions in section 0; batches C1–C6, none built yet). Where section 0 and an older section disagree, section 0 wins.  
Related: `07-data-model.md`, `12-cart-checkout-orders.md`, `13-payments-and-payouts.md`, `26-catalog-options-variants-brands.md`, `29-cart-and-listing-change-alerts.md`

---

## 0. Owner decisions (2026-11-27)

Numbered CP-D1 … CP-D15. Builder: agy builds each batch; Claude verifies it on review before the next batch starts.

| # | Decision |
|---|---|
| CP-D1 | All of this plan is in scope, built in batches (one batch at a time, verified on review): **C1** % and fixed codes (platform, seller, co-funded) with checkout totals, limits, budget and ledger; **C2** free-shipping codes; **C3** automatic spend tiers; **C4** BOGO; **C5** seller volume prices; **C6** loyalty points and daily check-in. Quiz and spin-the-wheel stay for later. |
| CP-D2 | Owners: admin creates platform coupons (Shopnetic pays; the seller's earning and commission do not change). Sellers create coupons for their own shop (the seller pays). Co-funded coupons share the cost by a % split. |
| CP-D3 | Co-funded: admin creates the coupon for one seller with a split; it works only after that seller clicks Accept in the seller app. The seller can stop their part later; then the coupon ends. |
| CP-D4 | Commission is on the price after the seller-paid part of the discount. Seller-paid $10 off a $100 item: commission on $90. The Shopnetic-paid part never lowers the seller's earning or the commission base. |
| CP-D5 | Seller coupons need no approval. Admin sees all coupons and can pause any; each pause is audited. |
| CP-D6 | Sale items: each coupon has "also on sale items", off by default. When off, sale items get no discount and do not count toward the minimum spend. |
| CP-D7 | Stacking: at most one platform code per order and one shop code per seller. A shop code only touches that seller's items. |
| CP-D8 | Cancel and refund: the discount is split over parcels by item value when the order is placed. A cancelled or refunded parcel refunds what the buyer really paid for it. The coupon use (per-buyer limit, total count, budget) comes back only when the whole order is cancelled before pickup. |
| CP-D9 | Floor: an item never goes below $0.00 and shipping never below $0.00. Each coupon may have a maximum discount. No platform-wide floor. |
| CP-D10 | The buyer types codes in checkout only ("Promo code" in the order summary). The code is checked with the address, shipping and stock hold, and held for the 15-minute checkout window; it is used for good when the order is placed. |
| CP-D11 | Each coupon is public or private. Public codes show as "Save 10% with code SHOP10" on the product and shop pages of the items they cover; private codes only work when typed. |
| CP-D12 | Codes are unique across the platform, any letter case (spring20 = SPRING20), 4–32 letters, digits and dashes. |
| CP-D13 | Loyalty (C6): 1 point per $1 paid, added when the parcel is delivered and taken back if it is refunded. 100 points = $1 off at checkout, paid by Shopnetic. Daily check-in gives a few points; a 7-day streak gives a bonus. |
| CP-D14 | Order of evaluation stays as section 2 (volume, sale price, automatic promos, codes, points). |
| CP-D15 | Each later batch (C2–C6) asks its own detail questions before it starts. |

## 1. Problem & Scope

A high-conversion multi-vendor marketplace requires a versatile discount and loyalty engine supporting:
1. **Multi-Channel Ownership**: Platform-wide promotional campaigns (funded by Shopnetic), seller-specific store coupons (funded by individual merchants), and shared co-funded promotions.
2. **Diverse Promotional Mechanics**:
   - Percentage & Flat Amount Off (order-level, category-level, SKU-level).
   - Buy X, Get Y Free / Discounted (BOGO).
   - Tiered Spend Thresholds (e.g. *"Spend $100 save $15, spend $200 save $40"*).
   - Conditional Free Shipping (e.g. *"Free Standard Shipping on orders over $50"*).
   - Volume-Tiered / B2B Wholesale Pricing (e.g. 1–5 units @ $20, 6–20 units @ $16).
3. **Strict Stackability & Conflict Resolution**: Clear evaluation hierarchies preventing coupon stacking exploits that drive gross margins below zero.
4. **Gamification & Engagement Mechanics**: Daily check-in streaks, interactive quizzes yielding custom bundles, and spin-the-wheel reward vouchers.

---

## 2. Core Architectural Invariants

1. **Deterministic Evaluation Order (Precedence Waterfall)**:
   Discounts are evaluated strictly in the following sequential order:
   ```
   1. Volume / Tiered Pricing (SKU-level base price adjustment)
   2. Flash Sale / Catalog Markdown (Listing-level promo price)
   3. Automatic Order / Cart Promotions (e.g. BOGO, Spend-Thresholds)
   4. Coupon Code Redemption (Manual alphanumeric voucher code)
   5. Loyalty Points / Store Credit (Payment-stage deduction)
   ```
2. **Stackability Guardrails**:
   - By default, coupon codes are **non-stackable** with other coupon codes (`allow_coupon_stacking = false`). Maximum 1 coupon code allowed per checkout session.
   - Catalog-level promotions (Flash Sales) and coupon codes can combine **only if** `promotion.allow_with_sale_items = true`.
   - **Floor Price Protection**: An order item's effective price after all discounts can never fall below the seller's minimum floor price (`variant.floor_price_minor`) or a hard platform threshold (e.g. minimum 20% of MSRP), unless explicitly overridden by an Admin co-funded campaign.
3. **Atomic Redemption Claim & TTL Lock**:
   - When a buyer enters checkout, the applied coupon is soft-locked with a 15-minute TTL (`promotion.claim`).
   - Upon successful payment authorization, the redemption is committed permanently (`promotion.redemption`). If the checkout session expires or aborts, the reservation releases automatically back to the pool.
4. **Budget & Limit Caps**:
   - Campaigns automatically terminate when `current_spend_minor >= total_budget_minor` or `redemption_count >= max_redemptions`.
   - Per-user redemption limits (`max_per_user`) are strictly enforced via PostgreSQL unique constraints against `(promotion_id, account_id)`.

---

## 3. Data Model (`promotion` Schema)

```sql
CREATE SCHEMA IF NOT EXISTS promotion;

-- Core promotion & campaign definition
CREATE TABLE promotion.campaign (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                        VARCHAR(64) UNIQUE,                 -- Null for automatic promotions
  name                        VARCHAR(128) NOT NULL,
  description                 TEXT,
  scope_type                  VARCHAR(32) NOT NULL,               -- 'platform' | 'seller'
  seller_id                   UUID,                               -- Scoped to seller if scope_type = 'seller'
  funding_split_platform_pct  INTEGER NOT NULL DEFAULT 0,         -- % funded by platform (0-100)
  funding_split_seller_pct    INTEGER NOT NULL DEFAULT 100,       -- % funded by seller (0-100)
  discount_type               VARCHAR(32) NOT NULL,               -- 'percentage' | 'fixed_amount' | 'bogo' | 'free_shipping' | 'tiered'
  discount_value_minor        BIGINT,                             -- Minor units for fixed, basis points for % (e.g. 1500 = 15.00%)
  min_spend_minor             BIGINT NOT NULL DEFAULT 0,
  max_discount_cap_minor      BIGINT,                             -- Ceiling for percentage discounts
  allow_with_sale_items       BOOLEAN NOT NULL DEFAULT false,
  is_automatic                BOOLEAN NOT NULL DEFAULT false,     -- Auto-applied without code
  max_total_redemptions       INTEGER,
  max_per_user                INTEGER NOT NULL DEFAULT 1,
  total_budget_minor          BIGINT,                             -- Total financial liability cap
  current_spend_minor         BIGINT NOT NULL DEFAULT 0,
  redemption_count            INTEGER NOT NULL DEFAULT 0,
  starts_at                   TIMESTAMPTZ NOT NULL,
  ends_at                     TIMESTAMPTZ NOT NULL,
  is_active                   BOOLEAN NOT NULL DEFAULT true,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Target eligibility rules (which categories, products, or user tiers qualify)
CREATE TABLE promotion.campaign_target (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id                 UUID NOT NULL REFERENCES promotion.campaign(id) ON DELETE CASCADE,
  target_type                 VARCHAR(32) NOT NULL,               -- 'category' | 'product' | 'brand' | 'user_segment'
  target_id                   UUID NOT NULL,                      -- Foreign ID of target entity
  is_inclusion                BOOLEAN NOT NULL DEFAULT true,      -- true = eligible; false = excluded
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tiered spend rules (e.g. spend $100 save $15, spend $200 save $40)
CREATE TABLE promotion.tiered_rule (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id                 UUID NOT NULL REFERENCES promotion.campaign(id) ON DELETE CASCADE,
  threshold_spend_minor       BIGINT NOT NULL,
  discount_amount_minor       BIGINT NOT NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Atomic redemption log per buyer account
CREATE TABLE promotion.redemption (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id                 UUID NOT NULL REFERENCES promotion.campaign(id) ON DELETE RESTRICT,
  account_id                  UUID NOT NULL,                      -- Buyer account
  order_id                    UUID NOT NULL,                      -- Placed order
  discount_applied_minor      BIGINT NOT NULL,
  redeemed_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_user_order_promo UNIQUE (campaign_id, order_id)
);

-- Gamification loyalty points & daily check-in streaks
CREATE TABLE promotion.loyalty_profile (
  account_id                  UUID PRIMARY KEY,
  points_balance              INTEGER NOT NULL DEFAULT 0,
  lifetime_points             INTEGER NOT NULL DEFAULT 0,
  current_streak_days         INTEGER NOT NULL DEFAULT 0,
  last_check_in_date          DATE,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 4. Promotion Evaluation Sequence

```mermaid
flowchart TD
    Start([Cart Checkout / Subtotal]) --> Volume[Step 1: Apply Volume Tier Pricing]
    Volume --> Flash[Step 2: Apply Listing Flash Sales]
    Flash --> AutoPromo[Step 3: Evaluate Automatic Cart Promos\nBOGO / Spend Tiers]
    AutoPromo --> CouponCheck{Coupon Code\nEntered?}
    CouponCheck -- No --> CheckFloor[Step 5: Floor Price & Margin Guard]
    CouponCheck -- Yes --> ValidateCode[Validate Validity, Budget & Per-User Limit]
    ValidateCode -- Valid --> ApplyCoupon[Step 4: Apply Coupon Discount]
    ValidateCode -- Invalid / Stacking Conflict --> ErrorPrompt[Display Clear Inline Error]
    ErrorPrompt --> CheckFloor
    ApplyCoupon --> CheckFloor
    CheckFloor --> FinalSubtotal([Final Discounted Total Passed to Tax & Shipping])
```

---

## 5. UI Tests Specification (Discounts & Promotions)

### Comprehensive Promotion & Loyalty Test Suite (Sorted & Grouped)

```
Group 1: Back Office Platform Campaign Management
Group 2: Seller Portal Store Coupon Management
Group 3: Buyer Cart & Checkout Coupon Application
Group 4: Gamification, Streaks & Mini-Game Rewards
Group 5: Resiliency, Stacking Violations & Concurrency Tests
```

#### Group 1: Back Office Platform Campaign Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | Create Platform-Wide Tiered Campaign | `CampaignFormModal` (`/marketing/campaigns`) | Click "+ New Campaign"; set Spend $100 save $15, Spend $200 save $40; set budget $10,000; save. | Validates date ranges and positive thresholds; persists campaign; displays active badge in directory. | `tmp/promotions/01-platform-tiered-campaign.png` |
| **1.2** | Exclude Specific Category from Promo | `CampaignTargetTab` | Edit campaign; add exclusion rule for "Electronics" category. | Excluded category badge appears; cart items from Electronics do not count toward spend thresholds. | `tmp/promotions/02-campaign-category-exclusion.png` |

#### Group 2: Seller Portal Store Coupon Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Seller Creates Percentage Store Coupon | `SellerCouponModal` (`/promotions`) | Seller inputs code `SPRING20`, 20% off, min spend $50, max per user 1, funded 100% by seller. | Validates code uniqueness; persists coupon restricted strictly to the seller's storefront products. | `tmp/promotions/03-seller-coupon-created.png` |

#### Group 3: Buyer Cart & Checkout Coupon Application

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | Apply Valid Coupon Code | Storefront Cart / Checkout | Enter coupon `SPRING20` in promo code input; click "Apply". | Discount is verified and applied; order summary updates with green badge showing "-$20.00"; subtotal recalculates. | `tmp/promotions/04-checkout-coupon-applied.png` |
| **3.2** | Expired or Budget-Exhausted Coupon | Storefront Cart / Checkout | Enter expired code `WINTER10`. | Input shakes; localized error alert displays: *"This coupon has expired or reached its maximum redemption limit."* | `tmp/promotions/05-coupon-expired-error.png` |

#### Group 4: Gamification, Streaks & Mini-Game Rewards

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | Daily Check-in Streak Reward | Buyer Account Hub | Click "Daily Check-In" button. | Increments `current_streak_days` by 1; awards +50 points; animates check-in calendar; generates voucher on 7-day milestone. | `tmp/promotions/06-daily-checkin-streak.png` |

#### Group 5: Resiliency, Stacking Violations & Concurrency Tests

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **5.1** | Non-Stackable Coupon Rejection | Storefront Cart | Apply second coupon `EXTRA10` while `SPRING20` is already applied. | System blocks second entry with message: *"Only one coupon code may be applied per order."* | `tmp/promotions/07-stacking-rejected.png` |
| **5.2** | Concurrent Last-Redemption Race Condition | Two parallel checkouts | Two buyers attempt final redemption on a coupon with 1 remaining slot. | First checkout commits; second checkout cleanly catches slot exhaustion, rollbacks discount, and prompts user to proceed at regular price. | `tmp/promotions/08-redemption-race-resilience.png` |
| **5.3** | C1 Coupon Apply / Error / Race / Full-Cancel Reversal | Checkout Promo Input + Order Cancel | Apply valid code (`WELCOME10` / `APEX5`); test `COUPON_MIN_SPEND`, `COUPON_SLOT_TAKEN`, concurrent race (`409 COUPON_INVALID` with fresh total); cancel all parcels before pickup. | Discounts apply in shop-then-platform order; tax and commission follow T8/T9; full pre-pickup cancel restores coupon count and budget, partial cancel does not. | `tmp/promotions/09-c1-coupon-lifecycle.png` |
| **5.4** | C1b Admin `/coupons` CRUD, Co-Funded & Pause/Resume | `CouponsView`, `CouponFormModal` | Create percent, fixed, and co-funded (via `SellerCombobox`) coupons; switch percent/fixed keeping values; edit used coupon; pause/resume with note. | Used/accepted coupons lock core fields with hint; `422` field errors map to inputs; pause/resume updates row in place; co-funded shows "Waiting for seller" / "Stopped by seller". | `tmp/coupons/c1b/01-admin-coupons-list.png`, `02-admin-coupons-created.png` |
| **5.5** | C1b Seller `/coupons` & Co-Funded Offers | `SellerCouponsView`, `SellerCouponFormModal` | Create own shop coupon; check admin-paused badge; accept and stop co-funded offer in "Offers from Shopnetic". | Admin-paused coupons show "Paused by Shopnetic" with no Resume button; Accept activates offer; Stop shows confirm warning and ends coupon. | `tmp/coupons/c1b/03-seller-coupons-cofunded-pending.png`, `04-seller-coupons-accepted.png` |
| **5.6** | C1b Storefront Checkout, Public Badges, Orders & Resiliency | `CheckoutOrderSummary`, `PublicCouponBadges`, Order Pages, Ledger | View public badge on PDP/Shop (`on orders over $20.00`, non-sale hidden on sale price, fractional `%`); test offline/500/error codes (typed code kept); test `44x44` chip remove at `390px`; pause code between Apply & Place (`409 COUPON_INVALID { couponCode, reason, session }`); place order -> buyer/seller/admin orders. | Private codes never appear in public list; double-click Apply fires 1 request; offline/500 & all `couponErrorCodeSchema` codes show localized errors; `COUPON_INVALID` drops chip & shows old/new total banner; seller order lines sum to `You earn` with platform note without minus. | `tmp/coupons/c1b-fix/01-admin-edit-seller-coupon.png` .. `05-seller-order-earnings.png` |

---

## 7. C1 design (Backend C1a)

### T1–T16 Technical Decisions
- **T1 Owner types:** `platform` (Shopnetic pays 100%), `seller` (that seller pays 100%, only that seller's items), `co_funded` (one seller's items; `platform_share_pct` 1–99, rest by seller; usable only when `seller_accepted_at` is set and `seller_stopped_at` is null).
- **T2 Kind & limits:** `percent` (`percent_bps` 1–10000, optional `max_discount_minor`) or `fixed` (`amount_minor` > 0); `min_spend_minor` (counts only eligible items), `starts_at`, `ends_at` (`ends_at > starts_at`), `max_redemptions`, `max_per_buyer` (default 1), `budget_minor`, `applies_to_sale_items` (default false), `is_public`, `status` (`active` | `paused` | `ended`).
- **T3 Code:** `code_normalized` upper-case with UNIQUE index; display `code` kept as typed; `^[A-Z0-9-]{4,32}$` after upper-casing.
- **T4 Eligible items:** Checkout lines of covered sellers minus sale items (`effectivePriceMinor < list_unit_price_minor`, stored via `list_unit_price_minor` and `on_sale` on `checkout_line` and `order_line`) when `applies_to_sale_items = false`.
- **T5 Amount:** `percent = floor(eligible * bps / 10000)` capped by `max_discount_minor`; `fixed = min(amount, eligible)`. Never exceeds eligible items. Shipping untouched in C1.
- **T6 Line & funding split:** Proportional to line value via largest-remainder method in minor units (ties by line id asc). Each `order_line` stores `platform_discount_minor` and `seller_discount_minor`. Funding split per coupon: `platform_part = floor(discount * platform_share_pct / 100)`, `seller_part = discount - platform_part`.
- **T7 Stacking:** At most one `platform` code per checkout and one `seller`/`co_funded` code per seller. Shop codes evaluate first on each seller's lines, then the platform code on remaining eligible line values. Second code in the same slot returns `409 COUPON_SLOT_TAKEN`.
- **T8 Tax:** Tax quote uses `(items - platform_discount - seller_discount) + shipping` per parcel. Note: Stripe Tax (later) must receive discounted line amounts.
- **T9 Commission:** `commissionMinor(items - seller_discount, bps)`. Platform part never lowers commission.
- **T10 Holding:** Applying a code inserts `promotion.coupon_claim` (`expires_at` = session hold expiry, or session expiry before hold). Active claims count toward `max_redemptions`, `max_per_buyer`, and `budget_minor`. Claims are deleted on code removal, session replace/abandon, hold release, and sweeper expiry.
- **T11 Placing:** Inside `placeOrder` tx, lock each coupon row (`SELECT ... FOR UPDATE`), re-check status/dates/acceptance/limits/budget, insert `promotion.coupon_redemption` (`UNIQUE(coupon_id, order_id)`), increment `redemption_count` and `spent_minor`. On failure, roll back, drop invalid claim, recompute session, return `409 COUPON_INVALID { couponCode, reason, session }`. Idempotent replay does not redeem twice.
- **T12 Order money:** `sub_order.platform_discount_minor`, `sub_order.seller_discount_minor`, `order.discount_total_minor`, `checkout_session.discount_total_minor`. Rule: `total = items - platform_discount - seller_discount + shipping + tax`. `itemsSubtotalMinor` stays the list total at checkout price.
- **T13 Ledger:** New platform account `promotion_expense` (`LedgerAccountType.expense`). Sale / COD sale: Dr paid-into (`total`), Dr `promotion_expense` (`platform_discount`), Cr `escrow` (`items - seller_discount`), Cr `shipping_revenue`, Cr `tax_payable`. Commission on T9 base; release moves `escrow - commission`. Refund (`full` / `buyer_refused`): debits `escrow` (`items - seller_discount`), `shipping_revenue`, `tax_payable`; credits `gateway_clearing` (buyer paid) and `promotion_expense` (`platform_discount`).
- **T14 Cancel reversal:** Cancelled/refunded parcel refunds what the buyer paid for it. Only when every parcel of the order is cancelled before pickup (`picked_up_at IS NULL`) are redemptions marked `reversed_at` and coupon `redemption_count` / `spent_minor` decremented in the same transaction.
- **T15 Pause, resume & stop:** Admin pause sets `status = 'paused'` and `paused_by = 'admin'` (audited); seller pause sets `paused_by = 'seller'`. Sellers cannot resume an admin-paused coupon (`403 COUPON_PAUSED_BY_ADMIN`); admin can resume any pause. Resuming an expired/stopped coupon answers `422 COUPON_ENDED`. A seller stopping `co_funded` sets `seller_stopped_at` (audited). Neither touches placed orders.
- **T16 Editing:** Before first claim or redemption (and before `seller_accepted_at` for `co_funded`), all fields may change. After first activity/accept, only `name`, a later `ends_at`, higher `max_redemptions`/`max_per_buyer`/`budget_minor`, and `is_public` may change (`422` with `field` otherwise). Updates require `expectedUpdatedAt` (`409 CONFLICT` on stale write); every raw SQL write to `promotion.coupon.updated_at` must pass a JS `Date` parameter (never `now()`) so microsecond precision never breaks millisecond `updatedAt` matching.

### C1 Endpoints & Error Codes
- Buyer: `POST /checkout/v1/sessions/:id/coupons`, `DELETE /checkout/v1/sessions/:id/coupons/:code` (10/min rate limit per actor on POST).
- Admin (`coupon:manage`): `GET /admin/v1/coupons`, `POST /admin/v1/coupons`, `GET /admin/v1/coupons/:id`, `PUT /admin/v1/coupons/:id`, `POST /admin/v1/coupons/:id/pause`.
- Seller (`coupon.seller:manage`): `GET /seller/v1/coupons`, `POST /seller/v1/coupons`, `PUT /seller/v1/coupons/:id`, `POST /seller/v1/coupons/:id/pause`, `GET /seller/v1/coupons/co-funded`, `POST /seller/v1/coupons/co-funded/:id/accept`, `POST /seller/v1/coupons/co-funded/:id/stop`.
- Error codes: `COUPON_NOT_FOUND`, `COUPON_NOT_STARTED`, `COUPON_EXPIRED`, `COUPON_PAUSED`, `COUPON_PAUSED_BY_ADMIN`, `COUPON_ENDED`, `COUPON_NOT_ACCEPTED`, `COUPON_MIN_SPEND`, `COUPON_LIMIT_REACHED`, `COUPON_BUYER_LIMIT_REACHED`, `COUPON_BUDGET_SPENT`, `COUPON_NO_ELIGIBLE_ITEMS`, `COUPON_SLOT_TAKEN`, `COUPON_INVALID`, `COUPON_CODE_CONFLICT`.

---

## 6. Master Architectural Blueprint & Future Commerce Differentiators Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/GEMINI_FUTURE_COMMERCE_DIFFERENTIATORS_2026_10_28.md` and `plan/38-future-commerce-differentiators.md` represent gaps in the current implementation of Promotions and Pricing Mechanics:

1. **[FLAGGED - Missing Implementation] Automated Price Drop Protection Engine (Plan 38, Section 3.6)**:
   - *Current State*: Promotions apply at the time of catalog browsing or checkout session creation.
   - *Specification*: Post-purchase price monitoring engine tracking delivered eligible orders for 7 to 14 days. If the purchased item drops in price on the platform, an automated claim (`pricing.price_protection_claim`) issues a difference refund to the buyer's store credit wallet and sends instant notification.

2. **[FLAGGED - Missing Implementation] Community Group Buy Tiered Bulk Discounts (Plan 38, Section 3.3)**:
   - *Current State*: Volume tiers are fixed to single-buyer order line quantities.
   - *Specification*: Multi-buyer pooled order campaigns scoped to geographic geofences (neighborhood pickup points). When pooled order quantities cross dynamic thresholds (e.g., 5 orders = 10% off, 20 orders = 25% off + free group shipping), wholesale tiered discounts unlock for all participating neighbors.


---

## Changelog

- 2026-11-27 — Owner decisions CP-D1 to CP-D15 added (section 0); status DRAFT -> approved scope; batches C1–C6.
- 2026-11-27 — Batch C1a backend built: `promotion` schema, `coupon:manage` permission, `coupon-eval` + `CouponService` + endpoints, checkout/order/cancel integration, `promotion_expense` ledger account & journals, section 7 design & UI test row 5.3 added.
- 2026-11-27 — C1a-fix2: `paused_by` column (`403 COUPON_PAUSED_BY_ADMIN`), JS `Date` in raw SQL `updated_at` updates, `status=paused` & resume `COUPON_ENDED` guards, strengthened full-cancel assertions.
- 2026-11-27 — Batch C1b UI & public codes built: `GET /coupons/v1/public` (`Cache-Control: public, max-age=60`), Storefront checkout promo input/chips/errors/BFF routes + PDP/Shop public badges + buyer order discounts, Admin `/coupons` + order/ledger views, Seller `/coupons` + co-funded offers + order "You earn", order confirmation & seller emails with discounts, escrow sweeper discount pass-through.
- 2026-11-27 — Batch C1b-fix: `AllExceptionsFilter` extra-key guard + `409 COUPON_INVALID` `couponCode`, `COUPON_BUYER_LIMIT_REACHED` + exhaustive `CouponErrorCode` map, Admin edit ownerType/sellerName + readable warning banner (`text-foreground` on `bg-warning-muted`) + dialog padding, Seller order arithmetic + platform note without minus + `"No active coupons"` empty copy, `44x44` chip remove button, keep typed code on error, PDP badge sale-price filter + `on orders over $X` + exact fractional `%`, seller new-order email discount + earnings, `createSession` saved-address shipping/tax reuse.
