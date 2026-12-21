# 47 — Returns (RMA), replacements and buyer wallet

Status: SHIPPED 2026-12-14 (RT0–RT5 built and passed on review, test mode). Decisions taken 2026-12-11.
Phase: `21` Phase 2b #1 (first of the eight launch additions, owner order 2026-12-11).
Related: `12-cart-checkout-orders.md` (section 6, the old return sketch; this file wins), `42-order-lifecycle.md` (delivery staff, refused at the door, received back, ledger), `44-stripe-payments.md` (card refunds), `45-payouts.md` (owed money, reserves, statements), `46-invoices.md` (credit notes), `33-tax-and-vat-engine.md` (tax reversals), `34-coupons-and-promotions.md` (points), `35-reviews-qa-disputes.md` (disputes console), `30-reporting-and-analytics.md` (refunds in rollups), `15-realtime-and-notifications.md` (emails, bell).

Shorthand in this file: **RT-D** = owner decision, **RT-P** = Claude's proposal waiting for the owner's OK, **RT-T** = technical decision taken by Claude, **RT0…RT5** = build batches. **Parcel** = what one seller sends for one order (a sub-order). **Return** = one buyer request covering one or more items of one parcel. **Seller-fault reason** = damaged, defective, wrong item, not as described, missing parts. **Changed-mind reason** = no longer needed, ordered by mistake, better price elsewhere. **Wallet** = the buyer's Shopnetic balance (new). **Release** = the escrow release to the seller 7 days after delivery (`42` OL-D16).

## 0. Owner decisions (2026-12-11)

Asked with what Amazon and Daraz do: both pay the seller soon after delivery and take a later return refund back from the seller; Daraz refunds cash-on-delivery orders to its wallet and starts the refund only after the item passes the quality check.

| # | Decision |
| --- | --- |
| RT-D1 | **Return window: 14 days from delivery** (`sub_order.delivered_at`). Config value `RETURN_WINDOW_DAYS=14`. |
| RT-D2 | **Escrow stays 7 days.** A refund after release is taken back from the seller: from the available balance, else it becomes "You owe" and is recovered from the next payout (`45` owed path). |
| RT-D3 | **Return pickup cost depends on the reason.** Changed-mind: the platform return pickup price ($4.99, same config as the outbound price `42` OL-D27) is taken off the refund. Seller-fault: free for the buyer, **the seller is charged** the $4.99. |
| RT-D4 | **Cash-on-delivery refunds go to the buyer wallet**, at once when the refund is made. The buyer can ask to cash the wallet out; an **admin pays it by hand outside the system** and marks it paid. |
| RT-D5 | **Refund after the seller inspects.** Delivery staff bring the item to the seller; the seller accepts or rejects. No answer in 2 days after it reached the seller = accepted automatically. |
| RT-D6 | **No restocking fee.** An accepted return is refunded in full (minus the return pickup on changed-mind, RT-D3). The seller cannot refund less: it is accept (full) or reject. |
| RT-D7 | **Auto-approved.** A request inside the window with a valid reason for a returnable item is approved at once and goes to the delivery pickup pool. No seller approval step. |
| RT-D8 | **Replacement is offered** for seller-fault reasons: the seller sends a new parcel at no charge. |
| RT-D9 | **One replacement per item, then refund.** If the item is out of stock when the buyer asks, replacement is not offered (refund only). A faulty replacement can only be returned for a refund. |
| RT-D10 | **Not returnable for changed-mind: set by admin per category and by the seller per offer.** Seller-fault returns are always allowed. The product page shows the rule. |
| RT-D11 | **Seller rejection can be escalated.** The buyer clicks "Ask Shopnetic to review" within 7 days; it opens a case in the existing disputes console (`35`); staff decide. The item stays with the seller meanwhile. |
| RT-D12 | **A rejected item is sent back to the buyer** by delivery staff at no charge (after staff agree, or when the buyer does not escalate in time). |
| RT-D13 | **Commission on a refunded return: refunded to the seller minus a 20 % admin fee, at most $5.00 per item** (like Amazon's refund administration fee). The cancel and refused-at-the-door paths keep today's full reversal. |

## 1. Claude's proposals (RT-P, owner to confirm or change)

| # | Proposal | Why |
| --- | --- | --- |
| RT-P1 | **Reasons:** seller-fault = damaged, defective / does not work, wrong item, not as described, missing parts; changed-mind = no longer needed, ordered by mistake, found a better price. Free text up to 500 characters. **Photos (1–5) required for seller-fault reasons**, optional otherwise. | The seller and staff need evidence for the reasons that cost the seller. |
| RT-P2 | **Outbound shipping is refunded only when the reason is seller-fault and every item of the parcel is being returned.** Changed-mind never refunds the outbound shipping. | Amazon refunds original shipping on seller error. A partial return still used the delivery. |
| RT-P3 | **Returns and disputes do not overlap.** While an item has an open return, no dispute on that parcel; "damaged / not as described" disputes are replaced by the return flow (the dispute button keeps "item not received" only). Disputes remain the escalation path (RT-D11). | Two ways to claim the same money would double-refund. |
| RT-P4 | **The wallet never expires and stores no bank details.** Cash-out: the buyer asks; admin contacts the buyer by email, pays outside Shopnetic and records only a payment reference and date. | Refunded money is the buyer's money. Bank numbers in our database would add PCI-like risk for a rare manual case. |
| RT-P5 | **Wallet can pay at checkout** (part or all of an order). On a later refund, money goes back the way it came, pro rata: card part to the card, wallet part to the wallet. | Same as Amazon's gift-card balance. Without spending it the wallet is useless. |
| RT-P6 | **Card orders are refunded to the card** (as today). The wallet is only for cash-on-delivery money and wallet-paid parts. | No surprise for card buyers. |
| RT-P7 | **Return pickup by delivery staff, same pool as parcels:** take, up to 3 attempts, collect with a 6-digit return code shown to the buyer, then hand to the seller, who confirms "received". 3 failed attempts = the return is cancelled and the buyer can ask again inside the window. | Mirrors `42` OL-D3/OL-D7/OL-D9 so staff learn nothing new. |
| RT-P8 | **Inspection outcome per item:** accept as resellable (stock back), accept as damaged (no stock back), reject with reason + photos. | The stock rule already exists for "received back" (`42`). |
| RT-P9 | **A replacement is a new zero-price parcel** of the same seller on the same order: stock held when the return is accepted, seller packs it, normal delivery. No invoice (nothing paid), packing slip yes. Out of stock by then = refund instead. | Reuses parcel, delivery and slip code. |
| RT-P10 | **Escalation window 7 days after rejection; staff decision is final.** Staff "refund" = refund as accepted (seller pays as seller-fault); staff "uphold" = item sent back to the buyer (RT-D12). | One clear end to every return. |

## 2. Where we start (built before this phase)

- **Refunds** (`packages/payments/src/operations/refund.ts`): one refund per parcel, whole parcel only (`RefundKind` = `full` or `buyer_refused`), card only (`beginRefund` returns `null` for COD), and **refused after release** (`INVALID_STATE`).
- **Ledger** (`packages/payments/src/ledger`): escrow, seller available, reserve, `seller_receivable` (used by lost chargebacks after release), commission reversal, points liability. No buyer wallet account.
- **Owed money** (`45`): `seller_receivable` + `refreshOwedSince` + recovery from the next payout; "You owe" on `/balance`.
- **Delivery** (`42` OL-4): parcels pool, take, pickup with code, attempts, deliver, return to seller, "received back" (ok / damaged).
- **Tax** (`33`): Stripe Tax transaction at the paid moment; reversals per refund with scope `items` or `all` — no per-line partial reversal.
- **Credit notes** (`46`): one per succeeded refund, `refundId` linked; whole-parcel lines.
- **Points** (`34`): `returnSpentPoints` / `reverseEarnedPoints` on whole-parcel refunds.
- **Disputes** (`35`): card parcels within 7 days of delivery, before release; admin "Grant claim & refund"; COD cases settled by hand.
- **Reports** (`30`): rollups count refunds on the refund day; refunded units per product from whole-parcel refunds.
- **Order lines** (`orders.order_line`) already store per-line price, tax, platform and seller discount, so a per-item refund amount can be computed.

## 3. Worked examples

**A. Card, changed-mind, 1 of 2 items, after release.** Parcel: tee $20.00 + mug $10.00, shipping $4.99, tax 8 % on items ($2.40) and shipping ($0.40), total $37.79, captured at pickup. Delivered Dec 1, released Dec 8. Buyer returns the mug Dec 10 ("no longer needed").

| Step | Money |
| --- | --- |
| Request Dec 10 | Approved at once; pickup task in pool. Buyer sees "Refund $10.80 − $4.99 return pickup = $5.81 after the seller checks it". |
| Seller accepts Dec 12 | Refund $5.81 to card. Ledger: mug $10.00 + tax $0.80 back from the seller side (released → seller available, else receivable), $4.99 to shipping revenue, commission $1.00 reversed minus admin fee $0.20 → seller gets $0.80 back. Tax reversal for the mug line. Credit note for the mug line + the pickup charge line. |

**B. COD, seller-fault (damaged), whole parcel, before release.** Parcel: lamp $40.00, shipping $4.99, tax $3.60 + $0.40 = $48.99 paid in cash. Delivered Dec 1, request Dec 3 with 2 photos, buyer picks "Refund".

| Step | Money |
| --- | --- |
| Seller accepts as damaged Dec 5 | $48.99 (items, tax, outbound shipping: RT-P2) to the buyer wallet. Seller charged $4.99 return pickup. Commission reversed minus admin fee. No stock back. |
| Buyer asks to cash out | Admin pays outside Shopnetic, enters reference "BANK-123" and date → wallet −$48.99. |

**C. Seller-fault, replacement.** Wrong size tee; buyer picks "Replace"; stock is there. Seller confirms received → replacement parcel (price $0) appears in the seller's "To pack" tab; normal delivery. If the replacement is also wrong, the buyer can return it for a refund only (RT-D9).

## 4. Flow

```
request (buyer) ──auto──► approved ──staff take──► pickup_assigned ──collect (code)──► in_transit ──hand to seller──► received
                                         │                                                   │
                                         └─3 failed attempts──► cancelled                    ├─accept──► accepted ──► refunded | replacement_sent
                                                                                             ├─2 days no answer──► accepted (auto)
                                                                                             └─reject──► rejected ──7 days, no escalation──► sending_back ──► closed
                                                                                                             └─escalate──► under_review (dispute) ──► accepted | sending_back
buyer cancels before pickup ──► cancelled
```

Per item (return line) the inspection result is stored; the return's money is one refund (or one wallet credit) when all its lines are decided.

## 5. Technical design (RT-T, taken by Claude)

### 5.1 Data (RT-T1 – RT-T6), expand-only migrations

- **RT-T1** `orders.return_request`: id, return_number (`RT-YYMMDD-XXXXXX`), order_id, sub_order_id, buyer_account_id, seller_id, status (enum from section 4), resolution (`refund` / `replace`), reason_kind (`seller_fault` / `changed_mind`), return_code_hash, pickup fee fields, seller_deadline_at, escalation_deadline_at, dispute_id, refund_id, wallet_entry_id, replacement_sub_order_id, timestamps, `updated_at` guard. Unique: one open return per order line (partial index).
- **RT-T2** `orders.return_line`: return_id, order_line_id, qty, reason, note (500), photos (storage keys, max 5), inspection (`resellable` / `damaged` / `rejected`), inspection_note, inspection_photos. Check: qty ≤ line qty − already returned qty.
- **RT-T3** `orders.return_event`: append-only timeline (like `order_event`).
- **RT-T4** Returnable flags: `catalog.category.changed_mind_returnable` (nullable, inherits down the `ltree` path; root default true) and `inventory.offer.changed_mind_returnable` (default true). Effective = category AND offer. Snapshot on the order line at placement (`order_line.changed_mind_returnable`), so later edits do not change old orders.
- **RT-T5** Refunds: `payment.refund` gains `return_id` (nullable) and `amount breakdown` columns (items, item tax, shipping, shipping tax, pickup fee, wallet part); `reason` adds `return`. Several succeeded refunds per parcel allowed; the invariant becomes "sum of refunds ≤ captured".
- **RT-T6** Wallet: `payment.wallet_entry` (append-only: buyer_account_id, kind `credit_refund` / `spend` / `spend_reversal` / `cashout`, amount, ref, created_by) and ledger account `buyer_wallet` (platform liability, one account per buyer: `buyer_wallet:<accountId>`). `payment.wallet_cashout_request` (status `requested` / `paid` / `cancelled`, reference, paid_at, admin id). `sub_order.wallet_paid_minor` (checkout tender, like `points_discount_minor` but not a discount: tax is unchanged). Platform ledger accounts `wallet_reserved` (liability: wallet money of placed parcels before their paid moment) and `wallet_cashout_clearing` (asset: cash-outs paid by hand outside Shopnetic), added in RT4.

### 5.2 Money (RT-T7 – RT-T13)

- **RT-T7** `returnRefundAmounts(parcel, lines, reasonKind, isWholeParcel)` in `@shopnetic/payments` ledger amounts: per line = line total − its platform and seller discounts + its tax (with Stripe Tax the line's own tax, i.e. `order_line.tax_minor` minus its shipping-tax share; without, the parcel's item tax split by net amount: `returnLineItemTaxes`); outbound shipping + shipping tax only per RT-P2; minus the pickup fee on changed-mind (never below 0). Pure function, unit tested with the section 3 examples.
- **RT-T8** `requestReturnRefund` (new operation next to `refund.ts`): card part → provider refund (partial amount, Stripe), wallet part → wallet credit; COD → wallet credit for the whole amount. Same 3-step pattern (prepare in tx, provider call, record) and the settle sweeper retries.
- **RT-T9** Journals: before release → from escrow as today; after release → debit seller available up to its balance, the rest to `seller_receivable` + `refreshOwedSince` (same as lost chargeback after release). Seller-fault pickup fee: seller side → `shipping_revenue`. Commission: reversal minus admin fee (`min(20 % of the line's commission, $5.00 × qty)`) → admin fee stays in `commission_revenue`.
- **RT-T10** Tax: Stripe Tax reversal in `mode: partial` with the returned line items (and shipping when refunded); `tax-record` reversal source gains `scope: 'lines'` with the lines. TX probe in RT0 first.
- **RT-T11** Points: points spent on the parcel returned pro rata to the refunded items; earned points reversed pro rata.
- **RT-T12** Credit note (`46`): one per return refund, with only the returned lines, the refunded shipping, and the pickup fee as a negative line. Wallet refunds show "Refunded to Shopnetic wallet".
- **RT-T13** Reports (`30`): rollups take refunded items and units from `return_line` / refund breakdown (not "whole parcel"); refunds after release land on the refund day as today.

### 5.3 Flows and jobs (RT-T14 – RT-T19)

- **RT-T14** Request: storefront order page "Return or replace items" on delivered parcels inside the window. Server checks window, returnable flags, already-returned qty, open dispute, replacement stock (RT-D9). 409 `RETURN_NOT_ALLOWED` with `reason` (`window_closed`, `not_returnable`, `already_returned`, `dispute_open`, `not_delivered`).
- **RT-T15** Delivery: return pickups appear in the delivery pool as their own task type (`/delivery/v1/returns` next to parcels): take, attempt failed (3), collect with the buyer's return code, hand to seller (seller confirms in the seller portal). Send-back trips (RT-D12) use the same task type with direction `to_buyer`.
- **RT-T16** Sweeper (`return-sweeper`, every 15 min): auto-accept 2 days after `received` (RT-D5), auto-close escalation after 7 days (RT-D11 → send back), cancel after 3 failed attempts.
- **RT-T17** Escalation: "Ask Shopnetic to review" creates a `dispute_case` with `claim_reason = return_rejected` and `return_id`; staff decide in the disputes console; the return follows the decision.
- **RT-T18** Notifications (email + bell, `15`): buyer — approved with code, picked up, refunded (credit note attached), replacement sent, rejected, sent back; seller — return coming (items, reason, photos), reminder at 24 h before auto-accept, escalation decided; admin bell — new escalation, wallet cash-out requested.
- **RT-T19** Permissions: buyer (own orders); seller `seller:returns:manage` (granted to the shop owner now, design note in `21`); delivery `order:deliver`; admin `return:read` (Service Admin, Admin, Super Admin: read the returns console), `return:manage` (Admin, Super Admin: act on returns and escalations) and `wallet:manage` (cash-outs, Admin and Super Admin only). Every staff action audited.

### 5.4 Screens (RT-T20 – RT-T23)

- **RT-T20** Storefront: return form (items + qty, reason, note, photos, refund/replace), return page with status timeline and return code, order page list of returns, wallet page (`/account/wallet`: balance, entries, "Cash out"), wallet at checkout ("Use wallet balance $X"), product page return rule ("14-day returns" / "Returns for faulty items only").
- **RT-T21** Seller portal: Returns tab (Coming / To inspect / Decided), inspection form per item with photos, deadline countdown, replacement parcels shown in Orders with a "Replacement" badge; offer form "Changed-mind returns" switch.
- **RT-T22** Admin: Returns console (filters by status, seller, reason; detail with timeline, photos, money), category "Changed-mind returns" setting, wallet cash-outs list (mark paid with reference), buyer page wallet balance, delivery app return tasks.
- **RT-T23** All copy in `next-intl`; one message per failure mode (`VALIDATION-RULES`); 390 px first for the delivery screens.

### 5.5 Testing rules (RT-T24)

- Money functions unit tested with the section 3 examples; integration tests on a scratch database (never review's DB); workers tests with an exported scratch `DATABASE_URL`.
- Every batch: typecheck, lint, tests clean; UI tests in Chrome on review; loading/error/offline sweep.

### 5.6 Probe results (RT0)

Script: `pnpm --filter @shopnetic/payments stripe:return-probe` (`packages/payments/src/scripts/return-probe.ts`, `stripe-return-probe.ts`, unit tested in `return-probe.test.ts` with a mocked Stripe client). Refuses missing or live keys (`sk_live_`/`rk_live_`) and never prints keys.

| # | Check | Status | Notes |
| --- | --- | --- | --- |
| 1 | Capture $34.99 PaymentIntent ($30.00 + $4.99 shipping) | Passed 2026-12-11 | Captured 3499 |
| 2 | Partial refund #1 ($5.81) + retrieve | Passed | `succeeded` at once |
| 3 | Partial refund #2 ($10.00) + retrieve | Passed | Several partial refunds on one charge work |
| 4 | Over-capture refund ($20.00 > $19.18 remaining) | Passed (refused) | `invalid_request_error` with **no `code`** — RT3 must check the refundable amount left itself before calling Stripe, not rely on an error code |
| 5 | Stripe Tax calculation (2 lines, qty 2 on line 1, + shipping) & record | Passed | Line amount is the whole line (2000 for qty 2, tax 164); shipping tax 42 |
| 6 | Partial Tax reversal of 1 unit of qty-2 line | Passed | −1000 / −82, `quantity: 1`. RT3: per-unit tax = line tax × qty returned / qty, last unit takes the rounding rest |
| 7 | Partial Tax reversal of shipping only | Passed | −499 / −42; a second partial reversal on the same sale works |

Live run on review's sandbox (`sk_test_`), 14 calls, 7.3 s: `tmp/returns/rt0-probe/review-run-2026-12-11.txt`. Result: RT3's money calls work as designed; no design change.

## 6. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one. Size grew from the `21` estimate (4–5) to 6 because of the wallet (RT-D4) and replacements (RT-D8).

| Batch | Contents | Needs |
| --- | --- | --- |
| RT0 | Probe + foundation: Stripe partial refund and Tax partial reversal in review's sandbox (script, results in this file); migrations RT-T1–T6; contracts; permissions; returnable flags in admin category and seller offer forms + line snapshot; product page rule. | — |
| RT1 | Buyer request: return form, checks (RT-T14), return page with code, seller and admin read-only lists, emails and bell for "approved" and "return coming". | RT0 |
| RT2 | Delivery and inspection: return tasks in the delivery app, attempts, collect with code, hand to seller, seller inspection form, auto-accept sweeper, stock back. Money not moved yet (status `accepted` waits). | RT1 |
| RT3 | Money: RT-T7–T13 (partial card refund, after-release recovery, pickup fee, admin fee, tax reversal, points, credit note, reports). Refund email with credit note. | RT2 |
| RT4 | Wallet: COD refunds to wallet, wallet page, wallet at checkout (tender, pro-rata refund back), cash-out request + admin mark paid, buyer page balance. | RT3 |
| RT5 | Replacement, rejection and escalation: replacement parcel, send-back trips, "Ask Shopnetic to review" into disputes, dispute button limited to "not received" (RT-P3), admin returns console. Manual tests in `Manual_UI_tests.txt`. | RT4 |

Gemini (agy) builds each batch from the briefs in `tmp/agy-returns/` (shared rules `RULES.md`, then `RT0.md` … `RT5.md`; owner, 2026-12-11). Claude verifies each batch on review before the next one is sent. The briefs treat RT-P1–RT-P10 as accepted.

### RT0 as built (2026-12-11)

- **Probe (`packages/payments`)**: `return-probe.ts`, `stripe-return-probe.ts`, `return-probe.test.ts`, and `stripe:return-probe` script. Key check refuses missing/live keys; mocked provider tests pass. Live sandbox run passed on review 2026-12-11 (section 5.6).
- **Migrations (`packages/db`)**: `20261227100000_returns_rt0_tables` (`orders.return_request`, `orders.return_line` with `qty > 0` CHECK and partial unique index `return_line_one_open_per_order_line_idx WHERE is_open = true`, `orders.return_event`, `payment.wallet_entry`, `payment.wallet_cashout_request`, `orders.sub_order.wallet_paid_minor`), `20261227100100_returns_rt0_refund_breakdown` (`payment.refund.return_id` + breakdown columns), `20261227100200_returns_rt0_returnable_flags` (`catalog.category.changed_mind_returnable`, `inventory.offer.changed_mind_returnable`, `orders.order_line.changed_mind_returnable`), `20261227100300_returns_rt0_dispute_enum` (`return_rejected` on `review.DisputeClaimReason`).
- **Return number & returnable rule (`apps/api`)**: `generateReturnNumber` (`RT-YYMMDD-XXXXXX` in `orders/return-number.ts`), `changedMindReturnable` & `resolveCategoryChangedMindReturnable` (`catalog/returnable.ts`), `RETURN_WINDOW_DAYS=14` in `config/env.ts` and `.env.example`, wired into `CategoryService`, `OfferService`, `StorefrontService`, and `CheckoutService` (`orderLine` snapshot at placement).
- **Permissions (`packages/auth`)**: `seller:returns:manage` (Seller), `return:read` (Service Admin, Admin, Super Admin), `return:manage` (Admin, Super Admin), `wallet:manage` (Admin, Super Admin).
- **Contracts (`packages/contracts`)**: `src/returns.ts` (enums, `createReturnRequestSchema` with 1–5 photo validation for seller-fault and <=500 char note, buyer/seller/admin views, `RETURN_NOT_ALLOWED`, wallet & refund breakdown schemas) plus `changedMindReturnable` / `returnWindowDays` on category, offer, order-line, and storefront PDP schemas.
- **UI (`apps/admin`, `apps/seller`, `apps/storefront`)**: Admin category form "Changed-mind returns" select (Inherit / Allowed / Not allowed with inherited value); Seller offer form "Accept changed-mind returns" switch; Storefront PDP buy box return rule line (`14-day returns` / `Returns for faulty items only`), all with `next-intl` copy.

### RT1 as built (2026-12-11)

- **Preview math (`packages/payments`)**: `returnRefundPreview` (`src/ledger/return-amounts.ts`) computing pro-rata item/tax refund, `isWholeParcel` outbound shipping + shipping tax refund (seller-fault only), `$4.99` (`499` minor) pickup fee (changed-mind only, clamped to total), and wallet-first split (`return-amounts.test.ts`: Example A `$5.81`, Example B `$48.99`).
- **Contracts & Events (`packages/contracts`, `packages/events`)**: `createReturnBodySchema`, `returnPreviewRequestSchema`, `parcelReturnSummarySchema`, `sellerReturnListItemSchema`, `adminReturnListItemSchema`; `ErrorCode.RETURN_NOT_ALLOWED`, `RETURN_NOT_FOUND`, `INVALID_STATE`; `DisputeRefusal` gains `'return_open'`; parcel views (`buyer`, `seller`, `admin`) include `returns[]` plus `canReturn` and `returnWindowEndsAt` for buyers; notification types/events/templates `buyer.return_approved` & `seller.return_coming`; `DomainEvent.RETURN_REQUESTED` & `RETURN_CANCELLED`.
- **Backend API (`apps/api`)**:
  - `ReturnsService`, `BuyerReturnsController` (`POST /orders/v1/orders/:orderNumber/parcels/:subOrderId/returns/preview`, `POST .../returns`, `GET /orders/v1/returns/:returnNumber`, `POST .../cancel`), `SellerReturnsController` (`GET /seller/v1/returns`, `GET /seller/v1/returns/:returnNumber`), `AdminReturnsController` (`GET /admin/v1/returns`, `GET /admin/v1/returns/:returnNumber` guarded by `Permission.RETURN_READ`).
  - `dispute-window.ts` & `reports-disputes.service.ts`: refuses disputes with `'return_open'` when parcel has an open return (`RT-P3`).
  - `reviews.controller.ts` & `reviews.service.ts`: `purpose: 'review' | 'return'` on upload URL creation (`returns/` key prefix).
- **Notifications (`apps/workers`)**: `order-dispatch.ts` & `order-notifications.ts` dispatch `buyer.return_approved` and `seller.return_coming` (in-app + email) on `DomainEvent.RETURN_REQUESTED`.
- **UI & BFF (`apps/storefront`, `apps/seller`, `apps/admin`)**:
  - Storefront: "Return or replace items" action & open-returns list on delivered parcels, `ReturnRequestForm` (qty/reason/note/photo upload, refund preview, replacement stock/reason gating), `ReturnDetailView` (`/account/returns/[returnNumber]`) with timeline, 6-digit pickup code, and cancel-before-pickup, plus BFF routes.
  - Seller: read-only `Returns` section on parcel detail and `/returns` (`Coming` / `All` tabs, nav link).
  - Admin: read-only `Returns` section on parcel detail and `/returns` console (`status` / `sellerId` / `reasonKind` filters, nav link).

### RT3 as built (2026-12-11, Claude)

Built by Claude in main (agy limit reached), from `tmp/agy-returns/RT3.md`.

- **Migration** `20261229100000_returns_rt3_refund_money` (expand-only): `payment.refund` gains `platform_discount_minor`, `points_minor`, `commission_back_minor`, `admin_fee_minor`; `orders.return_line` gains `refund_gross_minor`, `refund_items_minor`, `refund_platform_minor`, `refund_tax_minor`, `refund_commission_minor`, `refund_admin_fee_minor` (set when the line is refunded); `promotion.points_entry.refund_id` with unique `(kind, refund_id)`.
- **Amounts (RT-T7, `packages/payments/src/ledger/return-amounts.ts`)**: `returnRefundAmounts` per line (items after discounts, own item tax, platform discount, commission share and admin fee) and per parcel (outbound shipping + tax only for seller-fault whole parcel, pickup fee off the refund on changed-mind and never below 0, seller-fault pickup charged to the seller, points share). Several returns of one line add up exactly (cumulative floor, `unitsPart`). Admin fee `returnAdminFee` = min(20 %, $5 × qty), never more than the commission.
- **Refund (RT-T8, `packages/payments/src/operations/return-refund.ts`)**: `beginReturnRefund` (inside the accept transaction: seller inspection in `ReturnsService.inspectSellerReturn` and the auto-accept sweeper) and `runRefund` after the commit; key `refund:return:<returnId>:<tryNo>`. Guard: succeeded + pending + this ≤ captured, else `REFUND_EXCEEDS_CAPTURED` (409). A lost answer stays `pending` and the settle sweeper finishes it with the same key. A final refusal leaves the return `accepted` with `refund.status = failed`; admin retries with `POST /admin/v1/returns/:returnNumber/refund` (`return:manage`, audit `returns.refund_retried`, new key, same amount). Success → return `refunded`, refunded lines closed (`is_open = false`). Parcels without a card authorization or capture (COD) are skipped and stay `accepted`; buyer sees "Refund coming to your Shopnetic wallet" until RT4. A whole-parcel refund (cancel, refused at the door, admin) is refused once any return refund exists; whole-parcel reads (buyer order, admin order and deliveries) ignore return refunds.
- **Journals (RT-T9, `journals.ts`)**: `returnRefundJournal` (seller side, tax_payable, shipping_revenue for shipping back / pickup fee, gateway_clearing, promotion_expense, points_liability) and `returnCommissionReversalJournal` (commission back minus admin fee), both `refType 'refund'`. Before release the seller side is escrow and the release sweeper pays only what is left (`escrowTakenByReturns` + `releaseJournalAfterReturns`); after release it is taken from seller available up to the balance, the rest to `seller_receivable`, then `refreshOwedSince` (recovered by the next payout, plan/45).
- **Tax (RT-T10)**: `recordParcelTax` reverses a return refund with `scope: 'lines'`: a partial Stripe Tax reversal of only the returned lines (matched by `reference = order_line id`), plus shipping when it was refunded.
- **Points (RT-T11, `points.ts`)**: spent points come back in the share of the platform discount (`spend_reversed` with `refund_id`, back to their batches); earned points are taken back in the share of refunded items (`earn_reversed` + `points_earn_reversal` journal).
- **Credit note (RT-T12)**: one per return refund, reason `return` ("Returned items"): returned lines, shipping only when refunded, a "Return pickup" line on changed-mind. Email `buyer.return_refunded` (transactional, locked) with the credit note attached, plus the bell.
- **Reports (RT-T13)**: rollups count return refunds on the refund day with refunded units and items from the return lines, the tax part and the commission given back.
- **Labels**: seller `/balance` ("Return RT-… refund", "commission back", pickup fee and admin fee lines with link to `/returns`); statements use the return number as reference; admin `/ledger` refund label with pickup and admin fee. Buyer, seller and admin return pages show the refund state; admin shows the refusal code and a Retry button.
- **Tests**: unit `return-refund-amounts.test.ts` (12); integration `return-refund.integration.test.ts` (15: before/after release, receivable + owed_since, seller-fault, partly rejected, two returns + third 409, unit sums, settle retry, refusal + retry, whole refund blocked, tax lines, credit note, points, rollup, ledger balance), RT2 API test (inspection → refunded), sweeper test (auto-accept → refunded), seller balance and admin retry UI tests. Mutation proofs (a) after-release branch, (b) admin fee, (c) captured guard: each made the right tests fail.
- **Not handled (noted)**: a chargeback after a partial return (tax `all` branch and chargeback journals assume a whole parcel); statements still name the type "Order refund".

### RT4 as built (2026-12-14, Claude)

Built by Claude in main, from `tmp/agy-returns/RT4.md`.

- **Migrations** (expand-only): `20261230100000_returns_rt4_wallet_enums` (owner type `buyer`, journal types `wallet_spend`, `wallet_spend_reversal`, `wallet_cashout`, each `ALTER TYPE` on its own); `20261230100100_returns_rt4_wallet` (accounts `wallet_reserved` and `wallet_cashout_clearing`, unique `(kind, ref_type, ref_id)` on `wallet_entry` so a repeat writes nothing, one open cash-out per buyer (partial unique index), cash-out `cancel_reason` / `cancelled_at`, checkout session `wallet_use` / `wallet_applied_minor`); `20261230100200_returns_rt4_wallet_capture` (the capture amount check now allows 0 only on a capture with no authorization, see "Paid moment" below).
- **Wallet core (`packages/payments/src/wallet/wallet.ts`)**: every entry is signed and matches a journal on `buyer_wallet:<accountId>`; advisory lock `wallet:<accountId>` for every change. Spendable = balance − open cash-out.
- **Checkout (RT-P5)**: row "Use wallet balance ($X)" after points (`PUT /checkout/v1/sessions/:id/wallet`). The wallet pays after points, up to the total. `allocateWallet` gives each parcel a share by cumulative floor (`sub_order.wallet_paid_minor`); the card holds only `total − wallet` per parcel. At placement a `spend` entry and journal `buyer_wallet → wallet_reserved`; at the paid moment `wallet_reserved → escrow` inside the sale journal; a cancel before the paid moment gives it back (`spend_reversal`, also from `requestVoid`). COD + wallet: the door takes only the rest. A wallet that covers the whole order needs no card (`PAYMENT_METHOD_REQUIRED` 422 when it does not).
- **Deviation from the brief: no wallet hold during the 15-minute stock hold.** The balance is checked again under the wallet lock at placement; if it changed (spent elsewhere, or a cash-out was asked) placement answers 409 `WALLET_CHANGED` and nothing is spent (same pattern as points, plan/34). So "an expired hold releases the wallet" has nothing to release; the test checks that the balance stays whole.
- **Paid moment of a wallet-only card parcel**: no authorization, so pickup writes a capture of 0 with no authorization (`idempotency_key wallet-capture:<subOrderId>`) and emits `payment.captured` with `walletMinor`. Invoices, tax records, report rollups, escrow release and the order documents list find it like any card parcel. Stripe reconciliation only reads captures of Stripe authorizations, so it never asks Stripe about it.
- **Refunds back the way they came (RT-P5)**: card + wallet parcels refund pro rata, `walletShareUpTo(cumulative, walletPaid, total)` (cumulative floor, so several refunds add up exactly); the provider gets `amount − walletPart`, the wallet gets the rest (`refund.wallet_part_minor`). COD and wallet-only parcels refund wholly to the wallet at once. Return refunds (RT3) use the same split.
- **COD returns**: refunded to the wallet at accept. The return sweeper's new step 3 catches up returns left `accepted` with no refund by RT3 (50 per run, oldest first).
- **Cash-out (RT-P4)**: buyer asks for the whole balance or any amount ≥ $1.00 (`POST /payment/v1/me/wallet/cashouts`, 5 per minute), no bank fields; admin bell in room `queue:wallet` (`wallet:manage`). Admin `POST /admin/v1/wallet/cashouts/:id/paid` (reference ≤ 100, day ≤ today UTC, `expectedUpdatedAt`) → `cashout` entry + journal `buyer_wallet → wallet_cashout_clearing`, buyer gets in-app + email (`buyer.wallet_cashout_paid`). Cancel needs a reason (≤ 500), balance untouched (`buyer.wallet_cashout_cancelled`). Mark paid is refused when the balance is now lower (`WALLET_CASHOUT_OVER_BALANCE`). All audited (`wallet.cashout_requested` / `_paid` / `_cancelled`).
- **Refund wording**: `buyer.payment_refunded` and `buyer.return_refunded` gain case keys `.wallet` and `.split`; credit notes and invoices print "Paid with Shopnetic wallet" / "Refunded to Shopnetic wallet".
- **Anonymize and deletion**: refused while the wallet has a balance or an open cash-out (blocker `wallet_not_settled`; self-serve 409 `WALLET_NOT_SETTLED` "Pay out or settle the wallet first").
- **Screens**: storefront `/account/wallet` (balance, history with order and return links, cash-out form and status), checkout wallet row with "Paid with wallet" / "Left to pay"; admin Payments → Wallet cash-outs (tabs, deep link `?target=`, Mark paid and Cancel dialogs), buyer page wallet card (link to the cash-out for `wallet:manage` only).
- **Wallet part shown everywhere (RT4-fix, 2026-12-14, after the review check)**: the order view carries `walletPaidMinor` per parcel and for the order, and `refund.walletMinor` (contracts `orders.ts`; `ORDER_PLACED` payload gains `walletPaidMinor` per order and per parcel). Order page and confirmation page: method "Shopnetic wallet" / "Card and Shopnetic wallet" / "Cash on delivery and Shopnetic wallet", rows "Paid with wallet −$X" and "Paid by card" / "To pay in cash" (`order-wallet-rows.tsx`). Cancelled parcel note: card release only for `total − wallet`, plus "The $X paid from your Shopnetic wallet went back to your wallet"; refund notes name both parts. Cancel dialog and toast name the wallet part. COD "have exactly" and the confirmation email's per-parcel cash lines use `total − wallet`. Cancel email case keys `buyer.order_cancelled.<who>_card.wallet` / `_cash.wallet` (`cancelMoney` in `order-notices.ts`; new seeded templates, the fallback text says the same where the seed has not run). Confirmation email lines "Paid with Shopnetic wallet" and "Paid by card" / "To pay in cash". Invoice and credit note: a split payment prints the card or cash part with its amount (`payment.partAmount`). Checkout: `WALLET_CHANGED` banner has no old/new total and scrolls into view; saved cards and the card field are hidden when the wallet pays everything (field stays mounted). Admin cash-outs: the bell re-sends each live alert as a window event (`apps/admin/src/lib/staff-alert-event.ts`); the list reloads quietly on `wallet.cashout_requested` (a failed quiet reload keeps the list).
- **Tests**: payments unit `wallet.test.ts` (allocation and pro-rata sums); integration `wallet.integration.test.ts` (15: reserve, part wallet capture, full-total hold refused, cancel, pro-rata refund, refused at the door, wallet-only with paid moment + invoice/tax candidates, COD + wallet, COD return, return after release, cash-out paid/limits/cancel/stale/over balance, anonymize blocker); API `wallet.integration.test.ts` (7: hold = total − wallet, wallet pays all with no hold, card needed, no wallet hold on the stock hold, `WALLET_CHANGED`, cash-out → paid → 0 with outbox and audit, deletion refused) and `wallet.controller.http.test.ts` (5: Service Admin 403, body rules, buyer only); workers `wallet-dispatch.test.ts`; storefront wallet page, cash-out form, checkout row and checkout flow (wallet pays all → no Stripe call; part wallet → Stripe amount = total − wallet); admin cash-outs view and buyer wallet card. Mutation proofs: (a) hold the full total, (b) refund the wallet part to the card, (c) let a cash-out pass the balance: each made the right tests fail.

### RT5 as built (2026-12-14, Claude)

Built by Claude in main, from `tmp/agy-returns/RT5.md`.

- **Migrations** (expand-only): `20261231100000_returns_rt5_replacement` adds `sub_order.replacement_of_return_id` (unique), `order_line.replacement_of_line_id`, `return_request.send_back_picked_up_at` (+ index `(status, assigned_to)`), `return_attempt.to_buyer`, `dispute_case.return_id` (unique) and `return_line.refund_id` (backfilled from `return_request.refund_id` where the line was paid). `20261231100100_returns_rt5_rejection_emails` rewrites the two seeded rejection emails only when unedited (they now name the last day to ask for a review, `{{escalationDeadline}}`).
- **Replacement (RT-D8, RT-P9)**: `settleAcceptedReturn` (payments) runs wherever a return becomes `accepted` (seller inspection, auto-accept sweeper, admin force accept). A `replace` return makes a $0 parcel on the same order and seller (`status confirmed`, lines copied with the accepted qty, `replacement_of_line_id`, changed-mind returns off), takes the units now (stock locked, `on_hand` down, committed reservations under `session_id = return id`), moves the return to `replacement_sent` and writes `return.replacement_sent`. Not enough free stock at that moment → event `return.replacement_unavailable`, refund instead, the buyer is told. Every place that gives committed stock back uses `stockSessionOf(parcel)` (return id for a replacement, checkout session otherwise).
- **The $0 parcel moves no money**: pickup only marks it picked up (no capture, no paid moment, so no invoice, tax record, commission or escrow; the escrow release sweeper skips it); cash collection, void and parcel refunds are no-ops for it; the driver collects no cash (`cashMinor` null). It gets a parcel code, packing slip and delivery code like any parcel. Badge "Replacement" for buyer, seller, admin orders and delivery cards (`replacementOfReturnNumber`).
- **Returning a replacement (RT-D9)**: refund only. The money comes from the original paid line (`moneyParcelOf`: the refund row's `sub_order_id` is the original parcel, prices from the original line); quantities already returned are counted across the original and the replacement lines; replaced lines are never refunded later. A return of a replacement parcel asking for `replace` is settled as a refund.
- **Rejection → send-back (RT-D12)**: the sweeper's new step 4 moves `rejected` returns past `escalation_deadline_at` (not under review) to `sending_back` (`startSendBack`). The return itself is the trip (`direction: to_buyer`): delivery pool → take → "Collected from seller" (sets `send_back_picked_up_at` and makes the buyer's 6-digit code in the API, which holds the secret-box key) → "Deliver with buyer code" → `closed` (`return.sent_back`). Failed visits are recorded with `return_attempt.to_buyer`; they do not cancel anything (staff reassign or call). The buyer page shows "The rejected items will come back to you" and the code once the items are on board.
- **Escalation (RT-D11, RT-T17)**: buyer "Ask Shopnetic to review" (`POST /orders/v1/returns/:returnNumber/escalate`, message 10–2000, `expectedUpdatedAt`, 10 per hour) until the deadline → dispute case `return_rejected` with `return_id`, status `under_review`, return `under_review`. A repeated request returns the same case. No 72 h seller SLA: the case is born `under_review` and the SLA sweeper also skips `return_rejected` explicitly. The buyer cannot withdraw it (only `opened` / `seller_response_pending` can be withdrawn). Admin bell in `queue:disputes`; seller told (`seller.return_escalated`).
- **Staff decision (RT-P10)**: in the disputes console a return case shows the lines with the buyer's reason, note and photos next to the seller's result, note and photos (signed 10-minute links). "Grant refund" → `decideReturnEscalation(refund)`: rejected lines refunded as seller fault (rejected lines become `damaged`, the seller keeps them, no restock); "Deny claim" → send back. Both audited (`dispute.adjudicated`), buyer and seller told (`*.return_escalation_decided.{refund,uphold}`); no dispute email on top. Cash on delivery is no reason to refuse (the refund goes to the wallet).
- **Two refunds on one return**: a partly rejected return is refunded for its accepted lines first; a staff refund later pays the rest with a second refund (`refund:return:<id>:r2:<try>`, no second pickup fee). `return_line.refund_id` says which refund paid each line; `return_request.refund_id` points at the newest; views sum both.
- **Known limits**: after a partial changed-mind refund, a staff refund keeps `reason_kind = changed_mind` and the pickup fee where the first refund put it (only a wholly rejected return becomes seller fault with the seller paying the pickup). There is no separate `buyer.return_rejected` key: the existing `buyer.return_inspected.{rejected,partly_rejected}` cases carry the deadline (`escalationDeadline`). Send-back trip failures are not auto-cancelled. Templates for the new keys reach a database through the seed (upsert, edits kept); until then the dispatch fallback text is sent.
- **Dispute reasons (RT-P3)**: new cases accept only `not_received` (`newDisputeClaimReasonSchema`); the buyer dialog shows "Item not received" and a link "Return or replace items". Older cases keep their reasons.
- **Admin returns console (RT-T22)**: filters status (as words), seller, reason type, from/to day (UTC); detail with status, order link, seller, trip direction and driver state, escalation deadline, case link, replacement link, refunds (amount, wallet part, status) with a link to the seller's escrow in `/ledger?account=escrow:<sellerId>` (new deep link), and the timeline as words. Actions for `return:manage` only (page gate + API): reassign trip (driver list or back to the pool; a send-back can not be freed while the items are on board), cancel before pickup with a reason (3–500), accept as lost for an `in_transit` return with a note (all lines damaged, paid like an inspected return). Audited `returns.cancelled`, `returns.force_accepted`, reassign as before. Service Admin reads only (403 on the actions).
- **Notifications**: `buyer.replacement_sent` (+ `.unavailable`), `buyer.return_sending_back` (skipped when the cause is a staff uphold), `buyer.return_escalation_decided.{refund,uphold}`, `seller.return_escalated`, `seller.return_escalation_decided.{refund,uphold}`; an accepted `replace` return skips the "refund will follow" inspected mail.
- **Tests**: payments `return-rt5.integration.test.ts` (8: $0 parcel with stock under the return and no money, pickup without capture, out of stock → refund, returned replacement refunded from the original line and never replaced again, not escalated → send-back once, staff refund wholly rejected → seller fault + seller pickup, staff refund after partial refund → second refund without fee, uphold → send back and no second decision); API `return-rt5.integration.test.ts` (4: escalation case and repeat, refused after 7 days, send-back trip with code → closed, console cancel / force accept audited and refused at the wrong time), `returns-rt5.http.test.ts` (9: Service Admin 403 on every action, bodies and date filter, buyer-only escalate, delivery-only trip endpoints), disputes integration (+2: only "not received", a return case decided through the return and audited); workers sweeper (+2: auto-accepted replace, send-back after the deadline and not while under review) and SLA (+1); storefront escalate panel (7: countdown, hidden/under review, short message, double click once, 500 keeps the text, offline, 409); seller badge (2); admin console (5: date filters, detail and links, read-only without actions, cancel once, 500 keeps text / offline sends nothing, reassign), disputes return case (1), send-back trip panel (1). Mutation proofs: (a) original prices on the replacement → the $0 test fails; (b) allow a second replacement → the RT-D9 test fails; (c) apply the 72 h SLA to return cases → the SLA test fails.

- **Review fixes (2026-12-14, after 045b8398)**:
  - Photo upload (from RT1): the buyer return form and the seller inspection read `storageKey`, but the storage service answers `fileKey`; the form crashed on the first photo. Both now parse the answer with `uploadUrlResponseSchema` (`fileKey`); a bad answer shows the upload error.
  - A replacement parcel that does not reach the buyer: the buyer can no longer cancel it (no button, API 409). Seller or staff cancel, the deadline sweeper, failed attempts and a "not received" dispute all go through `beginVoid` / `requestVoid` / `beginRefund` / `requestRefund`; for a replacement parcel these call `failReplacementParcel`: the return goes back to `accepted` (its `replacement_sent_sub_order_id` cleared so the lines count again), event `return.replacement_failed` (reason `cancelled` or `not_delivered`), and the accepted lines are refunded from the original parcel (wallet at once; a card refund is run at once by the `request*` paths, else by the settle sweeper). Buyer told by `buyer.replacement_sent.failed`.
  - A replacement parcel is delivered with the buyer's code on any order (cash orders too); its picked-up notice is the "delivery code" case with no invoice; the order page says "Replacement at no charge: you have nothing to pay" instead of "please have exactly $0.00 ready". The admin parcel cards no longer add "Cash on delivery" to a replacement.
  - Labels: `return.send_back_assigned` and `return.replacement_failed` events (storefront, admin); a rejected, sent-back, closed or cancelled return without a refund shows no refund estimate; admin return detail says "to the Shopnetic wallet" (or the split) for wallet refunds and no longer shows a raw refund id; ledger journal types `wallet_spend`, `wallet_spend_reversal`, `wallet_cashout` have names (from RT4).
- **Recheck fixes (2026-12-14, after 69932789)**: the fixes above passed on review; the recheck found:
  - The buyer return page showed the refund box only when the buyer chose "refund", so a "replace" return that ended as a refund (replacement failed, out of stock at accept, staff grant) showed no amount. The box now shows whenever a refund exists; the estimate still shows only for refund returns that can still be refunded.
  - A cancelled replacement told the buyer it "could not be delivered". The outbox payload now carries `failReason`; a cancelled one sends the new template `buyer.replacement_sent.cancelled` ("was cancelled"); `buyer.replacement_sent.failed` stays for not delivered (and for older payloads without a reason). New key, so a plain `db:seed` adds it; existing templates are never overwritten.
  - The admin return detail shows the "Trip" line only while a driver trip exists (approved, pickup assigned, on its way, sending back).
  - The photo chips in the buyer return form and the seller inspection show the uploaded file's own name, not the stored key (`<time>-<id>-name`).

- **Cash plus wallet at the door (2026-12-14, open since RT4)**: the driver was asked for the full parcel total on a cash-on-delivery parcel partly paid from the wallet, while `collectCash` recorded total − wallet. One rule now, `cashDueMinor` (payments): cash due = parcel total − wallet part, never below 0. The driver view (`cashMinor`) and the deliver check use it. A cash parcel the wallet paid in full takes no cash: no `cashMinor`, `walletPaidAll: true` (no "Cash on delivery" badge in the driver and admin lists), the buyer sees a delivery code and "Paid with your Shopnetic wallet: you have nothing to pay", the "on its way" notice asks for the code, and the driver delivers with the code. Its sale is still posted at delivery by `collectCash` (no cash row).

## 7. UI Tests Specification

Use review with buyer@ (card and COD orders delivered within 14 days), seller@ (Apex), fx-seller-113@, delivery@, admin@, service@. Stripe test cards only.

### Group A — Returnable rules (RT0)

- **A1 (RT0)** Admin sets a category "Changed-mind returns: off" → child categories inherit; product page of an item there says "Returns for faulty items only"; other products say "14-day returns".
- **A2 (RT0)** Seller switches it off on one offer → that offer's product page shows the rule; another seller's offer on the same product is unchanged.
- **A3 (RT0)** An order placed before the change keeps its old rule (snapshot).

### Group B — Buyer request (RT1)

- **B1 (RT1)** Delivered parcel inside 14 days: "Return or replace items"; parcel on its way, older than 14 days, or with an open dispute: no button; an old page that still sends it gets the localized refusal.
- **B2 (RT1)** Form: choose items and quantity, reason, note; seller-fault reason without a photo → message under photos; changed-mind on a non-returnable item → reason not offered.
- **B3 (RT1)** Refund preview: changed-mind shows the $4.99 pickup deduction; seller-fault whole parcel shows the outbound shipping refunded.
- **B4 (RT1)** Replace offered only for seller-fault and when in stock; out of stock → only Refund.
- **B5 (RT1)** Submit → return page with number, timeline and 6-digit return code; email + bell to buyer and seller; a second request for the same item is refused while the first is open.
- **B6 (RT1)** Buyer cancels before pickup → cancelled; can ask again inside the window.
- **B7 (RT1)** Return page sits inside the normal store header and footer; timeline and pickup attempts read as words ("Return requested", "nobody was home"), never raw keys; the return code is on the page and never in the email.

### Group C — Pickup and inspection (RT2)

- **C1 (RT2)** delivery@ sees the return in the pool; take, attempt failed with reason (3 → cancelled, buyer told).
- **C2 (RT2)** Collect needs the buyer's code; wrong code refused; hand to seller → seller "To inspect" with photos and a 2-day countdown.
- **C3 (RT2)** Seller inspects per item: resellable (stock +qty), damaged (stock unchanged), reject (reason + photo required).
- **C4 (RT2)** No answer for 2 days → accepted automatically, seller reminder 24 h before.
- **C5 (RT2)** Pool card shows only the buyer's city and state; name, street and phone appear only after "Take return" and disappear after pickup.
- **C6 (RT2)** "Could not collect" twice within the attempt gap → second is refused with "less than {hours} hours ago", the return is not cancelled early.
- **C7 (RT2)** Seller `/returns` tabs load (Coming, To inspect, Decided, All); reasons, statuses and results read as words in seller, admin and delivery screens.

### Group D — Money (RT3)

- D1 Example A from section 3: card refund $5.81, credit note lines, seller balance and admin `/ledger` entries, commission admin fee $0.20.
- D2 Return after release → seller `/balance` shows less available or "You owe"; next payout recovers it.
- D3 Seller-fault → $4.99 charged to the seller; buyer refund has no deduction.
- D4 Tax: Stripe Tax shows a partial reversal for the returned line only; admin order page tax refunded equals it.
- D5 Points: an order part-paid with points gets the right points back.
- D6 Reports: refunded units and refunds on the refund day in seller and admin reports.
- D7 Two returns of one parcel each refund their own lines; a whole-parcel refund is then refused.
- D8 Refund refused by the card → admin return page shows "refused" with the code; Retry refunds once (button disabled while running); buyer gets the refund email with the credit note.
- D9 COD parcel return accepted → refunded to the wallet at once since RT4 (see E1; before RT4 it stayed accepted with "Refund coming to your Shopnetic wallet").

### Group E — Wallet (RT4)

- E1 COD return accepted → wallet credit at once; wallet page entry with a link to the return; credit note says "Refunded to Shopnetic wallet"; refund email says "to your Shopnetic wallet".
- E2 Checkout with wallet balance: turn on "Use wallet balance ($X)" → "Paid with wallet" and "Left to pay" in the summary; Stripe asks only for the rest; invoice shows both; a later return refunds pro rata (email names both parts).
- E3 Wallet pays the whole order: payment step says no card is needed, Place works without a card; the parcel gets an invoice after pickup.
- E4 Balance changed in another tab (cash-out asked) before Place → "your wallet balance changed" message, nothing spent.
- E5 Cancel a part-wallet order before pickup → card hold voided, wallet part back ("Given back").
- E6 Cash-out: buyer asks for the whole balance or another amount (under $1.00, over the balance and "12.345" refused) → status line, form hidden; admin bell rings; admin marks paid with reference and day (future day refused) → wallet 0, buyer email + bell; cancel with reason → buyer sees the reason, balance unchanged.
- E8 Wallet part on the order (RT4-fix): order page and confirmation page show "Card and Shopnetic wallet", "Paid with wallet −$X" and "Paid by card $Y" (wallet-only: "Shopnetic wallet", no card row); confirmation email has the same lines. Cancel a part-wallet parcel → dialog and note say the card is not charged for the rest only and the wallet part went back; wallet-only parcel → no card words at all; cancel email the same. Return of a part-wallet parcel → note names the card part and the wallet part. Invoice of a part-wallet parcel prints "Card … $Y" above "Paid with Shopnetic wallet $X".
- E9 Checkout (RT4-fix): wallet pays all → no saved cards and no card field, only "No card is needed"; `WALLET_CHANGED` → banner in view, no old/new total. Admin cash-outs Open tab open while a buyer asks → the row appears without reload.
- E10 (fix) COD order partly paid from the wallet ($10.00 of $27.04): driver card says "Cash $17.04", paying $27.04 is refused, $17.04 delivers; the driver's open cash grows by $17.04; buyer order page "please have exactly $17.04 ready".
- E11 (fix) COD order the wallet pays in full: no "Cash on delivery" badge in the driver and admin lists; the buyer order page says "Paid with your Shopnetic wallet: you have nothing to pay" with the delivery code after pickup; the driver delivers with that code (no cash asked); after delivery "Paid with your Shopnetic wallet."; driver's open cash unchanged.
- E7 Admin buyer page shows the wallet balance, open cash-out (link for Admin only) and entries; anonymize refused with a balance; buyer self-delete refused with "Pay out or settle the wallet first".

### Group F — Replacement, rejection, escalation (RT5)

- F1 Example C: replacement parcel in seller "To pack" with a badge, $0, packing slip, normal delivery; a second replacement for the same item is not offered.
- F2 Seller rejects → buyer sees reason and photos, "Ask Shopnetic to review" for 7 days; no escalation → send-back task; item delivered back to the buyer.
- F3 Escalation → case in the disputes console; staff "Refund" → refund as seller-fault; staff "Uphold" → send back.
- F4 Dispute button on a delivered parcel offers only "Item not received".
- F5 (RT5) Replacement out of stock at accept → return page "Refunded", buyer email "refund instead of a replacement"; no replacement parcel.
- F6 (RT5) Replacement parcel: buyer order page and admin order page show "Replacement"; delivery card "Replacement · no cash" (no "Cash on delivery" badge); on a cash order too the buyer sees the delivery code and "Replacement at no charge: you have nothing to pay", and no Cancel button; driver delivers with the code, no cash asked; no invoice in the order documents.
- F6b (RT5 review fix) Seller cancels a replacement parcel (or 3 failed attempts) -> the return shows "Replacement not delivered: refunded instead", Refunded, and the refund box with the amount and where it went ("We added $… to your Shopnetic wallet" on cash orders); buyer bell/email "refund instead of a replacement": "was cancelled" after a cancel, "could not be delivered" after failed attempts. Admin detail has no "Trip" line once refunded.
- F5b (review fix) Return form: add a photo -> its own file name shows (e.g. damage.jpg), no crash; seller inspection reject with a photo works and shows the photo's own name.
- F7 (RT5) Return the replacement item → only Refund offered; refund equals the original paid line; the credit note is on the original parcel.
- F8 (RT5) Escalate form: "N days left" (hours on the last day), message under 10 characters refused, Send → "Under review" box; the seller gets the "sent for review" email; the admin bell rings in Disputes.
- F9 (RT5) Disputes console return case: both columns (buyer / seller inspection) with notes and photo links that open; Grant refund → return Refunded (second refund on a partly rejected return); Deny claim → Sending back.
- F10 (RT5) Send-back trip in the delivery app: "Send back" badge, from seller to buyer; take → Collected from seller → buyer page shows the code → Deliver with buyer code (wrong code refused) → return Closed.
- F11 (RT5) Admin returns console: From/To filters; detail shows refunds, "Seller escrow in the ledger" opens `/ledger` with the account filled; Cancel return (before pickup) and Accept as lost (in transit) with text, Reassign trip with the driver list; each leaves an audit row.

### Group G — Permissions and audit

- G1 Seller sees only its own returns; another seller's return id → 404.
- G3 (RT5) service@ opens the returns console: no "Staff actions" box; a crafted request gets 403.
- G2 service@ can read the returns console and the buyer wallet card but has no Wallet cash-outs nav item, gets 403 on the cash-out API and no wallet bell room; every staff action has an audit row.

### Group H — Loading, Error & Network Resiliency

- H1 Slow API → skeletons on the return page, seller Returns tab, admin console, wallet page and admin cash-outs (tab change shows the skeleton, no stale rows); wallet switch at checkout disabled while saving.
- H2 500 / malformed → localized message with Try again; forms keep the typed text and chosen photos.
- H3 Offline → offline message on submit, collect, inspect and cash-out; double click → one request.
- H4 Two tabs: seller inspects in both → second gets the conflict message (`updated_at` guard).
- H5 390 px: delivery return task and buyer return form usable, 44 px buttons, no sideways scroll.

## 8. Feature index rows

`FEATURE-INDEX`: "Cancellations, returns/refunds (RMA)" (Phase 2b #1) covers the whole phase, including the buyer wallet (store credit + cash-out), replacements and returnable flags (category + offer); no separate rows were added. Shipped 2026-12-14.

## 9. Not in this phase

Carrier return labels and drop-off points; restocking fees; partial-amount refunds chosen by the seller; seller return policies text (seller depth `21` #7); return-rate metrics and enforcement (seller depth); messaging threads on a return (messaging `21` #2 links them later); fraud rules on return abuse (fraud `21` #8); wallet top-ups, gift cards, automatic bank payouts to buyers; returns of digital goods (`21` #5).

## Changelog

- 2026-12-21 — Notice dates fixed (Claude, passed on review, commit 76d5596e): the buyer's "rejected" and "partly accepted" emails no longer repeat the review sentence; the seller's "arrived" and "inspect" notices show the deadline as a date and time in UTC instead of a raw timestamp. Templates unchanged.
- 2026-12-17 — `50` SH3: an item can be returned once its own box arrived; the window starts with the last box. The refund steps are shared with the refund of one box (`applyPartialRefund`).
- 2026-12-11 — Plan written. Owner decisions RT-D1–RT-D13 taken (window 14 days, escrow stays 7 days with recovery, pickup cost by reason, COD to wallet with manual cash-out, refund after inspection with 2-day auto-accept, no restocking fee, auto-approval, replacement once, returnable flags per category and offer, escalation to disputes, rejected items sent back, 20 % commission admin fee max $5). Claude's proposals RT-P1–RT-P10 wait for the owner's OK. Batches RT0–RT5.
- 2026-12-11 — Agy briefs written (`tmp/agy-returns/`); permissions refined: `return:read` for Service Admin, `return:manage` and `wallet:manage` for Admin / Super Admin.
- 2026-12-11 — RT0 built (probe script, expand-only migrations, permissions, contracts, returnable rule & checkout snapshot, admin/seller/storefront UI). Live Stripe probe run pending on review.
- 2026-12-11 — RT1 built (buyer return request/preview/cancel, `returnRefundPreview`, `return_open` dispute refusal, `purpose: 'return'` upload URL, `buyer.return_approved` & `seller.return_coming` notifications, storefront/seller/admin UI). Review pending.
- 2026-12-11 — RT2 built (expand-only migration `20261228100000_returns_rt2_delivery_and_inspection`, delivery `/delivery/v1/returns` endpoints + UI, admin reassign, seller inspection + `returnCommittedStock`, `return-sweeper` 15-min job, pickup/inspection notifications). Review pending.
- 2026-12-11 — RT0–RT2 checked on review (Claude). Fixed in main: seller Returns page called a wrong BFF path (`/api/seller/v1/…`) and never loaded; return code removed from the email and the outbox payload (data migration `20261228100100_returns_code_out_of_email` rewrites the seeded template if unedited); pickup attempts keep the parcel attempt gap (`ATTEMPT_TOO_SOON`); pool pickups show only city/state (`buyerCity`, `buyerState`, `pickupFrom` for the holder); refund preview uses each line's own tax with Stripe Tax (`returnLineItemTaxes`, RT-T7); return pages get the store layout and noindex; raw enum text replaced with labels. UI tests B7, C5–C7 added.
- 2026-12-11 — Fixes rechecked on review: passed (buyer page, email without code, pool city-only, attempt gap, seller list + inspect damaged/reject). Two more small fixes in main: seller `/returns` page now has the sign-in/shop gate and a title like Orders; delivery panel clears an old error after a successful collect. RT0 Stripe probe run live on review: all 7 steps passed (section 5.6).
- 2026-12-11 — RT3 built by Claude in main (section 6 "RT3 as built"): return card refunds at accept, after-release recovery to receivable, pickup and admin fees, partial Stripe Tax reversal, points back, credit note + `buyer.return_refunded` email, report rollups, balance/ledger labels, admin retry. Review pending.
- 2026-12-14 — RT4 built by Claude in main (section 6 "RT4 as built"): wallet core and ledger accounts `wallet_reserved` / `wallet_cashout_clearing`, checkout wallet tender with per-parcel shares, pro-rata refunds back the way they came, COD return refunds to the wallet (+ sweeper catch-up), cash-out request / mark paid / cancel with bell, emails and audit, wallet screens, anonymize/deletion blocker. Deviation: no wallet hold during the stock hold (409 `WALLET_CHANGED` at placement). Wallet-only parcels get a capture of 0 as their paid moment (migration `20261230100200`). UI tests E1–E7. Review pending.
- 2026-12-14 — RT4 checked on review (Claude): money passed (E1–E7). Fixed in main (RT4-fix, section 6 "Wallet part shown everywhere"): cancel note, dialog, toast and email named only the card, order/confirmation page and email had no wallet part, invoice card line had no amount when split, `WALLET_CHANGED` banner showed the same old and new total above the fold, saved cards still listed when the wallet paid all, admin cash-outs list did not refresh on the bell. UI tests E8–E9 added. Review recheck pending.
- 2026-12-14 — RT4-fix rechecked on review (d1664e30): E8 and E9 passed (order and confirmation pages, cancel dialog, toast and notes, confirmation and cancel emails for card + wallet and cash + wallet, split invoice, hidden cards, `WALLET_CHANGED` banner, admin cash-outs live reload with quiet failures). One more small fix in main: a cancelled cash on delivery + wallet parcel also says "You have nothing to pay for it".
- 2026-12-14 — RT5 built by Claude in main (section 6 "RT5 as built"): replacement parcel at $0, send-back trips, escalation into disputes with staff decision, dispute reasons limited to "not received", admin returns console actions, new notifications. UI tests F5–F11, G3 added. Review pending.
- 2026-12-14 — RT5 checked on review (Claude): not passed. Fixed in main (section 6 "Review fixes"): photo upload key (from RT1), replacement parcels that are cancelled or not delivered now refund the return, buyer cannot cancel a replacement, delivery code and "nothing to pay" for replacements on cash orders, missing labels, refund estimate on rejected returns, wallet wording in the admin detail. UI tests F5b, F6b added. Recheck on review after 69932789: fixes passed; 4 more fixes (15ffe143) passed on review 2026-12-14. RT5 passed.
- 2026-12-14 — Fixed the RT4 cash-plus-wallet bug: the driver takes only total − wallet; a cash parcel the wallet paid in full is delivered with the buyer's code. UI tests E10, E11 added. Passed on review (fed0417c) the same day.
- 2026-12-14 — Live on review (Claude): F1 (replacement in To pack, packing slip, no invoice), F5 (out of stock at accept → refunded, "refund instead" email, no parcel), F7 (return of a replacement: $18.45 refund on the original parcel, credit note there), F9 deny (→ sending back; buyer, seller and "sent for review" emails read) passed. Refund box total says "Refund total" once refunded (was "Estimated refund"); API test for the buyer-cancel refusal added. Still open: H1–H5 live (needs review delay/fault flags), 390 px.
- 2026-12-14 — Resiliency live on review (7bbf0a7a, Claude; slow/500/offline answers simulated in the browser, review .env flags untouched): buyer return page (skeleton, 500 + Retry, offline message, recovers), return form and review request (500 and offline keep the text and photo, double click sends once), admin returns list (skeleton on filter change, 500 and offline with Try again, recovers) passed. Fix: the review request and return cancel had the return form's error text ("Could not submit your return request"); each now has its own (`errors.escalateFailed`, `errors.cancelFailed`). 390 px checked in 390 px frames (return pages refunded and rejected with the review box, order page, return form): no sideways scroll, no tiny tap targets.
