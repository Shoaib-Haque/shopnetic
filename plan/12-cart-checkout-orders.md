# 12 — Cart, Checkout & Orders

Status: DRAFT
Related: `07-data-model.md`, `13-payments-and-payouts.md`, `02-architecture.md`, `39-shipping-and-delivery-rate-engine.md`

The single most correctness-sensitive flow. Multi-seller cart → one order → many
sub-orders, coordinated by a **saga** with explicit compensations.

## 1. Cart

- **Guest cart**: keyed by a random 32-byte crypto token in an HTTP-only `sn_anon`
  cookie (path `/api`, 30-day sliding TTL). Stored directly in PostgreSQL
  `cart.cart` using `anon_token_hash` (`account_id IS NULL`), with lazy row
  creation (created only on the first item add).
- **User cart**: stored in PostgreSQL `cart.cart` with `account_id`, exactly one
  `active` cart per account (enforced via partial unique index).
- **Merge on sign-in (D6, D10)**: triggered by Storefront BFF on successful sign-in
  when `sn_anon` is present. Sums quantities, then clamps in strict order:
  `offer.maxQty` → available stock → platform cap (10). Clamped lines receive a
  `qty_reduced` notice. Best-effort: merge failure/timeout never fails login;
  `sn_anon` is expired only on 2xx merge response. Merging an already-merged token
  is a safe 200 no-op.
- **Line limits & Caps (D7)**: platform line qty cap = 10 (`PLATFORM_LINE_QTY_CAP`).
  If `offer.minQty > 10` or `offer.minQty > availableStock`, adding is rejected
  with `422 QTY_UNAVAILABLE`. Max 50 lines per cart; max 100 saved items.
- **Save for later (D8)**: included in first cart release (`cart.saved_item`). Lines
  move between cart and saved; saved items receive `plan/29` change alerts too.
- **Baseline snapshots & revalidation (`29`)**: each `cart_item` stores `added_price_minor`
  and snapshot JSON (product title, variant title, SKU, media key, seller name,
  `offerCondition`). On every cart view, we revalidate price & stock against live
  service interfaces (no cross-schema joins) and surface deltas — we never silently
  change the price the user saw.
  - Price drop: baseline auto-updates to lower price + `price_decreased` info alert.
  - Price rise: baseline stays at old price + `price_increased` action-required alert;
    checkout blocked until accepted.
- **Mini-cart drawer (D9)**: Add to Cart opens a right-side drawer (desktop & mobile)
  showing the added line, subtotal, "Go to cart" and "Continue shopping".
- **Cart grouped by seller**: UI groups lines by `seller_id`; per-seller subtotal.
- **Cart is not a stock reservation**: stock is only held during checkout (D11: 15-min hold).

### Cart edge cases
- Offer paused/deleted → line marked unavailable, excluded from totals, kept
  visible with reason.
- Seller on vacation / suspended → line moved to unavailable, excluded from totals.
- Qty > available → clamp to available with notice.
- Price changed → show old→new, require acknowledge before checkout.
- Currency mismatch → launch region is USD (D1); non-USD offers rejected with 422.

## 2. Checkout flow (steps)

1. **Start session** — snapshot cart into `checkout_session` (immutable line set
   for this attempt), validate every line (exists, active, seller live).
2. **Address** — choose/add shipping address; per-seller **serviceability**
   check; billing address.
3. **Shipping** — the price of the address's zone per seller's parcel (`50` SH-T7
   to SH-T11; base fee plus extra kg), free from the zone's free-over amount —
   measured on the parcel's items after coupon discounts (`34` CP-D19); delivery
   day from handling days + zone days. Read once per request; a change before
   Place gives `TOTAL_CHANGED`, a zone without delivery `ZONE_NOT_SERVED`.
4. **Promotions** — the line price first takes the seller's volume price when lower than the sale price (`34` section 11, C5); then order (`34` CP-D32): buy X get Y deals first (`34` section 10), then spend tiers (threshold counts items after deals), then codes. Apply platform + seller coupons; validate eligibility,
   stacking rules, budget; compute discount allocation per line. Free-shipping codes (`34` section 8) run after the shipping price: seller code on its parcel, then the platform code on what is left. `total = items - item discounts + shipping - shipping discounts + tax`, tax quoted on discounted items + discounted shipping.
5. **Tax** — compute per line/sub-order (Tax config; seller is merchant of
   record). Show line items.
6. **Review** — full breakdown per seller + grand total; T&C acceptance.
7. **Reserve stock** — create `stock_reservation` (state `held`, TTL ~10–15 min)
   for every line. If any fails → show which, let user adjust, release the rest.
8. **Create payment intent** — amount = grand total, `Idempotency-Key` from
   client; provider session (3DS/redirect if needed).
9. **Confirm** — `POST /checkout/sessions/{id}/confirm` (idempotent). Kicks the
   **place-order saga**.

Checkout pages are `no-store`, never cached, CSRF-protected, rate-limited.

## 3. Place-order saga

Orchestrated (a `checkout` process manager holds state). Steps + compensation:

| # | Step | On failure → compensate |
|---|------|-------------------------|
| 1 | Re-validate session (prices, stock reservations still `held`, coupons still valid) | Abort, release reservations, tell user what changed |
| 2 | Capture/confirm payment (or authorize now, capture on ship — see section 7) | Abort, release reservations |
| 3 | Create `order` (with `idempotency_key`) + `sub_order` per seller + `order_line` snapshots | Refund payment, release reservations |
| 4 | Commit stock: reservations `held → committed`, decrement `on_hand` | Refund, restore stock, cancel order |
| 5 | Write ledger journal: buyer→escrow (grand total), record platform commission accrual per sub-order | Reverse journal, refund, restore stock, cancel order |
| 6 | Record `coupon_redemption` (enforce limits with row lock) | Reverse redemption |
| 7 | Emit `order.placed` (+ per `sub_order.created`) | — (downstream is idempotent) |
| 8 | Downstream reactions (async, no compensation needed): notify buyer & sellers, clear cart, trigger fulfilment timers, update search popularity, analytics | Retried via queue + DLQ |

Rules:
- Every step idempotent; saga can resume after a crash from persisted state.
- Steps 3–6 ideally in **one Postgres transaction** within the Orders+Payments
  boundary if co-located; if split across services, each is its own tx with
  outbox + saga compensation.
- Partial success is never user-visible: either the whole order is placed or none
  of it (money + stock + order all consistent).
- Timeout on the saga → auto-compensate + alert.

## 4. Order & sub-order lifecycle

> **2026-11-24:** the built states, cancel and delivery rules are in `42-order-lifecycle.md` (own delivery staff, capture at pickup, delivered by staff only). Sections 4 to 7 below are background; `42` wins.

```
sub_order:
  pending ──confirm──► confirmed ──pack──► packed ──ship──► shipped ──deliver──► delivered ──window closes──► completed
     │                    │                                     │
     └── cancel ──────────┴───────── cancel(pre-ship) ──────────┘
  delivered ──return_request──► return_requested ──approve──► return_in_transit ──receive──► returned ──► refunded
  any ──dispute──► disputed ──resolve──► (completed | refunded | partially_refunded)
```

- **Parent `order` status** = derived rollup (e.g. all sub-orders delivered →
  `delivered`; mixed → `partially_*`).
- Each transition writes an `order_event` (timeline) and emits a domain event.
- **Handling deadline** per sub-order (from seller policy); breach → seller
  health hit + buyer notification + auto-cancel option.
- **Escrow release timer**: starts at `delivered`; after review window (config,
  e.g. 3–7 days) with no dispute → funds move escrow→seller available balance
  (ledger journal), minus commission.

## 5. Cancellations

| Initiator | When | Effect |
|-----------|------|--------|
| Buyer | before `packed` | Auto-approved. Refund saga (full for that line/sub-order). Restore stock. |
| Buyer | after `shipped` | Not a cancel — becomes return flow. |
| Seller | before `shipped` | Requires reason. Refund + stock restore + seller health hit. |
| Admin | any | Force-cancel with reason (audited); refund saga. |
| System | seller suspended / stock impossible / payment reversed | Auto-cancel affected sub-orders only. |

Partial cancel: per line or per sub-order; recompute sub-order totals, discounts
re-allocated, tax recomputed, partial refund via ledger.

## 6. Returns & refunds

1. Buyer requests return (per item, reason code, photos) within return window.
2. Seller (or Service Admin if seller unresponsive/rejects unfairly) reviews →
   approve/deny. Deny is disputable.
3. Approved → RMA + return label (Shipping). Status `return_in_transit`.
4. Seller receives + inspects → refund / replace / partial refund / deny.
5. **Refund saga**: ledger reversal (escrow or seller balance → buyer), choose
   destination (original method via gateway, or store credit), restore stock if
   resellable, emit `refund.completed`, notify, adjust seller metrics.
- Refund amount ≤ captured amount for that sub-order (invariant).
- Refunds after payout → clawback from seller's next payout / reserve; if
  impossible, platform absorbs + flags seller.
- Chargebacks: gateway webhook → open dispute, freeze equivalent seller funds,
  Trust & Safety workflow.

## 7. Payment capture timing — decision needed (`22`)

| Option | Pro | Con |
|--------|-----|-----|
| **Capture at order placement** (into escrow) | Simplest ledger; buyer definitely paid; funds secured | Must refund on every cancel; some regulations limit holding pre-ship |
| **Authorize at placement, capture at ship** (per sub-order) | Only charge what ships; fewer refunds; partial-ship friendly | Auth expiry (~7 days) risk; re-auth logic; ledger more complex |

Leaning: **authorize + capture-on-ship per sub-order** for physical goods, with
escrow starting at capture. Revisit with payment provider capabilities.

## 8. Idempotency & concurrency

- `Idempotency-Key` on add-to-cart, session confirm, cancel, refund.
- `order.idempotency_key` unique → double "place order" returns same order.
- Stock decrement uses `UPDATE ... SET on_hand = on_hand - :q WHERE on_hand -
  reserved >= :q` (atomic, no oversell).
- Coupon limits enforced with `SELECT ... FOR UPDATE` or unique partial index on
  `coupon_redemption`.
- Reservation TTL sweeper releases expired holds and frees stock.

## 9. Notifications around orders (see `15`)

Buyer: placed, payment confirmed, each sub-order confirmed/shipped/out-for-
delivery/delivered, cancelled, refund issued, return updates, review prompt.
Seller: new sub-order, cancellation, return request, payout for the order.
Real-time push to open order/tracking pages via Realtime Gateway.

## 10. Invoices & documents

- Per sub-order invoice (seller = merchant of record) as PDF, generated async,
  stored in object storage, linked from order detail.
- Platform receipt for the whole order.
- Credit note on refund.
- Packing slip for seller.

Planned in detail in `46-invoices.md` (2026-12-08): invoice per parcel at the paid moment, credit note per refund, packing slip on demand; no whole-order receipt. Built in `46` INV1–INV3 (order views return `documents` + `documentStatus`; download & packing slip endpoints live).

## 11. Testing focus (see `19`)

- Saga compensation paths (inject failure at each step).
- Oversell race (concurrent last-item purchases).
- Coupon over-redemption race.
- Idempotent double-confirm.
- Partial shipment + partial return + partial refund math.
- Seller suspended mid-order.
- Payment webhook arriving before/after confirm response (out-of-order).

---

## 12. Master Architectural Blueprint & Future Commerce Differentiators Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/GEMINI_FUTURE_COMMERCE_DIFFERENTIATORS_2026_10_28.md` and `plan/38-future-commerce-differentiators.md` represent gaps in the current implementation of Cart, Checkout, and Order fulfillment sagas. These are formally flagged for subsequent implementation phases:

1. **[FLAGGED - Missing Implementation] Central Consolidation Hub / Cross-Docking for Multi-Vendor Orders (Plan 38, Section 3.5)**:
   - *Current State*: Multi-seller orders strictly split into independent sub-orders that ship directly from each seller to the buyer as separate packages on different delivery dates.
   - *Specification*: Regional cross-docking fulfillment option where sellers ship sold items to a central platform sorting hub (`logistics.cross_dock_hub`). Incoming packages are held in staging bins (`logistics.cross_dock_bin`) until all items from the multi-vendor order arrive, packed into a single eco-friendly box, and dispatched as a unified delivery.

2. **[FLAGGED - Missing Implementation] Crowdsourced Group Carts & Split Pay Links (Plan 38, Section 3.1)**:
   - *Current State*: Checkout session requires a single payer/instrument to capture or authorize the entire order balance.
   - *Specification*: Public split-payment link generation (`/pay/split/:id`) for event registries and shared carts. Enables multiple contributors to fund portions directly into an escrow account (`escrow:group_split:{id}`). Triggers the place-order saga automatically upon 100% funding milestone, with automatic refund compensation if the campaign window expires.

3. **[FLAGGED - Missing Implementation] DDP (Delivered Duty Paid) Landed Cost Calculator & Customs Insurance (Plan 38, Section 3.2)**:
   - *Current State*: Tax engine handles domestic sales tax / VAT; international orders do not calculate customs tariffs or cross-border brokerage fees at checkout.
   - *Specification*: Upfront calculation of 100% landed cost (`Base Price + International Freight + Customs Duty + Import VAT + Clearance Fee`) and an optional "Customs Clearance Guarantee" checkbox protecting buyers from surprise duty revisions or customs demurrage charges.

4. **[FLAGGED - Missing Implementation] Neighborhood Community Drop-Point Delivery Destination (Plan 38, Section 3.3)**:
   - *Current State*: Shipping addresses are individual residential or commercial addresses.
   - *Specification*: Selecting a registered local "Community Pickup Point Manager" at checkout to pool neighborhood shipments, waive individual last-mile freight fees, unlock bulk tier pricing, and issue pickup QR passes for manager handoff.

5. **[FLAGGED - Missing Implementation] Instant AI-Verified Trade-In Credit at Checkout (Plan 38, Section 3.4)**:
   - *Current State*: Checkout total reflects product prices, coupons, shipping, and tax; no trade-in tender exists.
   - *Specification*: Interactive device diagnostic and computer-vision appraisal flow in checkout drawer deducting instant credit from total, backed by a contingent credit card pre-authorization hold released upon simultaneous courier exchange.

---

## 13. UI Tests Specification (Shopping Cart Page, Mini-Cart Drawer & PDP Buy Bar)

Verified in `apps/storefront` (port 3000) against `apps/api` Cart module (`/cart/v1`), Postgres 16+ `cart` schema, and Redis 7+.

### Group 1: Desktop & Mobile Cart Core Experience

| # | Scenario | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **1.1** | Empty Cart State (Desktop & Mobile 390px) | Navigate to `/en/cart` without items in cart. | Clean layout renders empty cart icon, localized heading ("Your cart is empty"), message, and primary "Continue shopping" button linking to `/en/search`. Saved items section renders below if saved items exist. | `tmp/storefront/12b/cart-empty-desktop.png`, `tmp/storefront/12b/cart-empty-mobile-390.png` |
| **1.2** | PDP Mobile Sticky Buy Bar (<768px) | View PDP on mobile viewport (<768px) and scroll past buy box. | Bottom sticky bar displays product thumbnail, title, price, and active "Add to Cart" button with >= 44px tap target. Uses `pb-safe` for mobile home indicator padding and stays at `z-30` strictly beneath toast notifications (`z-50`). Shows only when buy box scrolls out of view via `IntersectionObserver`. Hidden on viewport widths >= 768px. | `tmp/storefront/12b/pdp-sticky-buy-bar-390.png` |
| **1.3** | Mini-Cart Drawer on Add to Cart | Click "Add to Cart" on PDP buy box or sticky buy bar. | Slide-over drawer opens showing "Added to Cart" header, item thumbnail, variant details, unit price, updated cart subtotal, "View Cart" navigation link, and Phase 14 checkout button. Drawer only opens on explicit Add to Cart actions. | `tmp/storefront/12b/mini-cart-drawer-desktop.png` |
| **1.4** | Multi-Seller Cart Grouping & Subtotals | Add items from different sellers to cart. | Items are partitioned into distinct seller cards with verified store icon, seller name, individual item lines, and per-seller subtotal line (`Subtotal (N items): $X.XX`). Header cart button badge updates dynamically with active item count. | `tmp/storefront/12b/cart-active-desktop.png`, `tmp/storefront/12b/cart-active-mobile-390.png` |
| **1.5** | Stepper Quantity Controls & Boundary Clamping | Adjust quantity via `[-]` and `[+]` stepper buttons. | Stepper bounds quantity between `minQty` (default 1) and `maxQty` (minimum of `offer.maxQty`, stock, and platform cap 10). Reaching boundary disables buttons. Updates recalculate subtotals optimistically with backend concurrency protection. | `cart-line-item.tsx` verified |
| **1.6** | Price Change Alerts & Was $X Strikethrough | View cart after offer price change. | Price drop shows "Price dropped by $X" badge and renders previous price as "was $X" strikethrough. Price increase renders yellow banner with "Review" action button and row-level "Accept new price" / "Remove" actions; checkout is blocked until accepted. | `tmp/storefront/12b/cart-alerts-and-unavailable.png` |
| **1.7** | Unavailable Items Demotion & Reason Badges | View cart with out-of-stock or paused items. | Items are demoted to a distinct dimmed section beneath active groups with status reason badge. Excluded from subtotals and badge counts. Provides "Save for later" and "Remove" options. | `tmp/storefront/12b/cart-alerts-and-unavailable.png` |
| **1.8** | Soft Deletion with 20s Undo Toast & Dismissal | Click "Remove" on an active cart item. | Item disappears instantly; subtotal, badge count, and checkout readiness update immediately. 20s undo toast appears (rendered via mounted `<Toaster />`). Clicking "Undo" restores the item; staging a second delete dismisses the earlier undo toast. | `tmp/storefront/12b/cart-undo-toast.png` |
| **1.9** | Save for Later & Move to Cart Workflow | Click "Save for later" on active or unavailable item. | Item moves to `cart.saved_item` section (max 100). "Move to Cart" button checks live stock and moves item back into active seller groups. | `saved-for-later-section.tsx` verified |
| **1.10** | Order Summary Sidebar & Phase 14 Checkout Gate | Inspect order summary sidebar as guest and signed-in buyer. | Computes subtotal, tax/shipping notices, and total. Guests see "Sign in to check out" linking to `/login?next=/cart`. Authenticated buyers see disabled button with "Checkout opens soon" text. | `tmp/storefront/12b/cart-active-desktop.png` |

### Group 2: Loading, Error & Network Resiliency Tests

| # | Scenario | Injection / Dev Condition | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|
| **2.1** | Cart Loading Skeleton Geometry Match | Inject delay via `DEV_RESPONSE_DELAY_MS` or network latency. | Layout displays geometry-matched skeleton pulse cards for seller groups, line items, and summary sidebar without layout shifts. | `tmp/storefront/12b/cart-loading-skeleton.png` |
| **2.2** | Synthetic Server 500 Fault | Inject `DEV_FAULT_STATUS=500` on `/cart/v1`. | UI renders localized error state with working "Try again" retry trigger without blank screens or uncaught exceptions. | `tmp/storefront/12b/cart-error-500.png` |
| **2.3** | Offline Disconnection Guidance | DevTools set to Offline mode. | UI detects offline status and displays localized offline connection guidance advising network verification. | `tmp/storefront/12b/cart-offline.png` |
| **2.4** | Pending Delete Flush on Pagehide / Navigation | Trigger delete on cart item, then navigate away or close window. | Pending deletion is immediately transmitted via `fetch(..., { method: 'DELETE', keepalive: true })`, committing the database removal so the item does not reappear upon return. | `use-cart-undo-delete.ts` verified |
| **2.5** | Mutation faults | `x-debug-fault: 500` on `/api/cart/*` (BFF forwards `x-debug-*` outside production). | Localized toast per action; stepper rolls back to the server value; cart stays on screen. | live check (12c) |
| **2.6** | Slow qty save + queued clicks | `x-debug-delay: 2500`; press + repeatedly. | Per-line spinner (`aria-busy`); clicks made while saving are queued and sent after (latest value wins); final qty = last clicked. | live check (12c) |
| **2.7** | Cross-tab conflict | Change qty in another tab, then + here. | 409 → "Cart was updated in another window" toast + refetch. | live check (12c) |
| **2.8** | Live price / stock changes | Raise one price, lower one, zero one stock; reload. | Rise → Accept/Remove row, checkout blocked; drop → "was $X" until acknowledged (not cleared on the next view); stock 0 → Unavailable "out of stock"; one open alert per line+reason even when badge and page revalidate together. | `tmp/storefront/12c/`, `cart.service.integration.test.ts` |

---

## Changelog

- 2026-12-17 — `50` SH3: cash on delivery is off (`several_boxes`) when a seller needs more than one box.
- 2026-12-16 — `50` SH2b: checkout and confirmation say "Arrives in N boxes" for card orders.
- 2026-12-16 — `50` SH2a: the stock hold plans as few boxes as possible per seller (`planBoxes`); boxes are made at placement; `boxCount` per seller in the checkout answer.
- 2026-12-16 — `50` SH1: shipping comes from zones; the cart shows fee and day for the default address; 409 `ZONE_NOT_SERVED` with the fresh session at Place.
- 2026-12-02 — Stripe Checkout Idempotency & Concurrency (`plan/44` S1-fix):
  - Stripe PI idempotency key includes `pmRef` (`${idempotencyKey}:${sellerId}:${totalMinor}:${pmRef}`); Stripe idempotency mismatches return `409 IDEMPOTENCY_CONFLICT`. Storefront resets `idempotencyKey` whenever `createPaymentMethod` mints a new `pm_` on a new Place click while preserving it across that click's 3-D Secure loop and `IDEMPOTENCY_IN_PROGRESS` retries.
  - `placeOrder` serializes payment+order creation per session via Redis lock `checkout:place-session:${sessionId}`, voids all open `checkout_authorization` holds for the session on decline, and only voids PIs created by the current attempt on `SessionAlreadyPlacedError`/`P2002`.
- 2026-12-01 — Promotions step order: deals → spend tiers → codes (`34` CP-D32, Batch C4).
- 2026-12-01 — C5 volume prices set the line price before promotions (`34` section 11).
- 2026-11-30 — Cart & Checkout: `appliedSpendTiers` + `spendTierNudges` on cart/checkout, Step 0a/0b automatic spend tiers before coupon codes, and `409 PROMOTION_CHANGED` handling (`34` section 9, C3).
- 2026-11-27 — Steps 3–4: free-over amount uses items after coupon discounts; free-shipping codes and the total rule (`34` section 8, C2).
- 2026-11-24 — Batch OL-1b admin settings: platform shipping rates managed via /settings/shipping (gated by Permission.SHIPPING_MANAGE) directly govern the flat shipping rate and free-over threshold applied during Step 2 of checkout.
- 2026-11-24 — Section 2 step 3: platform shipping price (`42` OL-1b) replaces per-seller rates.
- 2026-11-24 — Sections 4–7: `42` is the approved order lifecycle; capture timing decided (at pickup by delivery staff).
- 2026-11-19 — Phase 14c (Checkout Resiliency, Concurrency & Fault Sweep):
  - Executed 13-case resiliency sweep covering artificial latency (`x-debug-delay: 3000`), synthetic faults (500/503/429), true offline disconnection (`navigator.onLine === false`), double-click submission prevention, multi-tab session replay, warehouse hold expiration and re-hold, out-of-stock concurrency conflicts, price changes (`TOTAL_CHANGED`), payment decline recovery, silent cookie refresh and login redirect, order confirmation/detail error states, prefers-reduced-motion, and BullMQ hold release sweeper.
  - Verified outcomes with artifacts captured in `tmp/storefront/14c/` at 1440px and 390px viewports.
  - Added automated unit tests in `checkout-components.test.tsx` verifying cases 3, 4, 5, 6, and 10.
  - G2/G3 Polish: marked unbuilt motion items 14.9 and 14.10 as "Planned — Phase 14.5"; removed internal sub-order UUIDs from confirmation and order detail pages in favor of seller name and "Shipment 1 of N".

- 2026-11-19 — Phase 14b (Storefront Checkout UI, Order Confirmation, Order History & Motion):
  - Storefront Checkout BFF (`app/api/`): added silent refresh with `sn_rt`/`sn_at` cookies, RFC-9457 error translation, `x-debug-delay` / `x-debug-fault` proxy forwarding outside production, and strict `no-store` headers for `/api/addresses`, `/api/checkout/sessions`, and `/api/orders`.
  - Checkout Page (`/[locale]/checkout`): 4-step accordion flow with guest sign-in intercept (`/login?next=/checkout`), US address management with react-hook-form + contracts Zod schema and 20-address cap, multi-seller delivery breakdown with handling times and flat shipping calculation, test card payment simulation (Visa Authorized `pm_card_visa`, Card Declined `pm_card_chargeDeclined`, Insufficient Funds `pm_card_insufficientFunds`), 15-minute stock hold reservation with CountdownRing, and idempotent order placement saga. Responsive desktop (left steps, right sticky summary) and mobile 390px (stacked with sticky safe-area bottom bar).
  - Inline Failure States: resilient client error handling for `STOCK_UNAVAILABLE` (line-level callout with link back to cart), `TOTAL_CHANGED` (live update banner with new totals), `PAYMENT_DECLINED` (re-opens Step 3 with message), `PAYMENT_ACTION_REQUIRED` (402 with `actions: [{ sellerId, clientSecret }]` triggers sequential 3-D Secure `handleNextAction` and retries placement with the same `idempotency-key`), `HOLD_EXPIRED` (re-hold trigger), `CART_BLOCKED` (cart redirect), 5xx error alert box, and offline detection. CheckoutSessionView also carries `paymentProvider: 'fake' | 'stripe'` and `placeOrder` accepts `saveCard` (`plan/44` S1).
  - Order Confirmation (`/[locale]/orders/[orderNumber]/confirmation`): server shell + client island loading through BFF (`/api/orders/[orderNumber]`), animated `SuccessCheckBurst` checkmark, Crockford Base32 order number, email delivery banner, per-seller order groups, localized payment summary, and continue shopping / view orders links.
  - Order History (`/[locale]/account/orders` and `/[locale]/account/orders/[orderNumber]`): buyer order history with cursor pagination ("Load more"), empty state, line thumbnails, status badges, and detail timeline view via BFF client islands.
  - Motion & Delight (CODING-RULES G14): integrated `framer-motion` via isolated `@shopnetic/ui/motion` subpath using `LazyMotion` + `domAnimation` (~5 KB initial) behind exported wrappers `MotionButton`, `AnimatedCollapse`, `FadeIn`, `CountdownRing`, and `SuccessCheckBurst`. Added PDP Add to Cart tap spring, success check state, and header cart badge pulse, desktop pointer-fine card hover lift, gallery variant cross-fade, and mobile filter drawer slide from left. Honors `prefers-reduced-motion` everywhere.
  - Verification Polish (F1–F11): restricted order placement strictly to Step 4 with active step summary advancement; refactored order confirmation and detail views to server shells with client islands fetching via BFF route handlers (`/api/orders/[orderNumber]`) to prevent cookie path / token refresh desync; added optional error fields to contracts `apiErrorSchema` and flattened payload reading; enforced >= 44px tap targets on all interactive controls; eliminated unbacked 256-bit SSL claims in favor of neutral secure checkout copy.
  - Enabled "Orders" link in header account dropdown and mobile navigation menu.
  - E1 carry-over resolved: replaced unsafe `as` error cast in `pdp-buy-box.tsx` with `apiErrorSchema.safeParse`.
- 2026-11-19 — Phase 14a Migration & Concurrency Polish (D1–D5 resolution):
  - Database Migration (D1): restored `20261119100000_checkout_and_orders/migration.sql` byte-for-byte to resolve Prisma migration checksum mismatch; encapsulated `address_phone_check` and `stock_reservation_stock_id_fkey` (`ON DELETE RESTRICT`) in an additive, idempotent migration `20261119120000_checkout_constraints`.
  - Multi-Tab Session Placement (D2): multi-tab placement requests for the same session ID with differing idempotency keys detect an already-placed session (both upfront and inside the placement transaction via `SessionAlreadyPlacedError`), void provisional payment authorizations, and return the existing order with 200 replay (`isReplay: true`) preventing false `HOLD_EXPIRED` 409 errors.
  - Redis Lock Waiters (D3): polling loop in `placeOrder` retries acquiring the Redis pending lock (`SET NX`) when the in-flight winner fails and releases the key, continuing placement instead of failing after 4s.
  - Atomic Sweeper CTE (D4): updated `sweepCheckoutHolds` to combine stock reservation status flip (`status = 'released'`) and stock reserved decrement (`reserved = GREATEST(0, reserved - qty)`) in a single atomic PostgreSQL CTE statement, eliminating two-phase leak hazards on worker crash.
  - PDP Add to Cart Refresh (D5): added localized `cart.errors.offerNotFound` toast and `router.refresh()` in PDP buy box when adding a stale or updated offer to cart.
- 2026-11-19 — Phase 14a Verification Polish (C1–C13 resolution):
  - Money & Stock: shared `effectivePriceMinor` helper used across cart, revalidation, and checkout so promotional sale prices are honoured at placement and lines/totals agree (C1); atomic stock commit in place tx with full-coverage assertion preventing oversell races with hold sweeper (C2); atomic CAS hold + reservation insert in a single database transaction (C8); Redis `SET NX` pending lock + poll concurrency control and P2002 conflict handling returning 200 replay (C3, C11).
  - Sub-order & Session grouping: real per-seller `shippingMinor`, `taxMinor`, and `handlingDays = max(offer.handlingDays)` populated in `toCheckoutSessionView` and `SubOrder` records (C4); proportional line tax with remainder allocated to the last line so lines sum to sub-order tax (C10).
  - Safety & Alerts: recheck offer status (`active`, `USD`, not deleted) and seller status (`approved`, not deleted) on hold and place, returning 409 `CART_BLOCKED` with `lineIds` (C5); filter `resolvedAt: null` on blocking cart alerts in `createSession` (C6); buyer account email required in `order.placed` payload without test fallbacks (C9).
  - Database & Configuration: `stock_reservation -> stock` `ON DELETE RESTRICT` foreign key and E.164 phone DB CHECK added (C13); validated env schema for `PAYMENT_PROVIDER`, `TAX_PROVIDER`, `TAX_FAKE_RATE_BPS`, `SHIPPING_DEFAULT_FLAT_MINOR`, and `CHECKOUT_HOLD_TTL_MINUTES`, rejecting `fake` in production (C7); comprehensive integration test coverage for failed tx voiding auths, concurrent same-key place, sale-price orders, and expiring holds (C12).
- 2026-11-19 — Phase 14a (Checkout data model, hold reservation, place order saga & confirmation email):
  - Database schemas: created `orders` (`checkout_session`, `checkout_line`, `order`, `sub_order`, `order_line`, `order_event`, `outbox`), `payment` (`authorization`), `identity.address` (US-only USPS 50+DC validation, phone E.164, default address partial unique index, max 20 per account), `seller.shipping_policy` (flat rate + free over threshold), `inventory.stock_reservation` (CAS stock reservation).
  - API endpoints: `/identity/v1/me/addresses` (CRUD with OCC `expectedUpdatedAt`), `/checkout/v1/sessions` (session reuse, address setting, atomic stock hold across warehouses, idempotent place saga with multi-seller authorizations and atomic compensation rollback, session abandon), `/orders/v1/me/orders` (cursor pagination list + order detail by order number).
  - Order numbers: Crockford Base32 generator `SN-YYMMDD-XXXXXX` excluding ambiguous chars I, L, O, U.
  - Background workers: BullMQ 1-minute `checkout-hold-sweeper` releasing expired stock reservations, `order.placed` domain event consumer delivering transactional order confirmation email via Mailpit.
  - Swappable provider interfaces: `PaymentProvider` (`FakePaymentProvider` with test card simulation and void support), `TaxService` (825 bps half-up rounding), and `ShippingPolicyService` (seller policy lookup with fallback to $5.99).
- 2026-11-18 — Phase 12c (cart resiliency sweep): Group 2.5–2.8. Revalidation fixes: alert creation serialized per line (advisory lock) so parallel views can't open duplicate alerts; one blocking reason per line; offers flipped to `out_of_stock` report out of stock (not paused); the price-drop info alert stays open until acknowledged.
- 2026-11-18 — Phase 12b Verification Polish: resolved findings P1–P14 across storefront cart, mini-cart drawer and PDP buy bar. Mounted `<Toaster />` in storefront layout, corrected saved items parsing with `savedItemsEnvelopeSchema`, synchronized header badge and checkout gating during pending deletions, added IntersectionObserver and product thumbnail to mobile sticky buy bar, enforced >= 44px tap targets across all interactive buttons, implemented mobile sticky bottom checkout bar, removed unbacked buyer protection claim, localized all hardcoded copy and conditions, kept cart visible during offline mode with mutation disabling banner, debounced quantity stepper by 400ms, and added Idempotency-Key on Add to Cart.
- 2026-11-18 — Phase 12b (Storefront Shopping Cart UI, Mini-Cart Drawer & PDP Buy Bar): implemented full storefront cart UI, mini-cart drawer opened on Add to Cart, PDP mobile sticky buy bar, multi-seller cart cards with per-seller subtotals, stepper controls bounded by `minQty`/`maxQty`, price drop "was $X" strikethrough, price increase review and acceptance flow, soft delete with 20s undo and keepalive beacon flush, saved for later management, Phase 14 checkout button gating, and daily cart purge sweeper cron registration.
- 2026-11-18 — Phase 12a (Cart data model + API contracts): established PostgreSQL schema `cart` (`cart`, `cart_item`, `saved_item`, `cart_item_alert`, `outbox`), partial unique indexes for active cart & saved items, target check constraint on alerts, contracts in `@shopnetic/contracts/cart`, 10-line cap (D7), USD-only launch currency (D1), and path migration for `sn_rt` to `/api` with short-lived `sn_at` cookie.

