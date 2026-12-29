# 34 — Discount & Promotion Engine: Multi-Channel Rules, Stackability & Gamification

Status: APPROVED SCOPE 2026-11-27 (owner decisions in section 0; C1–C6 built and verified on review). Where section 0 and an older section disagree, section 0 wins.  
Related: `07-data-model.md`, `12-cart-checkout-orders.md`, `13-payments-and-payouts.md`, `26-catalog-options-variants-brands.md`, `29-cart-and-listing-change-alerts.md`

---

## 0. Owner decisions (2026-11-27)

Numbered CP-D1 … CP-D55. Builder: agy builds each batch; Claude verifies it on review before the next batch starts.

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
| CP-D16 | C2 free-shipping codes: admin makes platform codes (Shopnetic pays the shipping); sellers make codes for their own parcel (the shipping price is taken from that seller's earning). No co-funded free-shipping codes. |
| CP-D17 | A free-shipping code has its own slot: one platform free-shipping code per order and one per seller, on top of the C1 slots (so WELCOME10 + a platform free-shipping code + a shop code can all apply). |
| CP-D18 | A platform free-shipping code frees the shipping of every parcel (optional cap per parcel); a seller code frees only that seller's parcel. Minimum spend counts the covered items after item discounts. |
| CP-D19 | The platform "free shipping over $X" rule looks at the parcel's items after coupon discounts (what the buyer pays), not the list total. |
| CP-D20 | C3 spend tiers apply automatically (no code). Admin makes platform tiers on the whole order (Shopnetic pays); sellers make tiers on their own items (the seller pays). No co-funded tiers in C3. |
| CP-D21 | A spend tier stacks with all codes (item, shop and free-shipping codes): the tier comes first on the items, then codes on what is left (CP-D14). Item never below $0 (CP-D9); each code keeps its own max discount. |
| CP-D22 | The threshold counts the covered items at their current price (after sale prices, before codes). Sale items count only when the tier has "also on sale items" on (CP-D6). Shipping and tax never count. |
| CP-D23 | A tier is a list of steps "spend $X, save $Y" (fixed $ off only). The highest step reached applies, not the sum. |
| CP-D24 | At most one platform tier per order and one shop tier per seller. If two tiers of the same owner match, the buyer gets the bigger saving. |
| CP-D25 | Limits: start/end dates and an optional total budget (the tier ends when the budget is used). No per-buyer limit and no use count. |
| CP-D26 | Buyers see tiers in cart and checkout ("Spend $23.00 more to save $15" with a small progress bar; a summary row once reached) and as a badge "Spend $100, save $15" on the product and shop pages of covered items. |
| CP-D27 | C4 "buy X, get Y" deals apply automatically (no code). Admin makes platform deals (Shopnetic pays); sellers make deals on their own products (the seller pays). No co-funded deals. |
| CP-D28 | The "get" reward is free, % off or fixed $ off per get item. The cheapest qualifying get items get the reward. |
| CP-D29 | A deal has a separate buy list and get list of products (e.g. buy a phone, get a case free). Both lists belong to one seller; an admin deal names that seller first. |
| CP-D30 | A deal repeats as often as the cart allows (buy 2 get 1: 6 items give 2 rewards), with an optional maximum per order. |
| CP-D31 | Nothing is added to the cart automatically. The cart and checkout nudge "Add 1 more from … to get 1 free" with a link. |
| CP-D32 | Order: deals first, then spend tiers (their threshold now counts items after deals), then codes. All stack; an item never goes below $0 (CP-D9). This updates CP-D22. |
| CP-D33 | Each item unit counts for at most one deal, chosen to give the buyer the biggest saving. A parcel cancel or refund returns what the buyer paid (CP-D8); the deal is not charged back. |
| CP-D34 | Limits and display as tiers: dates, optional budget, "also on sale items" (CP-D6); public badge "Buy 2, get 1 free" on covered products and the shop page. |
| CP-D35 | C5 volume prices count every unit of one product from one seller together, across variants (2 Black M + 3 Gray L = 5). |
| CP-D36 | A break is a % off (for example 3+ = 5 % off, 5+ = 10 % off), so one rule fits variants with different prices. |
| CP-D37 | With a sale price the buyer pays the lower of the sale price and the volume price, never both. |
| CP-D38 | The volume price is the item's price: codes, deals and spend tiers work on it, commission is charged on it, and no budget or ledger entry is needed (the seller pays by selling cheaper). It does not make the item a "sale item". |
| CP-D39 | Only sellers create volume prices, for their own products. Admin sees all and can pause any (audited); a seller cannot resume an admin pause. |
| CP-D40 | Up to 4 breaks per product; quantities 2–999, each break a higher quantity and a bigger %; 1–50 % off. |
| CP-D41 | Always on by default; optional start and end dates (either or both). Pause and resume at any time. |
| CP-D42 | Buyers see a price table on the PDP (buy-box seller), a cart nudge "Add 2 more to save 10 %", a cart line note with the struck price, and a "Volume discount" badge on search and shop cards. |
| CP-D43 | C6 points are earned on what the buyer paid for the items after codes, deals, tiers and points; no points for shipping or tax. Whole dollars, rounded down ($45.80 earns 45). |
| CP-D44 | Points pay at most 50 % of the items' cost, in steps of 100 points ($1), and only from a balance of 500 points ($5). Points stack with codes, deals and tiers. |
| CP-D45 | Each batch of earned points expires 12 months after it was earned; the oldest points are spent first; the buyer sees "X points expire on <date>". |
| CP-D46 | Daily check-in gives 5 points; the 7th day in a row gives 50 bonus points, then the streak starts again; a missed day resets it. |
| CP-D47 | C6 is built in two batches, each verified on review: **C6a** points (earn, spend, reversal, ledger, buyer points page, admin view and adjust) and **C6b** daily check-in and expiry. |
| CP-D48 | C6a: a refund of a delivered parcel takes back only the points of that parcel that are still unspent; the balance never goes below 0. |
| CP-D49 | C6a: points used on a parcel come back to the buyer when the parcel is cancelled, returned or refunded (its share, to the batches they came from). |
| CP-D50 | C6a: a new permission `points:adjust` (Admin, Super Admin) for manual point changes; viewing a buyer's points uses `buyer:manage`. |
| CP-D51 | C6a is built by Claude, then verified on review. |
| CP-D52 | C6b: the check-in "day" is the buyer's own date in the time zone saved in their notification settings (UTC when none). |
| CP-D53 | C6b: an email 14 days before points expire, only if the buyer has not turned it off (notification preferences, plan/15); plus the on-site lines. |
| CP-D54 | C6b: expired points go back to promotion expense (Dr `points_liability`, Cr `promotion_expense`); no separate breakage account. |
| CP-D55 | C6b is built by Claude, then verified on review. |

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

**Changed terms and staff edits (2026-12-29, RV-29, 30, 61).** A seller accepts a co-funded code with the version they saw
(`expectedUpdatedAt`; 409 CONFLICT when the terms changed, and the page shows the new terms). Orders no longer change the
version of a code, tier or deal. Audit rows are written in the same transaction as the change.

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
| **5.7** | C2 Free-Shipping Codes: Stack, Threshold, Parcels, Orders & Ledger | `CheckoutOrderSummary`, `StepDelivery`, coupon forms, order pages, Ledger | Buyer applies `WELCOME10` + `SHIPFREE` + `APEXSHIP` (min spend $25 met); parcel header shows struck price and *"Shipping: FREE with APEXSHIP"*; summary shows *"Shipping discount −$x"*. Second free-shipping code of the same slot → *COUPON_SLOT_TAKEN*. Cart under min spend → *COUPON_MIN_SPEND* with the missing amount. Admin/seller create a *Free shipping* coupon with a cap per parcel; co-funded is disabled for that kind. After placing: buyer, seller and admin order pages show the shipping discount; seller *You earn* subtracts a seller-paid shipping discount, a Shopnetic-paid one is a note. After pickup the admin ledger shows *promotion_expense* for the platform part. | Chips, rows and totals match the API; *"free over $X"* uses items after discounts (CP-D19); no raw API text on errors. |
| **5.8** | C3 Automatic Spend Tiers: Nudges, Stacking, Orders & Ledger | `SpendTierBannerList`, `CheckoutOrderSummary`, `PublicCouponBadges`, Admin/Seller `/spend-tiers`, Order Pages | Admin & Seller resume seeded paused tiers (`Spend more, save more`, `Apex bundle`); verify falling-threshold per-row errors in Admin modal; guest cart shows *"Spend $X more to save $Y"* with `[role="progressbar"]`; PDP & Shop show public spend-tier badges; buyer stacks seller tier + platform tier + `WELCOME10` + `SHIPFREE` at `/checkout` (and 390px mobile); place order -> buyer/seller/admin order pages and emails show spend-tier savings. | No code entry required; highest step reached applies (never summed); seller tier lowers seller earning and commission while platform tier does not; full pre-pickup cancel reverses `spend_tier_use` and reopens `ended`-by-budget tiers; budget race returns `409 PROMOTION_CHANGED` banner. | `tmp/coupons/c3/admin-spend-tiers-paused.png` .. `tmp/coupons/c3/mailpit-order-email.png` |
| **5.9** | C4 Buy X Get Y: Nudges, FREE Line, Stacking, Orders & Reversal | `DealBannerList`, `DealLineNote`, `CheckoutOrderSummary`, `PublicCouponBadges`, Admin/Seller `/bogo-deals`, order pages | Admin creates a platform deal (seller picker, buy/get product pickers stay inside the modal, `% off` round trip, row errors clear as each field is fixed; seller A → B empties the lists and back to A restores them unless a list was edited in between) and pauses it; seller resumes `Apex 3 for 2`; guest cart with 1 tee shows *"Add 2 more from … to get 1 free"*; 3 tees show the deal banner and *"Deal −$30.99"* on the line; 5 tees show the next-set nudge; checkout stacks deal + seller tier + platform tier + a code; pause the deal between review and place → old/new total banner; place → confirmation, buyer, seller and admin order pages; full cancel. | Deal row sits above tier rows; tier threshold counts items after deals; `Discounts` stays code only; every summary adds up to the grand total; seller *You earn* subtracts a seller deal, a platform deal is in the Shopnetic note; full cancel reverses `bogo_deal_use` and restores `spent_minor`; PDP and shop badges *"Buy 2, get 1 free"* for the buy-box seller; 390px has no sideways scroll. | `tmp/coupons/c4/ui-10-form-errors.jpg` .. `tmp/coupons/c4/ui-33-buyer-order-page.jpg` |
| **5.10** | C5 Seller Volume Prices: Price, Nudge, Badges, Orders | `VolumePriceNote`, `VolumeNudge`, `VolumePriceTable`, product card, Seller `/volume-prices`, Admin `/volume-prices` | Seller adds 3+ 5 % / 5+ 10 % on the tee (row errors for no product, falling breaks, % over 50); dates (scheduled), pause/resume, delete + undo; admin filters by seller and pauses (seller cannot resume); buyer cart 2 → 3 → 5 tees across variants; checkout with `Apex 3 for 2`; pause before Place; order pages. | Variants count together; struck list price and `Volume price −X%`; nudge until the top break; no price-change alert from a qty change; lower of sale and volume; deal and commission on the volume price; old/new total banner; PDP table and search/shop badge only for the shown seller; audit rows by product title. | `tmp/coupons/c5/review/c01..c23` |
| **5.11** | C6a Loyalty Points: Earn, Use at Checkout, Give Back, Admin Adjust | `CheckoutPoints`, order summary "Points" row, `/account/points`, order page "You earned X points", Admin `/points` | Buyer@ (1,500 seeded) opens checkout: balance and the pre-filled most usable points; types 150 (step error) and over the limit; uses 1,000; removes; places with points; order page and email show "Points −$10.00"; delivery adds points ("You earned X points"); cancel a parcel → points come back on `/account/points`; admin finds buyer@, adds +500 with a reason, tries −(balance+1); total points owed. A buyer under 500 sees "You can use points from 500 points". | 100 points = $1; cap 50 % of items after codes, deals, tiers; steps of 100 from 500; shipping price unchanged; commission and "You earn" unchanged; history lists earned/used/given back/adjusted with order links; audit row `points.adjusted`; no 500 page on errors. | `tmp/coupons/c6a/` |
| **5.12** | C6b Daily Check-in and Points Expiry | `CheckinCard`, `/account/points` expiring line, checkout points box expiring line, notification preferences | Buyer checks in (5 points, streak day shown), tries again the same day (button "Checked in", API 409); seven days in a row gives 55 on day 7 (seeded or test DB); points expiring within 30 days show their date on the page and at checkout; the nightly job expires a due batch and emails once; turning off "Points about to expire" stops the email. | One check-in per buyer per day in their time zone; streak resets after a missed day or day 7; expired points leave the balance and post `points_expire`; email names the points, value and date; no 500 page on errors; offline shows the reconnect message. | `tmp/coupons/c6b/` |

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

## 8. C2 design (free-shipping codes)

Owner decisions CP-D16–CP-D19 (section 0). Extends section 7; anything not named here works as in C1.

- **S1 Kind:** enum value `free_shipping` on `promotion."CouponKind"` (own migration `20261203100000`). Owner types `platform` or `seller` only (`co_funded` → 422 field `ownerType`; DB CHECK `coupon_free_shipping_owner_check`). `percent_bps` and `amount_minor` are null (CHECK `coupon_free_shipping_values_check`); `max_discount_minor` is the optional cap per parcel. Min spend, dates, limits, budget, public flag and "also on sale items" work as C1.
- **S2 Slots (CP-D17):** one platform free-shipping code per order and one free-shipping code per seller, separate from the C1 item slots. Same slot twice → 409 `COUPON_SLOT_TAKEN`.
- **S3 Order of evaluation, per parcel:** (1) C1 item codes, shop then platform → (2) items after item discounts → (3) the platform "free over $X" rule on that amount (CP-D19) → (4) the shipping price → (5) free-shipping codes: the seller code on its own parcel first, then the platform code on the shipping that is left. `evaluateSessionCoupons(lines, coupons, shippingForItems)` takes the shipping rule as a function of the discounted items per seller, so the threshold always sees step (2).
- **S4 Amount:** shipping discount per parcel = min(shipping left, cap per parcel if set). Seller code: only that seller's parcel. Platform code: every parcel (CP-D18). Never below $0 (CP-D9). A code whose parcels already ship free gives $0.00 (the chip shows "FREE").
- **S5 Minimum spend (CP-D18):** the covered items after item discounts (seller code: that seller's items; platform code: all items); sale items are left out when "also on sale items" is off. Not met → `COUPON_MIN_SPEND` with `missingMinor`.
- **S6 Funding:** platform code → Shopnetic pays (`platform_shipping_discount_minor`); seller code → the seller pays (`seller_shipping_discount_minor`), taken from the seller's earning. Commission is not changed by shipping discounts (CP-D4 is about the item price).
- **S7 Money:** new columns `sub_order.platform_shipping_discount_minor`, `seller_shipping_discount_minor`, `order.shipping_discount_total_minor`, `checkout_session.shipping_discount_total_minor` (default 0, CHECK `0 ≤ sum ≤ shipping_minor`). `shipping_minor` stays the full shipping price. Rule: `total = items − item discounts + shipping − shipping discounts + tax`; tax uses the shipping after the shipping discount. Claims, redemptions, `spent_minor` and budget use the shipping discount for this kind (same tables and T10/T11/T14 rules).
- **S8 Ledger (plan/42 section 4):** sale / COD sale: Dr paid-into (total), Dr `promotion_expense` (platform item + platform shipping discount), Cr `escrow` (items − seller item discount − seller shipping discount), Cr `shipping_revenue` (full shipping), Cr `tax_payable`. Release: escrow − commission. Refund `full`: Dr escrow (same amount as the sale credit), Dr `shipping_revenue` (full), Dr `tax_payable`; Cr gateway/cash (what the buyer paid), Cr `promotion_expense` (platform item + platform shipping). Refund `buyer_refused` (platform keeps shipping): the buyer gets the discounted items + items tax; the platform shipping discount stays as expense (the parcel was carried); a seller-paid shipping discount stays with the seller: Dr `seller_available` (seller shipping discount). That balance may go below 0 until payouts exist.
- **S9 Cancel (CP-D8):** as T14 — a full cancel before pickup gives the use back (count and spent).
- **S10 Contracts:** `couponKindSchema` has `free_shipping`; `AppliedCouponView.kind`; checkout groups and order parcels have `shippingDiscountMinor`; sessions and orders have `shippingDiscountTotalMinor`; seller/admin parcel views have platform/seller shipping discount.
- **S11 Public badge:** "Free shipping with code SHIPFREE" (+ "on orders over $X" when min spend > 0).
- **S12 Seed (idempotent):** `SHIPFREE` platform free shipping, public, min spend $25; `APEXSHIP` seller@'s shop free shipping, private.
- **Seller new-order email:** the parcel discount (items + shipping) and "You earn" are sent inside the `{{itemsText}}` variable (`order-dispatch.ts`), so the seeded and admin-edited `seller.order_new.*` templates show them without a template change. `order-notices.ts` builds only admin notices in production (`main.ts` keeps `_admin_` keys).


---

## 11. C5 design (seller volume prices)

Owner decisions CP-D35–CP-D42 (section 0). Builder: Claude (owner, 2026-12-01). A volume price is a price, not a discount: it sets the line's unit price before any promotion (section 4 step 1), so C1–C4 need no change in their rules.

- **VP1 Tables:** `promotion.volume_price` (seller, product, `status` active / paused, `paused_by`, optional `starts_at` / `ends_at`, `deleted_at`; one live rule per seller and product, partial unique index) and `promotion.volume_price_step` (`min_qty` 2–999, `percent_bps` 1–5000, unique per rule). `orders.checkout_line.volume_bps` and `orders.order_line.volume_bps` (0 when no break applies). Expand-only.
- **VP2 Rule checks:** 1–4 steps; quantities and % both strictly rising; the product must have an active offer of that seller; `ends_at > starts_at` when both are set.
- **VP3 Price (pure engine `apps/api/src/coupons/volume-eval.ts`):** units of the same seller and product are summed over all lines (CP-D35); the highest step with `min_qty ≤ units` gives `bps`; volume unit price = list − floor(list × bps / 10000) per line, from that line's offer list price. If an active sale price is lower or equal, the sale price stays (`on_sale` true, `volume_bps` 0); otherwise the volume price wins (`on_sale` false, CP-D37/38).
- **VP4 Live rule:** status active, not deleted, inside its dates (null = open). Paused, deleted or outside the dates: no volume price.
- **VP5 Where it runs:** cart revalidation (after the price-change alerts, which keep comparing the offer price, so a quantity change never raises a price alert), checkout session create, placement re-price (a change between review and place shows the existing old/new total banner), then deals, tiers and codes on the new unit prices.
- **VP6 Money:** `unit_price_minor` is the volume price; `list_unit_price_minor` keeps the offer price for the struck display. Commission, ledger, refunds and cancel use the unit price as for any price (plan/42 unchanged).
- **VP7 Endpoints:** `seller/v1/volume-prices` (`COUPON_SELLER_MANAGE`, own shop): list (tabs, search by product, cursor), get, create, update (`expectedUpdatedAt`), pause / resume, delete (soft, with undo restore), product options. `admin/v1/volume-prices` (`COUPON_MANAGE`): list (all sellers, seller filter), get, pause / resume. `GET /promotions/v1/volume-prices/public?sellerId&productId` (`Cache-Control: public, max-age=60`).
- **VP8 Audit:** create, update (changed fields only, product by title), pause, resume, delete, restore.
- **VP9 Display (CP-D42):** PDP table for the buy-box seller ("Buy more, save more: 3+ 5 % off · 5+ 10 % off"); cart line: struck list price and "Volume price −10 %"; cart nudge on the first line of the product: "Add 2 more to save 10 % on this item"; checkout and order lines show the same note; search and shop cards "Volume discount" when the shown seller has a live rule.
- **VP10 Search:** the search document carries the largest live % per seller offer and for the buy-box seller; a rule change re-indexes the product's variants through the outbox; the sale-window sweeper also re-indexes when a rule's start or end passes.
- **VP11 Seed (idempotent):** paused rule on the Apex tee (`fx-mega-variants`): 3+ 5 %, 5+ 10 %.

---

## 12. C6 design (loyalty points and daily check-in)

Owner decisions CP-D13 and CP-D43–CP-D47 (section 0). 100 points = $1. Shopnetic pays for every point (CP-D13): a point never lowers the seller's earning or the commission base (CP-D4). Built as C6a then C6b (CP-D47). Details marked "ask" are asked before that batch starts (CP-D15).

### C6a — points

- **LP1 Tables (expand-only):** a points account per buyer (balance cache) and an append-only points entry table (earn, spend, spend reversed, earn reversed, admin adjust, later check-in and expire), each with an amount, a reason, the order or sub-order it belongs to, and for earn entries the expiry date and the points still left in that batch (CP-D45). The balance is always the sum of entries; the cache is checked against it in tests.
- **LP2 Earn (CP-D43):** when a sub-order is delivered, the delivery transaction adds floor((items − all item discounts − the points used on it) / 100) points for that parcel, once per sub-order (unique key). No points for shipping or tax. COD parcels earn on delivery like card ones.
- **LP3 Earn reversal (CP-D13):** a refund of a delivered parcel takes back its points. If some were already spent, the balance may go below 0 until new points cover it; spending needs a positive balance. Decided (CP-D48): take back only what is left of that parcel's batch; the balance never goes below 0.
- **LP4 Spend at checkout (CP-D44):** a "Use points" control in the checkout order summary next to "Promo code". It applies in steps of 100, from a balance of 500, up to 50 % of the items' value after codes, deals and tiers; the buyer's choice is kept on the checkout session for its 15-minute window (CP-D10) and committed at Place under a row lock on the points account (race-safe, `409 PROMOTION_CHANGED` when the balance no longer covers it). Order of evaluation: after codes, deals and tiers; points lower the items only, so the shipping price is worked out before them and does not change (section 4, CP-D14). The points discount is split over parcels by item value like a platform code (CP-D8) and booked as a Shopnetic-paid discount.
- **LP5 Cancel and refund (CP-D49):** points are spent per parcel. When a parcel is cancelled, sent back or refunded (dispute), its points come back (spend reversed) to their original batches and dates; the refund pays the money the buyer really paid. Idempotent per parcel (unique key).
- **LP6 Ledger (plan/42, rules to add in C6a):** points owed to buyers are a liability, `points_liability`. Earn: Dr `promotion_expense`, Cr `points_liability`. Spend at pickup: Dr `points_liability`, and the points discount is booked like a platform discount (escrow gets the full item value). Reversals mirror these. Sale at pickup: the points part of the platform discount debits `points_liability` instead of `promotion_expense`; a refund credits it back. Earn reversal and admin adjust post their own journals. Expiry (C6b): Dr `points_liability`, Cr `promotion_expense` (CP-D54).
- **LP7 Buyer UI:** `/account/points` with the balance ($ value), history (earned, spent, reversed, adjusted, with order links) and, from C6b, "expiring soon"; header or account menu shows the balance; checkout "Use points" with the most usable amount pre-filled; order pages and the confirmation email show "Points −$X"; delivered parcels show "You earned X points".
- **LP8 Admin UI:** buyer points on the buyer detail page (balance, history), manual adjust (+/− with a required reason, audited, `points:adjust`, CP-D50), and the total points owed on the ledger page. There is no buyer detail page yet, so C6a adds an admin "Buyer points" page (find a buyer by email, see balance and history, adjust).
- **LP9 Seller view:** sellers see nothing new; the points discount is in the "Shopnetic paid" note on their order page and does not change "You earn".

### C6a as built (2026-12-01)

- Tables `promotion.points_account`, `points_entry` (signed points; batches carry `expires_at` and `remaining`; unique (kind, sub_order_id)) and `points_allocation` (which batches a negative entry used). Columns `points_requested` and `points_discount_minor` on `checkout_session`, `points_discount_minor` on `order` and `sub_order` (part of `platform_discount_minor`). Ledger account `points_liability`; journal types `points_earn`, `points_earn_reversal`, `points_adjust`. Permission `points:adjust`.
- Core in `@shopnetic/payments` (`points/points.ts`), always in the caller's transaction with the points account locked last: `earnPointsForParcel` (in the delivery transaction, not a worker), `spendPointsAtPlacement` (one spend per parcel, oldest batches first), `returnSpentPoints` (cancel, sweeper cancel, failed delivery or send-back, refund), `reverseEarnedPoints` (refund), `adjustPoints`.
- Checkout: `PUT /checkout/v1/sessions/:id/points` keeps the choice on the session (no separate hold row); every evaluation lowers it to what fits now. Points are split over lines by what each line still costs and added to the platform part, so tax, parcel totals and the ledger follow. A balance that no longer covers the points at Place returns `409 PROMOTION_CHANGED` with the fresh session; a lower evaluation before that returns `409 TOTAL_CHANGED`.
- Sale journal: the points part of the platform discount debits `points_liability`; refunds credit it back. Points restored into a batch that has already passed its date expire at the next C6b run. Points taken back from a refunded parcel can only be its batch's unspent points (CP-D48).
- Buyer: `GET /promotions/v1/me/points` and `/entries`; `/account/points`, links in the account menu, mobile menu and account page (no balance in the header, to avoid a request on every page). Admin: `GET /admin/v1/points/buyers?email=`, `/buyers/:id`, `/buyers/:id/entries` (`buyer:manage`), `POST /buyers/:id/adjust` (`points:adjust`), `GET /points/liability` (`ledger:read`); page `/points` ("Buyer points").
- Seed (dev): buyer@ gets 1,500 points as an adjustment with its ledger journal.

### C6b — daily check-in and expiry

- **CI1 Check-in (CP-D46):** a "Check in" button on `/account/points` (and a small reminder on the account menu) gives 5 points once per day; day 7 in a row gives 50 more, then the streak restarts; a missed day resets it. One check-in per buyer per day is a unique key (race-safe). The day boundary is the buyer's time zone (CP-D52).
- **CI2 Check-in points** expire 12 months later like earned points (CP-D45).
- **EX1 Expiry job:** a nightly worker job expires every batch whose date passed, writes an expire entry for the points still left, updates the balance and posts the ledger entry (LP6). Idempotent per batch.
- **EX2 Warning:** "X points expire on <date>" on `/account/points` and checkout when points expire within 30 days; an email 14 days before, which the buyer can turn off (CP-D53, notification preferences of plan/15).

### C6b as built (2026-12-01)

- Table `promotion.points_checkin` (unique per buyer and day; `streak_day` 1–7; links the check-in batch). `points_entry.expiry_warned_at`. Journal types `points_checkin` and `points_expire`.
- Core in `@shopnetic/payments`: `checkIn` (locks the account, refuses a second one with `CHECKIN_DONE`), `checkinState`, `localDay`, `nextStreakDay`; `expireBatch` (safe to run twice), `pointsExpiringSoon`.
- API: `POST /promotions/v1/me/points/check-in` (409 `CHECKIN_DONE`); the points summary has `checkin` and `expiring`; the checkout points view has `expiring`.
- Workers: `points-expiry` job at 00:15 UTC. It expires due batches one transaction each, then sends one `buyer.points_expiring` email per buyer for batches expiring within 14 days, and marks them so each batch is mailed once. In-app is skipped: the buyer bell only shows order notifications.
- Storefront: check-in card with a 7-day streak on `/account/points`; "X points expire on <date>" there and in the checkout points box; "Points about to expire" in notification preferences. No check-in reminder in the account menu, to avoid a request on every page.

### Tests to write (both batches)

Earn once per parcel (redelivery events do not double it); earn reversal with spent points; spend caps (50 %, steps of 100, 500 minimum); spend race between two checkouts on one balance; hold expiry with the checkout window; full cancel restores batches and dates; partial cancel keeps the spend; ledger journals balance to 0; check-in twice in one day; streak across the day boundary; expiry job run twice; balance cache equals the sum of entries.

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

## 9. C3 design (automatic spend tiers)

Owner decisions CP-D20–CP-D26 (section 0). Automatic tiers require no coupon code; they apply in `evaluateSessionCoupons` before C1/C2 codes.

- **ST1 Owners:** `platform` (Shopnetic pays 100%, covers all non-excluded items across sellers) and `seller` (seller pays 100%, covers only that seller's items). No `co_funded`.
- **ST2 Steps:** 1–5 steps (`threshold_minor`, `save_minor`), each `$1.00–$100,000.00`, strictly rising `threshold_minor` and `save_minor`, with `save_minor < threshold_minor` (enforced in `@shopnetic/contracts` `addStepIssues` and DB CHECKs). Only the **highest step reached** applies (never summed, CP-D23).
- **ST3–ST5 Evaluation & Stacking:** Both seller and platform tiers measure covered items at their price after deals (`valueAfterDeals`, CP-D32), before tiers and codes (`applies_to_sale_items` default `false`). At most one winning tier per owner (`seller:<id>`, `platform`), breaking ties by highest `save_minor`, then earliest `created_at`, then lowest `id`. Winning seller tiers allocate first across that seller's covered lines, then the winning platform tier allocates across remaining covered lines (largest remainder, floor `$0`).
- **ST6 Sequence (updated by CP-D32 in C4):** (−1) Buy X get Y deals (section 10) → (0a) Seller spend tiers → (0b) Platform spend tier → (1) C1 item codes → (2) Free-over-`$X` shipping threshold on remaining items → (3) C2 free-shipping codes. C1/C2 code minimum spend counts the items after the tier (codes come after tiers).
- **ST7 Money & Ledger:** Tier savings book directly into `order_line` / `sub_order` `platform_discount_minor` (platform tier) and `seller_discount_minor` (seller tier), so existing commission (`items - seller_discount`) and ledger `promotion_expense` / `escrow` journals work with zero new money columns.
- **ST8 Placement Lock & Budget:** Inside `placeOrder` tx (after coupon locks), `SpendTierService.recordAtPlacement` locks each applied tier (`SELECT ... FOR UPDATE` in `id` asc order), re-checks `status = 'active'`, `starts_at <= now < ends_at`, and `budget_minor`, inserts `promotion.spend_tier_use` rows per touched `sub_order`, and increments `spent_minor` (setting `status = 'ended'` if no step fits remaining budget). Failure rolls back and throws `409 PROMOTION_CHANGED`.
- **ST9 Cancel Reversal (CP-D8):** Full pre-pickup cancel sets `reversed_at` on `spend_tier_use`, restores `spent_minor` (sorted by `tierId`), and reopens an `ended` tier if `ends_at > now` and a step fits; partial cancel does not reverse.
- **ST10 Pause, Resume & Editing:** Admin `/spend-tiers` (`COUPON_MANAGE`) and Seller `/spend-tiers` (`COUPON_SELLER_MANAGE`) enforce `paused_by` (`403 COUPON_PAUSED_BY_ADMIN`), `expectedUpdatedAt` (`409 CONFLICT`), and lock `steps`, `ownerType`, `startsAt`, and `appliesToSaleItems` after first use (`422`).
- **ST11 Cart Nudges & Progressbar:** `GET /cart` and `GET /checkout/sessions/:id` return `appliedSpendTiers` and `spendTierNudges` for both guests and buyers; Storefront renders `SpendTierBannerList` with `[role="progressbar"]`, `(sale items not included)` when sale items are excluded, and `in total` when a lower step is already reached.
- **ST12 Public Badges:** `GET /promotions/v1/spend-tiers/public` (`Cache-Control: public, max-age=60`) powers public spend-tier badges on PDP and Shop pages.
- **ST13 Orders & Emails:** Buyer, Seller, and Admin order details and buyer/seller emails show spend-tier savings; code-only `Discounts` excludes tier savings so visible rows add up to the order total, and seller `You earn` reflects seller-paid tiers while platform-paid tiers are noted inside Shopnetic's total.
- **ST14 Seed (idempotent):** Paused demo tiers `"Spend more, save more"` (platform, `$100 -> $15`, `$200 -> $40`, `$10,000` budget) and `"Apex bundle"` (seller, `$60 -> $6`).

## 10. C4 design (buy X, get Y deals)

Owner decisions CP-D27–CP-D34 (section 0). Deals apply automatically (no code) as step −1 of `evaluateSessionCoupons`, before spend tiers and codes.

- **BG1 Owners:** `platform` (Shopnetic pays, still scoped to one seller's products) and `seller` (the seller pays). No co-funded deals (CP-D27).
- **BG2 Lists:** a buy list and a get list (1–50 products each) of one seller's products with an active offer; the same product may be in both lists. `buy_qty` and `get_qty` are 1–10.
- **BG3 Reward per get unit:** `free` (saving = unit price), `percent` (1–100 %, saving = floor(unit × bps / 10000)), `fixed` (saving = min(amount, unit)). An item never goes below $0.
- **BG4 Limits:** `max_sets_per_order` 1–50 or none; optional `budget_minor`; `starts_at` / `ends_at`; `applies_to_sale_items` (default off, CP-D34).
- **BG5 Sets (pure engine `apps/api/src/coupons/bogo-eval.ts`):** units are split into buy-only, get-only and both-list pools; the number of sets is the largest S whose S × buy units and S × get units fit (`maxSetsByCount`), capped by the maximum per order and by the budget (whole sets only). Rewarded get units are the cheapest that still leave a valid set; buy units are the most expensive.
- **BG6 Several deals (CP-D33):** greedy. The deal with the biggest saving applies first, its units are taken out, then the next. Ties: older `created_at`, then lower `id`. A unit counts for at most one deal.
- **BG7 Example:** "Buy 2, get 1 free" on a $30.99 tee, max 2 sets. 1 tee → nudge "Add 2 more … to get 1 free"; 3 tees → 1 set, saving $30.99; 5 tees → 1 set + nudge "Add 1 more"; 7 tees → 2 sets ($61.98), no nudge.
- **BG8 Sequence (CP-D32):** (−1) deals → (0a/0b) tiers, threshold measured on `valueAfterDeals` → (1) item codes, minimum spend after deals and tiers → (2) free-over-$X → (3) free-shipping codes.
- **BG9 Money:** the saving goes on the get line's `platform_discount_minor` (platform deal) or `seller_discount_minor` (seller deal), so commission and ledger rules are unchanged (plan/42 needs no new rule). New informational column `order_line.deal_discount_minor`.
- **BG10 Placement lock:** lock order coupons → tiers → deals, each `FOR UPDATE` by id; re-check status, dates and budget; insert `promotion.bogo_deal_use` per sub-order; a deal ends when the budget left is below one set's saving; raising or removing the budget reopens an ended deal inside its dates when the budget left pays one set (saving per set of its latest use), and the same for a spend tier when the budget left pays one step. Pause and resume write only if the status is still the one they read (else `409 CONFLICT`), so they never overwrite `ended`. Any mismatch → `409 PROMOTION_CHANGED` (the checkout shows the old/new total banner).
- **BG11 Contracts:** `BogoDealView`, admin/seller create and update inputs, `AppliedDealView`, `DealNudgeView`, `PublicDealView`, `OrderDealUseView`; session and cart carry `appliedDeals`, `dealNudges` and per line / per group `dealDiscountMinor`; order views carry `deals`.
- **BG12 Endpoints:** `admin/v1/bogo-deals` (`COUPON_MANAGE`), `seller/v1/bogo-deals` (`COUPON_SELLER_MANAGE`, own shop) with list tabs, search, cursor, get, create, update (`expectedUpdatedAt`), pause / resume with `paused_by`, product options; `GET promotions/v1/bogo-deals/public?sellerId=&productId=` (`Cache-Control: public, max-age=60`).
- **BG13 Display:** cart and checkout banner per seller group and nudge with a link; a nudge counts only the units the other applied deals left free (a unit counts for one deal, BG5) and is hidden when the budget left after this cart cannot pay one more set, so following a nudge always adds a set; its "View product" link opens the variant where the deal seller's offer holds the buy box (`?v=`), so Add to cart picks that seller; the get line shows the struck price and the deal saving; in the cart the seller subtotal takes off that seller's deal and seller-tier savings, and the summary shows one "Automatic savings" row (deals + all tiers) with Estimated Total after it, so the cart matches checkout (owner decision 2026-12-01); order summaries show one row per deal above tier rows, `Discounts` stays code only. Seller page and email list a seller deal under "Your discounts" and a platform deal in the Shopnetic note. PDP (buy-box seller) and shop badges.
- **BG14 C3 fixes:** a placed session no longer rewrites its stored totals on GET; tier and deal edit locks count only non-reversed uses; quoted edit titles.
- **BG15 Seed (idempotent):** paused `"Apex 3 for 2"` (Apex Sellers, buy 2 tees get 1 free, max 2 sets) and `"Tee + volume pack"` (platform, buy 1 tee get 1 volume product at 50 % off, $500 budget).
- **Cancel:** a full pre-pickup cancel sets `reversed_at`, restores `spent_minor`, and reopens a deal ended by budget when the budget left covers the use's per-set saving and `ends_at` is in the future. Partial cancel does not reverse.

---

## Changelog

- 2026-12-29 — Section 2: accepting changed terms, staff edits during orders, audit rows (RV-29, 30, 61).
- 2026-12-17 — `50` SH3: the refund of one box does not give back coupon uses, campaign budget or used points; they belong to the whole seller part.
- 2026-11-27 — Owner decisions CP-D1 to CP-D15 added (section 0); status DRAFT -> approved scope; batches C1–C6.
- 2026-11-27 — Batch C1a backend built: `promotion` schema, `coupon:manage` permission, `coupon-eval` + `CouponService` + endpoints, checkout/order/cancel integration, `promotion_expense` ledger account & journals, section 7 design & UI test row 5.3 added.
- 2026-11-27 — C1a-fix2: `paused_by` column (`403 COUPON_PAUSED_BY_ADMIN`), JS `Date` in raw SQL `updated_at` updates, `status=paused` & resume `COUPON_ENDED` guards, strengthened full-cancel assertions.
- 2026-11-27 — Batch C1b UI & public codes built: `GET /coupons/v1/public` (`Cache-Control: public, max-age=60`), Storefront checkout promo input/chips/errors/BFF routes + PDP/Shop public badges + buyer order discounts, Admin `/coupons` + order/ledger views, Seller `/coupons` + co-funded offers + order "You earn", order confirmation & seller emails with discounts, escrow sweeper discount pass-through.
- 2026-11-27 — Batch C1b-fix: `AllExceptionsFilter` extra-key guard + `409 COUPON_INVALID` `couponCode`, `COUPON_BUYER_LIMIT_REACHED` + exhaustive `CouponErrorCode` map, Admin edit ownerType/sellerName + readable warning banner (`text-foreground` on `bg-warning-muted`) + dialog padding, Seller order arithmetic + platform note without minus + `"No active coupons"` empty copy, `44x44` chip remove button, keep typed code on error, PDP badge sale-price filter + `on orders over $X` + exact fractional `%`, seller new-order email discount + earnings, `createSession` saved-address shipping/tax reuse.
- 2026-11-27 — C2 owner decisions CP-D16–CP-D19 (free-shipping codes: owners, own slot, coverage, threshold after discounts). C1 verified on review (09c787f, eba5917, 7752dea, ab1c3d8, d2dde6d); seller new-order email line still open (carried into C2).
- 2026-11-27 — Batch C2 built (free-shipping codes): section 8 (S1–S12), UI Tests row 5.7, `free_shipping` kind, own slots, threshold after discounts, shipping discount columns, ledger lines incl. `buyer_refused` seller rule, seller new-order email money lines. Review pending.
- 2026-11-30 — C2 verified on review (5c7761d). C3 owner decisions CP-D20–CP-D26 (spend tiers: owners, stacking, threshold, fixed steps, one per owner, dates + budget, cart nudge and badges).
- 2026-11-30 — Batch C3 built (automatic spend tiers): section 9 (ST1–ST14), UI Tests row 5.8, `promotion.spend_tier` / `spend_tier_step` / `spend_tier_use` tables, Step 0a/0b evaluation + `computeSpendTierNudges`, `409 PROMOTION_CHANGED` placement lock & full-cancel reversal, Admin/Seller `/spend-tiers` UIs, guest/buyer Cart nudges & progressbar, Checkout stacking, PDP/Shop badges, Order views & emails. Review pending.
- 2026-11-30 — Batch C3-fix: sync stored `checkout_session` totals on `enrichSessionView` (M1); buyer/admin order pages and confirmation email show code-only Discounts alongside tier rows (M2); seller order wording (`Your discounts` + combined Shopnetic note, L1); shared local `toDatetimeLocal` / `toIsoFromLocal` in `@shopnetic/ui` (L2); `plan/34` ST6/ST9–ST14 & `plan/41` T257 docs (L3); nudge `(sale items not included)` / `in total`, step blur/submit validation, quoted pause/resume titles (L4); Zod envelope parse in `checkout-view.tsx` (L5).
- 2026-11-30 — C3 verified on review (2b0bd44, 45f4a4f). C4 owner decisions CP-D27–CP-D34 (buy X get Y: owners, reward, separate lists, repeat, nudge, order before tiers, best for buyer, limits and badges).
- 2026-12-01 — Batch C4 built (buy X, get Y): section 10 (BG1–BG15), ST6 updated (deals first, CP-D32), UI Tests row 5.9, `promotion.bogo_deal` / `bogo_deal_product` / `bogo_deal_use` tables and `order_line.deal_discount_minor`, Admin/Seller `/bogo-deals`, cart/checkout nudges and FREE lines, order pages and emails, PDP/shop badges, BG14 C3 fixes. Confirmation page now shows deal, tier and code rows. Cart summary subtracts automatic savings (owner decision). Review pending.
- 2026-12-01 — C4 verified on review (200ebb9, `plan/VERIFY_RULES.md`). Fixes: deal nudge measured on units left free by other deals and hidden when the budget cannot pay one more set (BG13); admin form restores the buy/get lists on a seller round trip; deal edit audit rows record every changed term (budget, reward, lists by product title, dates), not only name and end date.
- 2026-12-01 — C4 leftovers fixed: nudge link opens the deal seller's variant; a budget raise reopens a deal or spend tier ended by its budget; pause/resume guarded against a concurrent end; order confirmation time shown in the reader's time zone.
- 2026-12-01 — C4 fixes re-checked live on review (464bd3d): seller round trip, nudge budget and link, audit diff, budget reopen, local confirmation time. Admin and seller deal and tier lists drop a saved row from a tab it no longer matches (a budget raise moves an ended deal out of Ended), as pause/resume already did.
- 2026-12-01 — C4 closed (06e3fa8). C5 owner decisions CP-D35–CP-D42 (volume prices: all variants of a product count, % breaks, lower of sale and volume, it is the price, seller-only with admin pause, up to 4 breaks 1–50 %, optional dates, PDP table + cart nudge + line note + search/shop badge). Section 11 C5 design. Builder: Claude.
- 2026-12-01 — Batch C5 built (seller volume prices): section 11 (VP1–VP11), UI Tests row 5.10, `promotion.volume_price` / `volume_price_step`, `volume_bps` on checkout and order lines, pure `volume-eval.ts`, cart/checkout/placement pricing, cart nudge and line note, PDP table, search/shop badge with sweeper re-index on rule dates, Seller and Admin `/volume-prices`, seed (paused). Review pending.
- 2026-12-01 — C5 verified on review (e483d0e): seller form and lists, cart 2/3/5 units, PDP table, shop badge, checkout with a deal, pause before Place, order pages and commission, admin pause, delete + undo, loading/500/offline, 390 px. Evidence `tmp/coupons/c5/review/`.
- 2026-12-01 — C6 owner decisions CP-D43–CP-D47 (points on items after discounts, 50 % cap with 500 minimum, 12-month expiry per batch, check-in 5/day + 50 on day 7, split into C6a points and C6b check-in + expiry). Section 12 C6 design. No code yet.
- 2026-12-01 — Owner decisions CP-D48–CP-D51 for C6a (refund takes back only unspent points; points come back on cancel, return and refund; new `points:adjust`; Claude builds). Batch C6a built (section 12 "C6a as built", UI Tests row 5.11). Review pending.
- 2026-12-01 — Owner decisions CP-D52–CP-D55 for C6b (buyer's time zone, expiry email respecting preferences, expired points back to promotion expense, Claude builds). Batch C6b built (section 12 "C6b as built", UI Tests row 5.12). Review pending.
- 2026-12-01 — C6 checked live on review (07ff4bf), evidence `tmp/coupons/c6/review/`. Fixes: points have their own parcel row at checkout step 4 and on the order page (checkout groups carry `pointsDiscountMinor`); a cancelled or returned parcel says its points were given back; points history order links are 44 px tap targets; the admin ledger shows expense accounts debit-normal (promotion expense was negative).
- 2026-12-01 — C6 fixes re-checked live on review (f19b95f): points parcel rows, points given back notice, 44 px history links, ledger expense sign. C6a and C6b verified on review.
- 2026-12-15 — Campaign prices (`49` CM2a): codes, deals, tiers and points are worked out on the campaign price, and the line counts as a sale item (CP-D6). The lowest of own, volume and campaign price wins; with a campaign price there is no volume price.
