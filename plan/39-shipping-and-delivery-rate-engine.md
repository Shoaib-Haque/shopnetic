# 39 — Shipping & Delivery Rate Engine

Status: DRAFT — the shipping phase is planned in `50-shipping.md` (2026-12-16). Where the two differ, `50` wins: zones belong to the platform, not to sellers.
Related: `07-data-model.md`, `12-cart-checkout-orders.md`, `24-i18n-localization.md`, `33-tax-and-vat-engine.md`, `34-discount-and-promotion-engine.md`, `38-future-commerce-differentiators.md`

---

## 1. Problem & Scope

`plan/12`'s checkout flow already assumes a working "Shipping context" ("per seller: fetch rate
options, pick method") and `plan/00` lists "shipping options" as in-scope for v1 — but no document
actually specs how a delivery fee gets computed. This fills that gap: **the base freight/delivery fee
calculation for every order, domestic and international alike.**

This is explicitly **not** the same problem as `plan/38` section 3.2's DDP Landed Cost Calculator.
That's an opt-in premium layer (customs duty, import VAT, HS-code tariffs, a clearance-demurrage
insurance guarantee) for a narrow cross-border retail case, currently `HOLD`-flagged in `22` (Q38)
pending legal/insurance review. This doc is the baseline infrastructure every order needs regardless —
a domestic order, a buyer-and-seller-in-different-countries order, and a future DDP order all go
through the same zone/rate engine below; DDP just adds its extra cost lines on top once it's unblocked.

Scope for v1: sellers self-fulfil (`plan/00` assumption), so rates are **seller-defined**, not a
platform-run logistics network (that's the explicitly-deferred FBA-style item in `plan/00` section 5).

## 2. Core Architectural Invariants

1. **Calculated per sub-order, never per cart.** A multi-seller cart already splits into one
   sub-order per seller (`12` section 4). Shipping is computed independently for each seller's slice —
   one seller being unserviceable to a destination blocks only their items, not the whole checkout.
2. **Seller-owned zones, first-match-by-priority wins.** A seller defines named zones (e.g.
   "Domestic", "EU + UK", "Rest of World"), each mapping to a set of ISO country codes. A destination
   country can appear in more than one zone (e.g. a broad "Rest of World" catch-all plus a narrower
   override); the highest-`priority` zone that contains the country wins. No matching zone =
   unserviceable (surfaces as a cart alert, reusing the existing `29` serviceability pattern).
3. **Weight/price basis comes from the catalog, not re-entered.** `Variant` already carries weight
   and dimensions (`26`). The sub-order's billable weight is the sum of its line items' variant
   weights × quantity. Rate rules key off that sum — no separate shipping-weight data entry.
4. **Delivery estimate = rate rule transit time + offer handling time.** The ETA shown at checkout
   combines the rate rule's `estimated_days_min/max` with the *slowest* `handlingDays` among the
   sub-order's offers (an offer already carries `handlingDays`, confirmed live in the Seller Portal
   work). Don't let a fast shipping method hide a slow seller's pack time.
5. **Quote snapshot is immutable once ordered.** Mirrors the tax engine's pattern (`33` section 2.3):
   the fee, method, and ETA shown at checkout are captured onto the sub-order at order placement.
   A seller editing their rate table afterward never changes an already-placed order's shipping line.
6. **Free-shipping is a zeroing effect, not a bypass.** When a seller or platform promotion
   (`34`) grants free shipping (flat, or "free over $X"), the engine still computes the real fee and
   then discounts it to zero on the line item — so checkout can show the struck-through original fee
   next to "FREE," matching the pattern every major platform uses, instead of silently never computing
   it.
7. **Static seller rate tables are the v1 baseline; live carrier-rate APIs are a later layer, not a
   blocker.** Unlike the tax engine — where a live SaaS quote is close to required for compliance
   accuracy — requiring every seller to hold a carrier account before they can sell is unrealistic.
   V1 ships entirely on seller-authored zone/rate rules (section 3). A live-carrier mode (FedEx/UPS/
   DHL/Shippo-style aggregator) is additive later (section 6), reusing the same `rate_rule` shape with
   `engine_source = 'live_carrier'` instead of replacing it.

## 3. Data Model (`shipping` schema)

```sql
CREATE SCHEMA IF NOT EXISTS shipping;

-- A named shipping zone a seller defines, e.g. "Domestic (US)", "EU + UK", "Rest of World"
CREATE TABLE shipping.zone (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id           UUID NOT NULL,              -- references seller.seller(id)
  name                VARCHAR(128) NOT NULL,
  country_codes       VARCHAR(2)[] NOT NULL,      -- ISO 3166-1 alpha-2
  priority            INTEGER NOT NULL DEFAULT 0, -- highest priority containing the country wins
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_shipping_zone_seller_name UNIQUE (seller_id, name)
);

-- A rate rule within a zone: flat, weight-tiered, or price-threshold (free-over) based
CREATE TABLE shipping.rate_rule (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id             UUID NOT NULL REFERENCES shipping.zone(id) ON DELETE CASCADE,
  method_name         VARCHAR(64) NOT NULL,       -- 'Standard', 'Express'
  calc_type           VARCHAR(16) NOT NULL,       -- 'flat' | 'weight_tier' | 'price_threshold'
  base_fee_minor      BIGINT NOT NULL DEFAULT 0,  -- flat fee, or first-weight-tier fee
  per_kg_minor        BIGINT,                     -- additional fee per kg beyond the first tier
  free_over_minor     BIGINT,                     -- sub-order subtotal above which fee is $0
  min_weight_g        INTEGER,                    -- tier lower bound (weight_tier only)
  max_weight_g        INTEGER,                    -- tier upper bound, null = open-ended
  estimated_days_min  INTEGER NOT NULL,
  estimated_days_max  INTEGER NOT NULL,
  currency            VARCHAR(3) NOT NULL,
  engine_source       VARCHAR(16) NOT NULL DEFAULT 'seller_rules', -- 'seller_rules' | 'live_carrier'
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Immutable snapshot of what was quoted/charged — written once at order placement
CREATE TABLE shipping.order_line_quote (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sub_order_id        UUID NOT NULL,              -- references order.sub_order(id), 12 section 4
  zone_id             UUID REFERENCES shipping.zone(id) ON DELETE SET NULL,
  rate_rule_id        UUID REFERENCES shipping.rate_rule(id) ON DELETE SET NULL,
  method_name         VARCHAR(64) NOT NULL,
  original_fee_minor  BIGINT NOT NULL,            -- pre-discount, for the struck-through display
  charged_fee_minor   BIGINT NOT NULL,             -- after any free-shipping promo (invariant 6)
  currency            VARCHAR(3) NOT NULL,
  estimated_days_min  INTEGER NOT NULL,
  estimated_days_max  INTEGER NOT NULL,
  engine_source       VARCHAR(16) NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## 4. Rate Calculation Flow (Checkout Integration)

```
Buyer enters/confirms shipping address
        │
        ▼
For each seller's sub-cart (parallel):
  1. Resolve destination country → highest-priority matching shipping.zone
     → none found: mark sub-cart "unserviceable", surface alert (29), exclude from totals
  2. Sum variant weight × qty across the sub-cart's line items
  3. For each active rate_rule in the zone: match calc_type
     - flat            → base_fee_minor
     - weight_tier     → base_fee_minor + per_kg_minor × max(0, weight - min_weight_g)/1000
     - price_threshold → 0 if sub-cart subtotal ≥ free_over_minor, else base_fee_minor
  4. Buyer picks a method (Standard/Express) among the zone's active rules
  5. Apply any active free-shipping promo effect (34) → charged_fee_minor (may be 0)
  6. ETA = rate_rule.estimated_days_{min,max} + max(handlingDays across sub-cart's offers)
        │
        ▼
Checkout displays: per-seller shipping line (struck-through original if discounted), combined ETA,
running cart total. On order placement → write shipping.order_line_quote (immutable, invariant 5).
```

## 5. UI Tests Specification

### Comprehensive Shipping Rate Engine Test Suite (Sorted & Grouped)

```
Group 1: Seller Zone & Rate Rule Management
Group 2: Checkout Rate Calculation & Multi-Seller Split
Group 3: Free Shipping & Promotion Interplay
Group 4: Resiliency & Edge Cases
```

#### Group 1: Seller Zone & Rate Rule Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome |
|---|---|---|---|---|
| **1.1** | Create a shipping zone | `ShippingZoneModal` (seller settings) | Click "+ Add Zone"; name "Domestic (US)"; select country US; save. | Zone persists; appears in zone list with country chip. |
| **1.2** | Add a weight-tiered rate rule | `RateRuleModal` | Within a zone, add rule: Standard, $5 base + $2/kg over 1kg. | Validates positive values; rule appears under the zone; inactive zones hide their rules from checkout. |
| **1.3** | Overlapping zone priority | Zone list | Create "Rest of World" (all countries, priority 0) and "EU Express" (EU countries, priority 10). | A German destination resolves to "EU Express" (higher priority), not "Rest of World". |

#### Group 2: Checkout Rate Calculation & Multi-Seller Split

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome |
|---|---|---|---|---|
| **2.1** | Per-seller shipping lines | Storefront Checkout | Cart has items from 2 sellers; enter shipping address. | Two separate shipping lines shown, each computed from that seller's own zone/rate rules; cart total sums both. |
| **2.2** | Weight-tier calculation correctness | Storefront Checkout | Add 3 items totalling 2.4kg to a cart matching a $5 + $2/kg-over-1kg rule. | Displayed fee = $5 + $2 × 1.4 = $7.80 (or seller's defined rounding rule). |
| **2.3** | ETA combines transit + handling time | Storefront Checkout | Seller's offer has `handlingDays: 3`; chosen rate rule has `estimated_days_min/max: 2/4`. | Displayed ETA window starts no earlier than 5 business days out (3 + 2), not 2. |

#### Group 3: Free Shipping & Promotion Interplay

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome |
|---|---|---|---|---|
| **3.1** | Price-threshold free shipping | Storefront Checkout | Sub-cart subtotal crosses the zone's `free_over_minor` threshold. | Fee shows as struck-through original price next to "FREE"; `charged_fee_minor = 0`, `original_fee_minor` retained for display and reporting. |
| **3.2** | Platform free-shipping campaign stacks correctly | Storefront Checkout | A platform campaign (`34`) grants free shipping independent of the seller's own threshold. | Same zeroing behavior; order snapshot records which source granted it for promo ROI reporting (`30`). |

#### Group 4: Resiliency & Edge Cases

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome |
|---|---|---|---|---|
| **4.1** | Unserviceable destination | Storefront Checkout | Enter a shipping country not covered by any of a seller's zones. | That seller's items are flagged unserviceable and excluded from the orderable total; buyer can still check out the rest of the cart; clear remediation messaging (change address / remove item). |
| **4.2** | Rate table edited after order placed | Admin/Seller rate settings + existing order | Seller changes a rate rule's price after a buyer has already ordered under the old rate. | The placed order's `shipping.order_line_quote` is untouched (invariant 5) — historical order totals never drift. |
| **4.3** | Zero matching rate rules in an otherwise-matched zone | Seller rate settings | Zone exists for a country but has no active rate rules (e.g. all disabled). | Treated identically to "no matching zone" — unserviceable, not a silent $0 or a crash. |

## 6. Phasing

| Phase | Capability |
|-------|-----------|
| MVP (P2) | Seller-defined zones + flat/weight-tier/price-threshold rate rules; per-sub-order calculation; immutable order snapshot; free-shipping promo interplay. Required for checkout to function at all — not deferrable. |
| P3 | Live carrier-rate API integration (`engine_source: 'live_carrier'`) as an opt-in alternative to static rules, for sellers who want real-time accuracy; shipment label purchase/tracking (ties into `plan/21`'s "carrier label integration" roadmap item). |
| P4 | DDP Landed Cost Calculator (`38` section 3.2) layers customs duty/import VAT/clearance on top of this engine's base freight fee for the cross-border-with-customs case — blocked on `22` Q38's legal/insurance review, independent of this doc's own readiness. |

## Changelog

- 2026-12-16 — `50` SH1: platform zones by state and ZIP replace the one platform price; see `50` section 4.3.
- 2026-11-24 — OL-1b admin screen: platform shipping price UI added at /settings/shipping (flat rate, optional free-over threshold, pricing preview, 409 OCC reload, unsaved-changes beforeunload guard) guarded by Permission.SHIPPING_MANAGE.
- 2026-11-24 — OL-1b: checkout reads only `orders.platform_shipping` through `ShippingPriceService` (one price per parcel, free from the free-over amount). `SHIPPING_DEFAULT_FLAT_MINOR` is removed (a leftover value in an `.env` is ignored) and the seed no longer writes `seller.shipping_policy`.
- 2026-11-24 — D5 replaced (`42` OL-D17, OL-D18): the platform delivers, sets one shipping price and keeps the fee. `seller.shipping_policy` stays but is no longer read after OL-1.
- 2026-11-19 — Phase 14a: Implemented `seller.shipping_policy` table (`flat_rate_minor`, `free_over_minor`, `currency`), `ShippingPolicyService` per-seller flat rate calculation, and fallback to `SHIPPING_DEFAULT_FLAT_MINOR` ($5.99). Seeded Shopnetic Retail at $4.99 / free over $35.00, and other sellers at $5.99 / none. Full multi-zone rate tables remain scheduled for MVP.
- 2026-11-13 — Initial draft. Filled a gap identified during a real-world marketplace feature sweep:
  `plan/12` and `plan/00` both assumed a working shipping-rate engine existed, but no doc specced it —
  everything written here was previously undocumented. Explicitly scoped apart from `38`'s DDP/customs
  work, which is a later optional layer on top, not a prerequisite.
