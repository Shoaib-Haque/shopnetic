# 50 — Shipping: zones, boxes from several warehouses, partial shipments, carriers

Status: part 1 (SH0 to SH3: zones, boxes, partial shipments, own staff) passed on review 2026-12-17. Open from it: a declined refund of a box (C8) live. SH4–SH6 (carrier) confirmed for launch by the owner 2026-12-17; details in section 4.5a. SH4a and SH4b passed on review 2026-12-18. SH5a (carrier tracking, webhook, jobs, shared delivery helpers, Lost by carrier SH-D7, test script) with SH5a-fix passed on review 2026-12-18; SH5b (order page tracking UI, Admin Labels attentionReason filter & Mark as checked, Lost by carrier UI, carrier notices, manual tests T552–T559) built 2026-12-18 and passed on review 2026-12-21; SH6 (carrier returns) comes next. SH6 (carrier returns) comes next. SH6b (carrier return screens, live return page, costs by zone) passed on review 2026-12-21. **Whole phase Shipped 2026-12-21 (test mode).**
Phase: `21` Phase 2b #4 (after returns `47`, messaging `48` and campaigns `49`).
Related: `42-order-lifecycle.md` (parcels, delivery staff, ledger), `39-shipping-and-delivery-rate-engine.md` (older rate design; where it differs, this file wins), `12-cart-checkout-orders.md` (checkout), `44-stripe-payments.md` (card holds), `45-payouts.md` (escrow release), `46-invoices.md` (packing slips), `47-returns.md` (refund per item, return pickup), `33-tax-and-vat-engine.md`, `34-coupons-and-promotions.md` (free-shipping codes).

Shorthand in this file: **SH-D** = owner decision, **SH-P** = Claude's proposal, accepted 2026-12-16 when the owner started SH0, **SH-T** = technical decision taken by Claude, **SH0…SH6** = build batches. **Seller part** = everything one seller sells in one order (`orders.sub_order`); one card hold, one invoice. **Box** = one physical package of a seller part (`orders.parcel`). Today every seller part has exactly one box. **Zone** = a part of the USA with its own price, delivery time and way of delivery. **Way** = who brings a box: own staff or a carrier.

## 0. Owner decisions (2026-12-16)

| # | Decision |
| --- | --- |
| SH-D1 | **Both ways of delivery:** own delivery staff and a carrier. This changes `42` OL-D3 (own staff only). |
| SH-D2 | **The zone decides the way.** For example own staff nearby, a carrier for the rest of the USA. |
| SH-D3 | **Own staff first (part 1), carrier second (part 2).** Part 1 is usable without part 2. |
| SH-D4 | **No cash on delivery for boxes that go by carrier.** Card and wallet only. |
| SH-D5 | **Carrier returns use a return label** for the buyer instead of a pickup by staff. |
| SH-D6 | **One service that covers several carriers** (such as Shippo or EasyPost), not a direct connection to each carrier. Test mode in this phase. |

## 1. Claude's proposals (SH-P, accepted with the start of SH0, 2026-12-16)

| # | Proposal | Why |
| --- | --- | --- |
| SH-P1 | **Zones and prices belong to Shopnetic, not to sellers.** Admin makes the zones; the buyer's fee stays Shopnetic's income (`42` OL-D17). | Shopnetic delivers, or buys the label. A seller cannot set a price for a service they do not give. |
| SH-P2 | **A zone is a list of states and/or ZIP beginnings** (e.g. `TX`, or `750`–`753`). ZIP wins over state, and everything else falls in the "Rest of USA" zone, which always exists. A zone can be set to "we do not deliver here". | Simple to manage and no gaps. Replaces "whole USA, no limits" (`42` OL-D19), which stays the starting setup. |
| SH-P3 | **Price per zone:** a base fee that covers a first weight, a fee per extra started kg, and an optional "free from $X". One service level, Standard. | Heavy items must not lose money. Express needs its own staffing and can come later. |
| SH-P4 | **The buyer pays shipping once per seller, however many boxes.** | Splitting is our or the seller's choice, so the buyer does not pay for it. Same total as today. |
| SH-P5 | **Boxes are split by warehouse, with as few boxes as possible.** If one warehouse has everything, one box. Otherwise the default warehouse first. | Today one parcel can need pickups at several warehouses. |
| SH-P6 | **The seller can split a box** ("Send the rest later") after confirming and before packing. The later box must be packed within 5 more days, once. | Covers "half is ready now" without open-ended waiting. 5 days is today's longest handling time (`42` OL-D11). |
| SH-P7 | **The card is charged for the whole seller part when its first box leaves.** The buyer is told at checkout and by email. A box that is never sent is refunded by itself. | One hold can be charged only once in our setup. See the note below the table. |
| SH-P8 | **The 7-day escrow starts when the last box is done** (delivered, or refunded). The 14-day return window also counts from the last delivered box; an item can be returned as soon as its own box has arrived. | Protects the buyer, and needs one clock, not several. |
| SH-P9 | **Cash on delivery is offered only when every seller part fits in one box by own staff.** Such a part cannot be split later. | The cash, the sale and the hand-in are booked once per seller part. |
| SH-P10 | **For a carrier box the card is charged when the seller asks for the label,** just before the label is bought. No charge, no label. | **This differs from what was said in chat** (first carrier scan). At the first scan the box is already gone, so a declined card would mean a lost box. |
| SH-P11 | **Shopnetic buys the labels** and books the cost. Sellers pay nothing extra. | Follows SH-P1: whoever keeps the fee pays the transport. |
| SH-P12 | **The buyer pays the zone price, not the live carrier price.** The seller gets the cheapest label that meets the zone's delivery days. Admin reports show fee against cost. | The price at checkout stays stable, and checkout does not depend on an outside service. |
| SH-P13 | **Carrier delivery counts as proof.** No 6-digit code; the carrier's "delivered" marks the box. A box without any scan for 3 days after the label → the seller is reminded; after 7 days → admin list. | Carriers cannot take our code. Changes `42` OL-D6 and OL-D7 for carrier boxes only. |
| SH-P14 | **A delivery date on product page, cart, checkout and order** ("Get it by Thu, Dec 24") from handling days plus the zone's days. | Asked for in the storefront polish list; needs zones. |

Note on SH-P7: Stripe can charge one hold in several steps ("multicapture"), but only for some cards, it must be asked for on each payment, and it does not work with transfers that are tied to a charge ([Stripe docs](https://docs.stripe.com/payments/multicapture)). Building on it would need a second path for every other card, so it is left out.

## 2. Where we start (built before this phase)

- **One box per seller part.** `orders.parcel.sub_order_id` is unique. The box is made when the seller packs. It already holds the code, the driver, the attempts and the proof; but the status (`packed`, `picked_up`, `delivered` …) lives on the seller part.
- **Money is per seller part:** one hold, one capture, one sale journal, one invoice, one Stripe Tax calculation, one escrow release. Refund per item exists since returns (`47` RT3).
- **Stock is already per warehouse.** The checkout hold takes the default warehouse first and then the others, so one line can come from two warehouses. The driver then sees several pickup places for one parcel (`DeliveryParcel` pickup places).
- **One price for the whole USA:** `orders.platform_shipping` (flat fee, free from $X), changed at `/settings/shipping`, saved on the seller part at placement.
- **Weight:** `catalog.variant.weight_g` and `dims` exist but can be empty. Nothing uses them for shipping.
- **`seller.shipping_policy`** is not read any more. It stays unused.
- **Tax ship-from** is the seller's default warehouse, because the quote runs before stock is held.

## 3. Worked examples

**Price (SH-P3).** Zone "Rest of USA": base $7.99 covers 1 kg, $1.50 per extra started kg, free from $75.00. A box content of 3.2 kg has 2.2 kg extra → 3 started kg → $7.99 + $4.50 = **$12.49**. With items of $80.00 the fee is $0 and $12.49 is struck through.

**Two warehouses.** One seller, tax 8.25 %, shipping $4.99. Shirt $25.00 is in Dallas, mug $15.00 is in Reno.

| Moment | What happens | Money |
| --- | --- | --- |
| Order placed | 1 seller part, 2 boxes (Dallas, Reno) | hold $48.70 = items $40.00 + shipping $4.99 + tax $3.71 |
| Dallas box picked up | part is "partly shipped" | card charged $48.70, invoice for $48.70, commission $4.00 |
| Dallas box delivered | shirt can be returned | – |
| a) Reno box delivered | part is "delivered", escrow clock starts | released after 7 days |
| b) Reno box is never sent | mug is refunded, part is "delivered" | refund $16.24 = $15.00 + $1.24 tax; $1.50 commission back to the seller; credit note. Shipping is not refunded, because one box arrived |

## 4. Technical design (SH-T, taken by Claude)

### 4.1 The main choice

- **SH-T1 Money stays on the seller part, delivery moves to the box.** No change to holds, capture amounts, tax, coupons, campaign prices, wallet or invoices. Only the place of the delivery status changes. The other way (one seller part per box) would split all of those and was rejected.

### 4.2 Data, expand-only migrations (dated after `20270113100000`)

- **SH-T2** `shipping` schema, `zone`: name, states (2-letter list), ZIP beginnings (3 to 5 digits), is_rest (exactly one row, cannot be deleted), delivers (yes / no), way (`own_staff` / `carrier`), base_fee_minor, base_weight_g, extra_kg_minor, free_over_minor, days_min, days_max, `updated_at` guard, `archived_at`. A state or a ZIP beginning belongs to one live zone only (checked in the same transaction, under a lock). The migration makes "Rest of USA" from today's `platform_shipping` price with own staff and no weight fee, so **no buyer price changes on the day of release**.
- **SH-T3** `orders.parcel` gains: box_no, warehouse_id, way, status (`waiting` / `packed` / `picked_up` / `delivered` / `returning` / `returned` / `cancelled`), pack_by, packed_at, picked_up_at, delivered_at, returned_at, cancelled_at. The unique key becomes (sub_order_id, box_no). Old rows are filled from their seller part.
- **SH-T4** `orders.parcel_line`: parcel_id, order_line_id, qty, stock_id. Sum over live and finished boxes = line quantity. A deferred database check guards it.
- **SH-T5** `sub_order` gains a snapshot: zone_id, zone_name, way, weight_g, days_min, days_max. Prices are already saved there.
- **As built in SH0** (migrations `20270114100000`, `20270114100100`):
  - The old unique key on `parcel.sub_order_id` **stays until SH2**, beside the new one. So a seller part still has one box and no running code changes.
  - `parcel.status` can be empty, meaning "not followed yet, read the seller part". Nothing writes the new columns before SH2. The fill is a database function, `orders.fill_boxes_from_sub_orders()`. **SH2 calls it again** (orders keep moving until then), makes the waiting boxes of parts that are not packed yet, makes `status` required, and later drops the function.
  - **SH1 copies the price again** from `platform_shipping` into "Rest of USA", because admins can still change the old price until checkout switches.
  - "Rest of USA" starts with 2–5 delivery days; admin can change it in SH1 before any buyer sees it.
  - The default weight (SH-T8) is `platform_shipping.default_weight_g`, 500.
  - The stock row of an old box line is empty when its reservations no longer add up (a returned unit was put back). Such a box, and one filled from two warehouses, names no warehouse.
  - The check `parcel_line_check` runs at commit: no unit of a seller part is in a box, or every unit is in exactly one. It does not stop two splits at the same moment; the lock of SH-T14 does.
- **SH-T6** Part 2: `shipping.carrier_label` (parcel or return, provider, provider_ref unique, carrier, service, tracking_no, tracking_url, cost_minor, status `pending` / `bought` / `voided` / `failed`, file key, idempotency_key) and `shipping.tracking_event` (unique provider event, status, place, happened_at).

### 4.3 Price and zone (SH1)

- **SH-T7** One pure function in `@shopnetic/contracts`: `resolveZone(address, zones)` (longest ZIP beginning, then state, then rest) and `zonePrice(zone, weightG, itemsMinor)`. Used by cart, checkout, placement and the admin preview. No caller has its own rule.
- **SH-T8** Weight = sum of variant weight × quantity for the seller part. A variant without a weight counts as the admin's default weight (500 g at start) and is listed in Catalog health, so sellers fill it in.
- **SH-T9** Free-shipping codes (`34` CP-D16 to CP-D19) work on the zone price. The fee is worked out first and then reduced, as today.
- **SH-T10** Not delivered here: checkout marks the seller part and blocks placement until the buyer changes the address or removes the items (409 `ZONE_NOT_SERVED` with the line ids). Saved orders are never touched by zone edits.
- **SH-T11** Delivery date = today + slowest handling days of the part + zone days. Before an address is known the page uses the buyer's default address, else it shows "Enter your address for a delivery date". No guessing from the IP address. Cached pages load it after the first paint, so the product page stays cacheable.

- **As built in SH1** (migration `20270115100000` copies the platform price into "Rest of USA" once more):
  - API `admin/v1/shipping` (`shipping:manage`): GET; PUT `settings`; POST `zones`; PUT and DELETE `zones/:id`; POST `zones/:id/restore`. Area already used: 409 `ZONE_AREA_TAKEN` naming the area and the zone. Stale save: 409 `CONFLICT`. The old `admin/v1/shipping-price` is removed.
  - Audit: `shipping.zone_created`, `zone_updated`, `zone_archived`, `zone_restored`, `orders.shipping_settings_updated`.
  - `platform_shipping.flat_rate_minor` is now **only the return pickup price** (`47` RT-D3), edited under "Other settings" with the default weight. `free_over_minor` is no longer read. Its column goes with a later clean-up.
  - The date shown is the **last** day (seller handling days + the zone's last day, calendar days, UTC). Orders keep the days of their snapshot; orders placed before SH1 show no date, late, delivered and cancelled parcels neither.
  - Where nothing is delivered the fee is $0 and is never called free. The estimate for the product page is `GET shipping/v1/me/delivery-estimate` (signed in, default address only). If it fails, the page just keeps "Ships within N days".
  - There is no address page in the account yet, so the texts point to checkout; a visitor gets "Sign in for a delivery date".
  - The zone form has no "way" field yet: every zone is own staff until SH4.
  - Missing weights are counted for sellers (dashboard) and admins (seller details) and do not lower the score. Sellers cannot edit a weight themselves yet; admins can, in the variants dialog.

### 4.4 Boxes (SH2, SH3)

- **SH-T12** `planBoxes(lines, stocks)` in one place: (1) one warehouse that has everything, default first; (2) otherwise the default warehouse, then the one that covers most of what is left, ties by id; a warehouse the others can do without is dropped again. A line stays in one box when a chosen warehouse has all of it. Built in SH0, since SH2 in `packages/payments/src/boxes/plan-boxes.ts`, because replacement parcels need it too. It replaces the per-line loop in `holdStock`. Reservations already name the stock row, so boxes follow from the committed reservations at placement.
- **SH-T13** The status of the seller part is worked out from its boxes by one function next to `rollupOrderStatus`, in the same transaction as every box change. All boxes cancelled → `cancelled`; any box picked up → at least `picked_up`; every live box delivered → `delivered` with `delivered_at` of the last one. Today's readers of `sub_order.status` keep working. The buyer, seller and admin views also get the boxes.
- **SH-T14** Lock order: seller part, then its boxes by id, then the authorization. This extends `42` section 5.
- **SH-T15** First pickup: capture runs as today (`requestPickup`) and marks that box. A later pickup on a captured part only marks the box. Two drivers at the same moment: the seller-part lock decides who captures; the other waits or gets the pending 409.
- **SH-T16** Cancelling: before the first pickup the whole seller part is cancelled, as today. After it, a waiting or packed box can be cancelled by the seller or an admin, or by the buyer when it is late. Its items are refunded through the per-item refund of `47`, with the commission given back in full (like a cancel, not like a return).
- **SH-T17** A box that fails 3 times or is refused goes back to the seller and only its items are refunded. If it was the only box, today's rules apply (`42` OL-D25). Shipping is refunded only when no box of the part arrived.
- **SH-T18** Split (SH-P6): moves quantities from a `waiting` box into a new one with `pack_by` + 5 days. At most 5 boxes per seller part. Not for COD, not for replacement parcels. The `expectedUpdatedAt` guard applies.
- **SH-T19** Card holds run out. A part whose first box has not left is still cancelled 12 hours before the hold ends (`42` OL-D10). Later boxes are safe, because the money is already captured.
- **SH-T20** Jobs to change: deadline sweeper (late, reminders, overdue) per box; escrow release from the last finished box; delivery code per box; daily overdue mail per box. Reports, payouts and statements stay per seller part.
- **SH-T21** Every place that reads the box by its seller part changes in the same batch (about 15 files in `apps/api`, `apps/workers` and `packages/payments`: delivery, admin deliveries, admin orders, seller orders, delivery codes, order documents, ledger view, statements, pickup, deadline sweeper). The type checker finds them, because the one-to-one relation becomes a list.

- **As built in SH2a** (migrations `20270116100000`, `20270116100100`):
  - The migration makes a waiting box for every pending or confirmed part, fills the old boxes again, makes `parcel.status` required and drops the one-box key. Run it together with the new code: the version before cannot pack an order afterwards. `orders.fill_boxes_from_sub_orders()` stays; SH3 can drop it.
  - Boxes are made at placement (and for replacement parcels) by `ensureBoxes`, one per warehouse, from the committed reservations. The default warehouse is box 1. `moveBoxes` is the only place that moves a box, and the part with it.
  - **Cash on delivery always gets one box** (it may then have several pickup places, as before) until SH3 hides it for such orders (SH-P9).
  - Ids: in the delivery and admin delivery API an id is now the **box id**. Seller, admin order and buyer actions keep the id of the seller part. Audit rows keep `targetType` `sub_order` and gain `boxNo` and `boxCount` when there are several.
  - Locks: the seller part's lock guards its boxes; they have no lock of their own (simpler than SH-T14, same order otherwise).
  - Seller: `POST seller/v1/orders/:id/pack` takes an optional `boxId`; without it every waiting box is packed. A box can be packed after another one has left; until then the order stays in "To pack". `GET …/packing-slip?boxId=` prints one box (the admin route too).
  - The buyer cannot cancel once any box is packed. Cancelling closes every box.
  - `payment.capture.parcel_id` names the box that charged the card, so the settle job marks the right one when the bank answered late.
  - **Until SH3 one of several boxes cannot go back** (third failed try, refused, admin send back): 409 `BOX_RETURN_NOT_READY`, because the refund of today is for the whole part. An admin can send back a part when all its boxes are out. Do not go live with SH2 alone.
  - Points are given and the 7-day escrow starts with the last delivered box.
  - Jobs: late and reminders also for a waiting box after another left (one date per part until SH3); the hold reminder goes to admin as soon as one box is packed; the overdue mail lists boxes. Emails about one box say "Box 1 of 2" and list its items; the invoice comes only with the box that charged the card.
  - `boxCount` per seller in the checkout answer: from the held units, or from the stock of this moment before the hold. It is the number for a card order.

- **As built in SH2b** (screens, no migration):
  - A part with one box looks exactly as before everywhere. Only with several boxes do the pages list them.
  - Seller order page: "Boxes" with number, warehouse, items, status, code, "Mark box N as packed", label per box; "Mark all boxes as packed" while two or more wait. The list row says "2 boxes, 1 packed". `/orders/:id/label?box=` prints one label, without `box` every packed box on its own sheet.
  - Packing slip: one button per box under Documents (seller and admin).
  - Delivery staff and "All parcels": "Box 1 of 2" on the card, in the dialogs, messages and button names. "Refused" and the third failed try of one of several boxes are stopped in the dialog with the reason, until SH3.
  - Admin order page: boxes with warehouse, code, staff, visits, received by; the history names the box.
  - Buyer order page: boxes with items, status and own delivery code. The progress strip is hidden with several boxes, because one strip cannot be true for all. Checkout and confirmation: "Arrives in 2 boxes"; not on the review step when cash is chosen.
  - Events of one box carry `boxNo` in the seller and buyer answers (`boxNoOf` in `@shopnetic/contracts`).

- **As built in SH3** (migration `20270117100000`, expand-only):
  - **Refund of one box**: `payment.refund.parcel_id` (one per box) with reason `box` and `payment.refund_line` for its items. It uses the per-item amounts of `47`, with the commission given back in full, also the fixed part. `beginBoxRefund` is the only way in. The last refund of a part takes what is left, so the parts always add up to what was paid. A dispute that the buyer wins afterwards refunds the rest (`beginRestRefund`).
  - **Shipping** goes back with the last box, only when no box arrived and none was refused.
  - **Status of the part**: cancelled boxes do not count. Delivered plus going back or returned = `delivered`, because the refund is already decided. The seller still finds the order under "With delivery" until that box is confirmed as received.
  - **Cancel one box**: `boxId` in the cancel request of seller, admin and buyer, only after another box has left; the buyer only when it is late. Before that the whole part is cancelled, as before. New event `suborder.box_cancelled`.
  - **Back to the seller**: `BOX_RETURN_NOT_READY` is gone. Third failed try, refused and admin send back work per box. `received-back` takes a `boxId`; stock comes back only for that box.
  - **Split**: `POST seller/v1/orders/:id/split` (`seller:shipments:manage`), event `suborder.box_split`, email `buyer.order_confirmed.box_later`. A box made by a split cannot be split again. `pack_by` counts per box: the list, the reminders and "late" go by the earliest box that waits.
  - **SH-P7**: the deadline sweeper cancels and refunds a box 7 days after its `pack_by`, once another box has left.
  - **Returns**: an item can be returned, reviewed and asked about once its own box arrived (`orders/arrived.ts`). The return window ends 14 days after the last box.
  - **COD** (SH-P9): `several_boxes` in the checkout answer, shown as the reason why cash is off. A placement with cash is refused with 409 `COD_NOT_AVAILABLE`.
  - Admin: a declined refund of a box is in "Needs attention" and can be asked again there or on the order page. With several boxes there is one "Stop and send back" per box and none for all.
  - Credit note reason `box_not_delivered`; tax reversal, reports, statements and points read the refunded lines.
  - The seller sees that a box is refunded, not how much the buyer gets. "You earn" on the order page stays the amount at placement, with a hint that the balance is exact.
  - Not given back for a box refund: coupon uses, campaign budget and points that were used (they belong to the whole part).
  - `orders.fill_boxes_from_sub_orders()` stays, a test uses it.

### 4.5 Carrier (SH4 to SH6)

- **SH-T22** `CarrierProvider` interface with a fake provider (default, used by all tests) and one real provider in test mode. Methods: quote, buyLabel, voidLabel, buyReturnLabel, parseWebhook. The same shape as the payment provider. No test calls the network.
- **SH-T23** Provider: start with **Shippo**, because its documentation has ready tracking numbers for each state in test mode ([Shippo docs](https://docs.goshippo.com/tracking/tracking)). SH4 begins with a probe, as payouts and returns did: label, void, return label, webhook signature, price fields. If the probe fails on a must-have, EasyPost is tried behind the same interface.
- **SH-T24** Label flow, safe against crashes: (1) lock, write `pending` with a key, commit; (2) capture the card if the part is not captured yet; (3) buy the label; (4) save the label and mark the box `packed`. A sweeper finishes `pending` rows with the same key. Capture fine but no label → the seller can try again; nothing is charged twice. No label after 24 hours → admin list.
- **SH-T25** Webhook: signature checked on the raw body, stored once per event, then worked on by a queue job. Events can come late or twice; a box never goes backwards. First scan → `picked_up`. Delivered → `delivered`. Returned to sender → `returning`. A daily job asks the provider about boxes without news for 2 days.
- **SH-T26** Ledger: Dr `carrier_cost_expense` / Cr `carrier_payable` at the label; a reversal when it is voided; an adjustment journal when the carrier corrects the weight. Admin marks the provider's bill as paid.
- **SH-T27** Privacy: a carrier label shows the buyer's name and address, so for carrier boxes the seller sees them on the label (today name and city only). The label file opens through a signed link and is deleted 30 days after delivery. Phone and address are never logged.
- **SH-T28** Carrier returns (`47`): an approved return in a carrier zone gives the buyer a label instead of a pickup. First scan = "picked up", delivered to the seller = "arrived", which starts the inspection clock. The return price ($4.99) and who pays stay as in RT-D3. Send-back trips and replacement parcels follow the zone too.
- **SH-T29** Switch: `CARRIER_PROVIDER` = `none` / `fake` / `shippo`. With `none` a zone cannot be set to "carrier". So part 1 can go live alone.

### 4.5a Carrier details (2026-12-17, final for SH4; they win over 4.5 where they differ)

Checked in Shippo's documentation on 2026-12-17, to be confirmed by the probe: buying a label has no idempotency key, but labels can be listed by rate id; a refund (void) can take 14 days and a label must be voided within 90 days; test labels get tracking numbers but **no tracking updates**; signed webhooks (HMAC) must be requested from Shippo and can take 10 business days; return labels exist for USPS, UPS and FedEx only and are paid when used; the parcel size is required; there is no message about weight corrections.

**Switch and provider**

- **SH-T32** `CARRIER_PROVIDER` = `none` (default) / `fake` / `shippo`, for `apps/api` and `apps/workers`. `shippo` needs `SHIPPO_API_KEY`; only `shippo_test_` keys are accepted in this phase, any other key stops the boot, like Stripe. `fake` is refused when `NODE_ENV=production`. With `none`, label calls answer 409 `CARRIER_NOT_AVAILABLE`.
- **SH-T33** Plain `fetch` with a timeout (20 s for buying, 10 s otherwise), no SDK. Every answer is parsed with Zod. Units are `g` and `mm`, sent as text. The price text is turned into cents without floats; a currency other than USD is an error.
- **SH-T34** The carrier gets the buyer's name, address and phone, and as sender the shop name, the warehouse address and Shopnetic's support email and phone (`CARRIER_SENDER_EMAIL`, `CARRIER_SENDER_PHONE`). The buyer's email is never sent. `metadata` holds only our label id.

**Label**

- **SH-T35** Table `shipping.label`: `kind` (`outbound`, later `return` and `send_back`), `parcel_id`, `seller_id`, `status`, provider, rate and transaction refs, carrier, service, tracking number and link, `cost_minor`, weight and size, file key, failure code, tries, next try, dates. At most one open label per box (partial unique index).
- **SH-T36** States: `pending` (waits for the card) → `buying` → `bought`; `failed`; `void_pending` → `voided` or `void_refused`.
- **SH-T37** "Get label" order: (1) **quote first**, without a lock or money: no price or a wrong address → nothing is charged; (2) lock the seller part, check it again, write the label as `pending` with the chosen rate, start the capture if the part is not paid yet, commit; (3) capture; (4) `buying`, buy with the stored rate; (5) save the label, store the file, box → `packed`, ledger, event. No network call inside a transaction.
- **SH-T38** What "paid" means is decided in one function, used by the driver's pickup and by the label: replacement parcel → nothing to pay; already captured → nothing; wallet only → the capture of 0; card → capture. A capture for a label must not mark a box as picked up.
- **SH-T39** **No answer when buying:** the label stays `buying`. A job looks the rate up in the provider's label list. Found → it is taken over. Not found in two looks at least 10 minutes apart → `failed`, and the seller can try again. Never buy a second time while the first answer is unknown.
- **SH-T40** Declined card → label `failed`, box stays `waiting`, same limit of tries as today. A bank without an answer → label stays `pending`; when the settle job finishes the capture, the label job goes on.
- **SH-T41** The seller enters the weight and size of the packed box. The weight is filled in from the items; the size from the item when the box holds one unit with a size, otherwise empty. Limits: 1 g to 68 kg, each side 10 to 2,740 mm.
- **SH-T42** Choice of label: the cheapest rate whose estimated days fit the zone's last day; if none fits, the fastest one. Rates without days count as not fitting. The seller sees carrier, service and days, not the price.
- **SH-T43** Upper limit for one label: `label_max_minor` in "Other settings", $50.00 at the start. Above it no label is bought (`LABEL_TOO_EXPENSIVE`), nothing is charged, and the box is on the admin list.
- **SH-T44** The label file is copied to private storage and opened through a link that lives 5 minutes. Deleted 30 days after delivery, or after the void.

**Charged, but nothing has left yet** (new with SH-P10)

- **SH-T45** From the first capture on, the buyer can no longer cancel the part, also when no box is packed (one shared rule next to `cancelStatusOf`). Seller and admin still can: the whole part is refunded (`beginRefund` `full`), all boxes are cancelled, stock goes back, open labels are voided. `beginVoid` is for parts that are not captured.
- **SH-T46** The "hold runs out" job skips captured parts. The 7-day rule (SH-P7) also counts for waiting boxes of a captured part of which nothing has left; when that closes the last box, the part is refunded as a whole, with shipping.
- **SH-T47** Cancelling a carrier box with a bought label voids the label too.
- **SH-T48** A box with a label that shows no scan is never cancelled by a job; it goes to the list (SH-P13).

**Void**

- **SH-T49** Seller or admin, only while the box is `packed` and has no scan: box → `waiting`, label → `void_pending`, money stays captured. A daily job asks for the result. Success → `voided` and the cost journal is reversed. Refused → `void_refused`, the cost stays, admin list. A scan on a voided label → admin list.

**Ledger**

- **SH-T50** New accounts `carrier_cost_expense` (expense), `carrier_payable` (liability), `carrier_paid_clearing` (asset). Journals: `carrier_label` Dr expense / Cr payable at the purchase; `carrier_label_void` the opposite; `carrier_adjustment` either way; `carrier_bill_paid` Dr payable / Cr clearing. Sellers and buyers are never part of these journals.
- **SH-T51** Weight corrections and the provider's bill are entered by admin by hand (amount, reference, note, audited): a correction belongs to a label, a payment to the bill. There is no message from the provider for them.

**Who sees what**

- **SH-T52** Boxes with `way = carrier` are in no list of delivery staff, cannot be taken, get no delivery code and no staff reminders. One shared filter, not a copy per query.
- **SH-T53** Admin can set a waiting carrier box without an open label to **own staff** ("Switch to own staff"). This is the way out when no label can be bought. The opposite direction does not exist.
- **SH-T54** A zone can be set to carrier only when the provider is not `none`. A carrier zone has no cash on delivery: reason `carrier_zone` next to `several_boxes`; refused at placement too. Placed orders keep their way.
- **SH-T55** Admin list "Labels" (`shipping:labels:read`): all labels with cost and the buyer's fee, plus "Needs attention": failed for 24 hours, too expensive, void refused. Corrections and bill payments need `shipping:manage`.

**For SH5 and SH6 (direction; SH5 in detail in section 4.5b, SH6 written after SH5 passed on review)**

- **SH-T56** Webhook address with a secret token (constant-time check, never logged), plus the HMAC signature when its secret is set. With a live key the HMAC secret is required. Because test labels never move, a script for test mode sends signed example events to our own webhook.
- **SH-T57** Marking a box as delivered moves from the API to `packages/payments`, so that workers can do it too.
- **SH-T58** The way back follows the way out: items that came by carrier go back with a label, the others are picked up by own staff.

**Probe results** (`pnpm --filter @shopnetic/payments carrier:probe`, Shippo test key, 2026-12-17, Claude; Shippo's public sample addresses in San Francisco):

| Check | Must-have | Result |
| --- | --- | --- |
| a) Rates in the same answer, USD, with days, box in g and mm | yes | Passed: 11 USD rates, all with days, UPS and USPS, about 2.5–3 s. Shippo gives the size back as `250.0000 mm`. |
| b) Buy by rate: tracking number, file, our metadata back | yes | Passed with USPS: 22-digit tracking number, PDF of about 180 KB on `deliver.goshippo.com`, metadata `label:<id>` back, about 1.7 s. |
| b) The cheapest rate was UPS: buying it was refused | — | `ups_registration_error`: UPS is not activated in this Shippo account. See SH-T42a. |
| b) Refused purchase: sender without email and phone | yes | Passed: answer with status `ERROR`, code `sender_info_missing` (USPS needs both). Nothing bought. |
| b) Unknown rate | yes | Passed: 400 `{"rate":[…not found]}` → `not_found`. |
| c) Label found by its rate right after buying | yes | Passed: found at once (about 0.4 s). |
| c) Buying the same rate twice | yes | **Buys a second label** with a new id; the list by rate then shows both. See SH-T39. |
| d) Void, its state, reading it again | yes | Passed: test mode answers `SUCCESS` at once and reads `SUCCESS` again; the label becomes `REFUNDED`. A second void: 400 "not available for refunded labels" → `void_refused`. |
| e) Wrong address | no | Without a check Shippo gives rates for an address that does not exist. With `validate: true` on the buyer's address in the same call: `is_valid: false`, "Address Not Found" → `address_invalid`. A wrong state gives "Invalid State". |
| e) Return labels (`is_return`) | no | USPS refused (`user_input_problem`), UPS not activated, no FedEx rate. To be solved in SH6. |
| e) Test tracking numbers, carrier `shippo` | no | All registered: `SHIPPO_PRE_TRANSIT`, `SHIPPO_TRANSIT`, `SHIPPO_DELIVERED`, `SHIPPO_RETURNED`, `SHIPPO_FAILURE`. |

Other answers: a wrong key gives 401 "Token does not exist" (→ `auth`); an unknown void id 404 (→ `not_found`); a 68 kg box with a 2,740 mm side still gets UPS rates (from $310.11).

**Changes from the probe** (Claude, 2026-12-17):

- **SH-T39 (addition)** Because the same rate can be bought twice, the label job takes over only the label whose metadata is ours (`label:<id>`). Any other label found for the same rate is voided and goes to the admin list.
- **SH-T42a** If the provider refuses the chosen rate because of the carrier account (for example UPS not activated), the next choice without that carrier is tried, at most 3 carriers, with no new quote. Any other refusal → `failed`. The owner can also activate UPS in Shippo's settings.
- **SH-T34 (confirmed)** USPS refuses a label without the sender's email and phone. So `CARRIER_SENDER_EMAIL` and `CARRIER_SENDER_PHONE` are required with `shippo`.

**As built in SH4a, steps 1 to 3** (Claude, 2026-12-17; migrations `20270118100000`, `20270118100100`):

- **Probe:** `packages/payments/src/scripts/carrier-probe.ts`, run by `pnpm --filter @shopnetic/payments carrier:probe`. It uses our own Shippo provider, not separate calls. It prints ids, states and amounts, never the key, an address or a phone. Exit code 1 if a must-have fails.
- **Data:** `shipping.label` as in SH-T35 and SH-T36. One open label per box: a partial unique index for `pending`, `buying` and `bought`. Checks: amounts ≥ 0, weight 1 g to 68 kg, each side 10 to 2,740 mm, outbound needs a box, a bought label has its provider id. The provider id is unique per provider. Indexes for the label job and the void job. Box, seller part, seller and capture are id-only. Extra fields: `capture_id`, `lookups` (looks while an answer is unknown, SH-T39), `provider_file_url` (Shippo's short-lived link until the file is copied), `void_ref`, `est_days`. Also `orders.platform_shipping.label_max_minor`, default 5000, the journal types `carrier_label`, `carrier_label_void`, `carrier_adjustment` and `carrier_bill_paid`, and the accounts `carrier_cost_expense`, `carrier_payable` and `carrier_paid_clearing`.
- **Provider** (`packages/payments/src/carrier`): `CarrierProvider` with `quote`, `buyLabel`, `findLabelsByRate` (a list, see SH-T39), `voidLabel`, `voidStatus` and `downloadFile`. Every call returns `ok`, `refused` with a code (`address_invalid`, `no_rate`, `purchase_refused`, `not_found`, `void_refused`, `auth`) or `unknown` (timeout, network, 5xx, 429, unreadable answer, label still queued). Nothing throws.
  - **Shippo:** plain `fetch` with 20 s / 10 s timeouts and Zod for every answer. The buyer's address is checked in the quote itself. Rates in another currency, or with an unreadable price, are dropped. Error texts are never kept, only message codes, because a text can repeat an address. The file is downloaded only over https from `goshippo.com`, without the key.
  - **Fake:** steered by `fake:<scenario>` in the buyer's address line 2. The list is in `fake-carrier.ts`. The scenario travels in the ids, so the API and the workers see the same outcome.
- **One rule, one place:** `chooseRate` (SH-T42: cheapest that fits the zone's last day, otherwise fastest; rates without days never fit; equal rates by price, days, id) and `moneyTextToMinor` (price text to cents, no floats).
- **Switch:** `carrierConfigFromEnv` reads `CARRIER_PROVIDER` (`none` by default, `fake`, `shippo`), `SHIPPO_API_KEY` (only `shippo_test_`; a live key stops the boot), `CARRIER_SENDER_EMAIL` and `CARRIER_SENDER_PHONE`. `fake` is refused with `NODE_ENV=production`. `createCarrierProvider` gives `null` for `none`. **Not wired into `apps/api` and `apps/workers` yet:** that comes with steps 4 to 6, so nothing behaves differently today.
- **Ledger names:** the admin ledger lists the four journal types and the three accounts by name, as do seller statements.
- **Not in steps 1 to 3:** operations, API, jobs, error codes, SH-T42a, the metadata check of SH-T39, and the boot check of api and workers. All of these are in SH4a steps 4 to 6.

**As built in SH4a, steps 4 to 6** (Claude, 2026-12-17; migration `20270118100200`, expand-only):

- **Data:** `shipping.label.fallback_rates` (JSON, default `[]`): the next choices of other carriers, kept for SH-T42a so no second quote is needed. Text keys and money are stored as text cents and read back with Zod.
- **What a part must pay (SH-T38):** one rule, `partPaymentOf` in `packages/payments/src/operations/part-payment.ts`: `nothing` (replacement parcel, or the part was charged already), `wallet_only` (capture of 0, `payWalletOnly`), `card`, `cod`. The driver's pickup and the label both use it; the pickup behaves as before. `saveCapture` moves only own-staff boxes (`way = 'own_staff'`), also when the settle job finishes a capture, so a carrier box is never marked picked up by a capture.
- **Labels (`packages/payments/src/carrier/labels.ts`):**
  - `requestLabel` (SH-T37): pre-checks (carrier set, box by carrier and waiting, an open label → its answer or `LABEL_PENDING`), the quote outside any transaction, then under the lock (seller part, labels, authorization) a `pending` label with the backup rates and, if the part is not paid yet, the capture; after the commit the card call, then the purchase. A label above the limit is written as `failed`/`too_expensive` and nothing is charged (SH-T43). Cash on delivery is refused (`INVALID_STATE`); carrier zones without cash come with SH4b.
  - `buyStoredLabel`: the purchase, shared by the request and the minute job. `ok` → `finishLabel`; `unknown` → stays `buying`, never bought again until the look-up (SH-T39); `carrier_account` → the next carrier from `fallback_rates`, at most 3 carriers, no new quote (SH-T42a); other refusals → `failed` (`rate_gone`, `purchase_refused`).
  - `finishLabel`: idempotent on the provider id. Box still waiting → `bought`, box `packed`, order status, order event `packed`, outbox `SUBORDER_PACKED`, audit `shipping.label_bought`, cost journal. Box no longer waiting (cancelled meanwhile) → `void_pending`. Then the file copy.
  - `lookUpBuyingLabel` (SH-T39 with the probe addition): only the label whose `labelId` (metadata) is ours is taken over; any other label of the same rate is written as an extra row (`void_pending`, `failure_code = duplicate`, its own cost journal) and voided by the job. Two empty look-ups 10 minutes apart → `failed`/`not_bought`; a new "Get label" then works and charges nothing again.
  - `requestLabelVoid` (SH-T49): only a bought label of a packed box; the box goes back to `waiting`, the label to `void_pending`, then the void is sent. Shippo queues a void, so the result is read by the daily job (`checkLabelVoid`). `voided` → reversal journal; `refused` → `void_refused`, cost stays, on the admin list.
  - `closeLabelsForCancel` (SH-T47): a label being bought blocks a cancel (`LABEL_PENDING`); a pending label fails as `cancelled`; a bought one goes to `void_pending`.
  - `switchToOwnStaff` (SH-T53), `recordLabelCorrection` and `recordCarrierBill` (SH-T51): journal plus audit; amounts typed by the admin.
  - Files: `carrier-labels/<labelId>.pdf` in private storage, link valid 5 minutes. Local files are only served openly in development (`main.ts`), like every other private file.
- **Cancel (SH-T45 to SH-T47):** `cancelPathOf(captured, by)` in contracts is the one rule: not charged → `void` (hold released, as before); charged → `refund_part` for seller, staff and the deadline job, `null` (refused, `PAID_NO_CANCEL`) for the buyer. `beginPartCancel` applies it with the labels; buyer, seller, admin, old orders, admin buyer actions and the deadline job all use it. `cancelBox` closes the box's labels first.
- **API:** seller `POST /seller/v1/orders/:id/boxes/:boxId/label`, `POST …/label/void`, `GET …/label/file`; permission `seller:shipments:manage` checked in the service with the seller id; another shop's box is 404; version check with `expectedUpdatedAt`. The seller box gets `way`, `trackingNo` and `label` (state, carrier, service, days, tracking, failure code, file ready), never the cost. Pack refuses a carrier box with `LABEL_NEEDED`, also in "pack all", before anything moves; split refuses a box with an open label (`LABEL_PENDING`). Admin `GET /admin/v1/shipping/labels` (`shipping:labels:read`; cursor, state, attention, carrier, day), `POST …/labels/:id/void`, `POST …/labels/:id/correction`, `POST …/carrier-bills`, `POST …/boxes/:id/own-staff` (`shipping:manage`). "Needs attention": failed 24 hours ago with no newer label of the box, too expensive, a duplicate being voided, void refused. The label limit is in the settings call (`labelMaxMinor`). Buyer: `way` and `trackingNo` per box; no cancel after the capture.
- **Error codes:** `CARRIER_NOT_AVAILABLE`, `LABEL_NEEDED`, `LABEL_PENDING`, `LABEL_ALREADY_SCANNED`, `PAID_NO_CANCEL` (409); `LABEL_ADDRESS_INVALID`, `LABEL_SENDER_INVALID`, `LABEL_NO_RATE`, `LABEL_TOO_EXPENSIVE` (422); `LABEL_PROVIDER_DOWN` (503); `LABEL_NOT_FOUND` (404). `LABEL_SENDER_INVALID` is new: the warehouse of the box is not a US address with a state, which the seller can fix, unlike the buyer's address. Seller texts under `orders.errors`, storefront `paidNoCancel`. Admin texts come with the admin screens in SH4b.
- **Shared staff filter (SH-T52):** `STAFF_BOX`, `STAFF_BOX_SQL` and `isStaffBox` in `packages/payments/src/boxes/staff-boxes.ts`, used by the delivery pool, the staff's own list, get, take, counts, the admin delivery views, waiting for pickup, reassign, delivery codes and the daily overdue mail.
- **Jobs (plan/31):** `carrier-label-sweep` every minute (buy due `pending` labels, look up due `buying` ones, copy missing files, send voids) and `carrier-label-daily` at 03:40 UTC (void results, our file copy deleted 30 days after delivery or void). Registered also with `CARRIER_PROVIDER=none`; then they only log how many labels wait. The order deadline job: a part charged for a label with nothing gone whose waiting box is 7 days late is refunded whole (last live box) or loses the box (`cancelBox`); a box with an open label and a part with a bought label are never cancelled by a job (SH-T48). Hold expiry (step 4a) never touches a captured part.
- **Boot:** `apps/api` (`loadApiEnv`) and `apps/workers` (`loadWorkersEnv`) call `carrierConfigFromEnv`: a live Shippo key, `fake` in production, or `shippo` without sender email and phone stop the boot.
- **Known limits:** the fake carrier remembers purchases only in its own process; `buy_unknown_bought` across api and workers looks like a foreign label there (voided as extra, ours fails as `not_bought`). A void sent again after a lost answer may read "refused" for a label already refunded; it then lands on the admin list for a person to check.

**As built in SH4b** (Claude, 2026-12-18; no migration, no new dependency):

- **Zones (SH-T54):** `way` is optional in the zone request (old callers keep own staff); `carrierAvailable` in the admin view. `assertWay` refuses carrier while the provider is `none` (`CARRIER_NOT_AVAILABLE`, 409); the way is in the zone audit snapshot. Admin zone form: "Delivered by" own staff / carrier, off with a reason without a provider; the zone list shows "By carrier". "Other settings" has the label limit (`labelMaxMinor`).
- **No cash (SH-T54):** `codStatus(..., way)` checks blocked, email_unverified, carrier_zone, several_boxes, over_limit in this order; checkout view and placement pass the zone's way, so a zone turned carrier after the checkout opened is refused at placement (`COD_NOT_AVAILABLE`). The storefront moves a buyer who had chosen cash back to card with a message. Checkout groups carry `way` and say "Delivered by carrier".
- **Seller (SH-T41 to SH-T43, SH-T49):** box answer has `labelSize` (last size, or the weight of the items) and `labelCharges` (`partPaymentOf` says `card`: "the buyer's card is charged now"); never the cost or the limit. `carrier-label.tsx`: "Get label" dialog (kg and cm with lb and in beside them; size optional as a whole), states pending / buying / bought (open label, tracking, carrier) / failed with its reason and Try again / void_pending / voided, "Void label" with confirm. The order page polls every 5 s while a label is pending or buying. "Mark all as packed" leaves carrier boxes out and says so; a carrier box has no "Mark as packed".
- **Admin (SH-T51, SH-T53, SH-T55):** page Operations → "Carrier labels" (`/shipping/labels`, nav and page need `shipping:labels:read`): still owed to the carrier (`owedMinor`: costs and corrections minus bills), All / Needs attention (`attentionCount`, whatever the filters), status, carrier (debounced) and day filters, cost next to the buyer's shipping fee, failure text, load more. With `shipping:manage`: Void (confirm), Correction (more / money back, reference required), "Bill paid" (never 0, never more than owed: form check and `recordCarrierBill` under an advisory lock, `CARRIER_BILL_ABOVE_OWED` 422). A stale or gone row closes the dialog, says so and reloads. Admin order page: "Delivered by carrier" with tracking per box and "Switch to own staff" (optional note) for a waiting carrier box without an open label.
- **Buyer (SH-T45, SH-T52):** confirmation, order page and checkout say "Delivered by carrier", the order page adds the tracking number once bought; carrier boxes get no delivery code (shared staff filter). `paidNoCancel` on the part (charged before pickup, which only a label does): no Cancel and one line why. The wallet and replacement notices of a carrier part leave out the delivery code sentence.
- **Emails (plan/15):** the notice reader sets `byCarrier` (the event's box, or every box of the part). New cases `buyer.order_confirmed.carrier` ("charged when the seller buys the shipping label") and `buyer.parcel_picked_up.carrier` (tracking on the order page), no driver or code; the label purchase itself sends no buyer email (`SUBORDER_PACKED` has none). Own-staff mails and their golden tests are unchanged. The review DB gets the two new templates with `db:seed`; until then the same text goes out as the fallback.

### 4.5b Tracking (SH5, written 2026-12-18 after SH4 passed on review; wins over SH-T25 where they differ)

From Shippo's documentation, to be confirmed in SH5a step 1 the way the SH4a probe did: a tracking status is one of `PRE_TRANSIT`, `TRANSIT`, `DELIVERED`, `RETURNED`, `FAILURE`, `UNKNOWN`, with a substatus and a place; labels bought through Shippo send `track_updated` webhooks to the address set in Shippo's dashboard; test labels send none; the test tracking numbers `SHIPPO_<STATUS>` with carrier `shippo` answer the tracking call with that status. If step 1 shows something else, the facts below are fixed in this section before coding goes on.

**Probe results for SH5** (`pnpm --filter @shopnetic/payments carrier:probe`, Shippo test key, 2026-12-18; sanitized `track_updated` fixture saved at `packages/payments/src/carrier/fixtures/shippo-track-updated.json`):
- `GET /tracks/shippo/:tracking_number` returns HTTP 200 with `tracking_status` and `tracking_history` (`object_id`, `status`, `substatus`, `status_date`, `location: { city, state, zip, country } | null`, `test: true`) for all 6 test numbers (`SHIPPO_PRE_TRANSIT`, `SHIPPO_TRANSIT`, `SHIPPO_DELIVERED`, `SHIPPO_RETURNED`, `SHIPPO_FAILURE`, `SHIPPO_UNKNOWN`). All must-haves (`eventRef`, `eventAt`, `status`, `isTest`) confirmed.
- `parseTrackingEvent` parses the `track_updated` fixture (`status=TRANSIT`, `substatus=information_received`, `place=San Francisco/CA/US`, `test=true`); names, street addresses, and zip codes are stripped. Signed webhooks use `Shippo-Signature` (`t=<sec>,v1=<hex>` over `${t}.${rawBody}`).

**Owner decision (confirmed 2026-12-18)**

- **SH-D7** The carrier loses or ruins a box: the buyer gets the items of that box back in full, as an SH3 box refund. **Shopnetic pays the seller** what the seller would have earned for those items (`carrier_loss`: Dr `carrier_loss_expense` / Cr `escrow(sellerId)`), because Shopnetic bought the transport. Admin claims the money from the carrier by hand, outside Shopnetic.

**Provider and webhook**

- **SH-T59** `CarrierProvider` gets `parseTrackingEvent(rawBody, headers)` and `getTracking(carrier, trackingNo)`. Both answer the same parsed shape: event ref, tracking number, status, substatus, time, place (city, state, country only) and the test flag. Parsed with Zod; an unknown status is `UNKNOWN`. Names and street addresses are never kept. The fake provider answers from the tracking number, like its labels.
- **SH-T60** (from SH-T56) Webhook `POST /shipping/v1/carrier/webhook/:token`: no login, raw body, rate limited. The token is compared in constant time with `CARRIER_WEBHOOK_TOKEN` (at least 32 characters); a wrong or unset token answers 404, so the route looks absent. When `CARRIER_WEBHOOK_HMAC_SECRET` is set, the signature of the raw body is checked too (bad → 400). A test key accepts only test events. The event is stored and answered with 200 at once; the work is done by a queue job. Token, body and places are never logged.
- **SH-T61** Table `shipping.tracking_event`: provider, event ref (unique per provider), label (null when the tracking number is not ours: stored, ignored), tracking number, status, substatus, time, city, state, country, source (`webhook` or `check`), received, processed, error, tries. The label gets `tracking_status`, `tracking_substatus`, `first_scan_at`, `last_event_at`, `checked_at` and `no_scan_reminded_at`. Expand-only; a new enum value goes in its own migration.

**What an event does** (one job per label at a time, the label row locked, events in the order of their time)

- **SH-T62** A box never goes backwards; a late or repeated event only adds to the history.
  - `PRE_TRANSIT`, `UNKNOWN`: history only.
  - First `TRANSIT` while the box is `packed` → `picked_up` at the event's time. No capture: the part was charged at the label (SH-T38). Event `SUBORDER_PICKED_UP`, which sends the carrier mail of SH4b.
  - `DELIVERED` → `delivered`, through `picked_up` when that scan was missed. The same as an own-staff delivery without code and without an attempt row: points, order status, escrow clock and return window. Event `SUBORDER_DELIVERED`.
  - `RETURNED` → `returning` and the refund of the box's items, as after the third failed own-staff attempt (`startBoxBack`). The seller confirms "received" as today; the stock comes back then.
  - `FAILURE` → no move. The label is in "Needs attention" with the reason `carrier_problem`, and the seller gets a bell. Admin decides: wait, or "Lost by carrier" (SH-T66).
  - An event on a voided label, or on a box that is cancelled or returned → history only, and "Needs attention" (`scan_after_void`, `scan_after_close`).
- **SH-T63** (from SH-T57) "Picked up without staff" and "delivered" each become ONE function in `packages/payments`, used by the API (own staff) and the tracking job. Own-staff delivery behaves exactly as before; its tests and the golden mail tests pass unchanged.

**Jobs**

- **SH-T64** Daily check: for carrier boxes `packed` or `picked_up` whose last event (or the label, when none) is older than 2 days and that were not checked in the last 20 hours, ask `getTracking` and store new events with source `check`; they go through the same job. At most 500 per run, timeout per call; no answer → tried the next day.
- **SH-T65** No scan: a bought label whose box is still `packed` 3 days after the purchase → the seller gets one reminder (`seller.carrier_no_scan`: drop the box at the carrier, or void the label). After 7 days → "Needs attention" `no_scan`. In transit without any event for 7 days → `no_news`. No job cancels such a box (SH-T48).

**Lost by carrier**

- **SH-T66** (needs SH-D7) Admin, on a carrier box with a bought label that is not delivered: "Lost by carrier", with a note (audited, `shipping:manage`). The box → `cancelled` with the new reason `carrier_lost`. Its items are refunded to the buyer in full as an SH3 box refund (the whole part when it is the last box), with the credit note. Then journal `carrier_loss`: Dr new account `carrier_loss_expense` / Cr the seller's available balance (`seller_available`), by the amount the refund took from the seller for those items, so the seller ends as if the box had been delivered and released (and if another box of the part is later delivered, escrow release subtracts the lost box's SH3 refund and never double-counts). The label cost stays (no void). If the owner decides otherwise, only this journal changes.

**Screens and notices**

- **SH-T67** Buyer order page, per carrier box: the status in our words (label made, on its way, out for delivery, delivered, going back to the seller, a problem we are looking at), the time of the last news, the scans with time and place (newest first), and the carrier's own tracking link. Live through the existing order page updates. The seller and admin order pages show the same list; admin also sees the reason of "Needs attention" and the "Lost by carrier" button. The labels page gets the new reasons.
- **SH-T68** Notices: new `seller.carrier_no_scan` (bell and email) and `seller.carrier_problem` (bell). The buyer's mails for picked up and delivered exist; a box going back uses the buyer notice that own-staff boxes already use, without a word about a driver. Lost by carrier sends the normal refund notice.

**Testing in test mode**

- **SH-T69** Script `pnpm --filter @shopnetic/payments carrier:send-event -- --label <id> --status TRANSIT|DELIVERED|RETURNED|FAILURE [--api <url>]`: builds an event in the provider's shape for that label's tracking number, adds token and signature, and posts it to our webhook. Refused with `NODE_ENV=production` or a live key. Prints ids and statuses only.
- **SH-T70** New variables `CARRIER_WEBHOOK_TOKEN` and `CARRIER_WEBHOOK_HMAC_SECRET` (the second required later with a live key) for `apps/api`, and for the script. Before live mode the owner sets the webhook address in Shippo's dashboard and asks Shippo for signed webhooks (risk 8).

- **As built in SH5a** (2026-12-18, plus SH5a-fix 2026-12-18; migrations `20270119100000_shipping_sh5_enums`, `20270119100100_shipping_sh5_tracking`):

- **Data:** `orders.CancelReason` adds `carrier_lost`; `ledger.LedgerJournalType` adds `carrier_loss`. `shipping.label` adds `tracking_status`, `tracking_substatus`, `first_scan_at`, `last_event_at`, `checked_at`, `no_scan_reminded_at`. New table `shipping.tracking_event` with unique `(provider, event_ref)`, nullable `label_id` (unknown tracking numbers stored and ignored), `status`, `substatus`, `event_at`, `city`/`state`/`country` only, `source` (`webhook` | `check`), `processed_at`, `error`, `tries`.
- **Provider (`packages/contracts`, `packages/payments`):** `trackingStatusSchema`, `parsedTrackingEventSchema`, `labelAttentionReasonSchema`, `lostByCarrierSchema`, `markLabelCheckedSchema`, `carrier_loss` journal type. `CarrierProvider` adds `parseTrackingEvent` and `getTracking` on `ShippoCarrierProvider` and `FakeCarrierProvider` (unknown statuses normalize to `UNKNOWN`, names/streets/zip stripped). `shippoCarrierToken` maps carrier names (`usps`, `ups`, `fedex`, `dhl_express`) under live keys and uses `'shippo'` under `shippo_test_` (confirmed by probe: Shippo's test API rejects `'USPS'`/`'usps'` with HTTP 400). `constantTimeEqualText`, `signCarrierWebhookHmac`, and `verifyCarrierWebhookHmac` use `node:crypto`.
- **Shared delivery functions (SH-T63):** `markBoxPickedUpByCarrier` (moves `packed` -> `picked_up` without capture, writes `SUBORDER_PICKED_UP`) and `markBoxDelivered` (moves `picked_up` -> `delivered`, awards points once on last box, syncs order status) in `packages/payments/src/boxes/box-delivery.ts`; `DeliveryService.deliver` delegates to `markBoxDelivered`.
- **Webhook & tracking job (SH-T60, SH-T62):** `POST /shipping/v1/carrier/webhook/:token` (`CarrierWebhookController`), rate-limited, no auth guard, constant-time token check (404 when wrong or unset; `AllExceptionsFilter` redacts `/shipping/v1/carrier/webhook/...` in logs), optional `Shippo-Signature` HMAC check (400 on failure), test-key guard (refuses non-test events), idempotent storage via `recordTrackingEvents`, enqueues `QueueName.CARRIER_TRACKING` (`carrier-tracking`); repeated webhooks for an unprocessed event (`processed_at IS NULL`) remove any failed job and re-enqueue. `processTrackingEvent` locks the label row (`FOR UPDATE`), processes unprocessed events in `eventAt` order without ever moving boxes backwards, and updates `tracking_status` / `tracking_substatus` only when `eventAt >= last_event_at`. `FAILURE` on an already-delivered box is history only (no flag); otherwise sets `carrier_problem` + `SUBORDER_CARRIER_PROBLEM` outbox; voided/closed scans set `scan_after_void` / `scan_after_close`.
- **Daily check, attention & mark checked (SH-T64, SH-T65):** `sweepCarrierLabelsDaily` checks up to 500 quiet labels (>48h without event, >20h since last check; `unknown` provider answer leaves `checked_at` unset so retried next day), re-queues up to 500 events unprocessed for >10 min, and sends one `SUBORDER_CARRIER_NO_SCAN` outbox event after 72h packed without scan (`remindNoScanLabels`). Single SQL source of truth (`attentionReasonSql` / `attentionSql`) computes `carrier_problem`, `scan_after_void`, `scan_after_close`, `no_scan` (7d), and `no_news` (7d). `POST /admin/v1/shipping/labels/:id/check` (`shipping:manage`, note 1-500, audited `shipping.label_checked`) clears `carrier_problem`, `scan_after_void`, or `scan_after_close`.
- **Lost by carrier (SH-D7, SH-T66):** `POST /admin/v1/shipping/boxes/:id/lost` (`shipping:manage`, note 1-500, `expectedUpdatedAt` 409 guard) calls `markLostByCarrier`: cancels carrier box (`carrier_lost`), runs SH3 `beginBoxRefund` + `runRefund` (leaving bought label untouched), and posts `carrier_loss` (Dr `carrier_loss_expense` / Cr `seller_available(sellerId)`), audited.
- **Script & env (SH-T69, SH-T70):** `pnpm --filter @shopnetic/payments carrier:send-event -- --label <id> --status TRANSIT|DELIVERED|RETURNED|FAILURE [--api <url>]` (refuses `NODE_ENV=production` and `shippo_live_` keys). Env vars: `CARRIER_WEBHOOK_TOKEN`, `CARRIER_WEBHOOK_HMAC_SECRET`.
- **Not in SH5a (comes in SH5b):** buyer/seller/admin order page tracking lists, Lost by carrier UI button, notice email/bell templates.

- **As built in SH5b** (2026-12-18; no migration, no new dependency):
  - **Contracts & API (`packages/contracts`, `apps/api`):** `boxTrackingEventSchema` (`status`, `substatus`, `time`, `city`, `state`, `country`, newest first — no PII or raw refs), `trackingUrl` (`https://` only), and `trackingEvents` on `orderBoxSchema`; `attentionReason`, `updatedAt`, and `canMarkLost` (`way === 'carrier' && label.status === 'bought' && status in ['waiting', 'packed', 'picked_up']`) on `adminOrderBoxSchema`. `adminLabelListQuerySchema` adds `attentionReason` filter, wired to `attentionReasonSql` in `LabelsAdminService`.
  - **Buyer, Seller & Admin UIs (`apps/storefront`, `apps/seller`, `apps/admin`):** Per carrier box, buyer/seller/admin order pages render tracking status in words, last news time, newest-first scan list (place omitted when missing, `"No news yet"` when empty), and `"Track on carrier site"` (`target="_blank" rel="noopener noreferrer"`). Buyer order page updates live via existing Socket.IO `order.updated` without polling. Admin order page adds `attentionReason` text and `"Lost by carrier"` (`shipping:manage` + `canMarkLost`, `FormModal` required note 1..500, `expectedUpdatedAt`, 409 reload). Admin Labels page adds `attentionReason` filter, reason badge texts, and `"Mark as checked"` (`carrier_problem | scan_after_void | scan_after_close`, `FormModal` required note 1..500, 409 reload). Own-staff boxes unchanged.
  - **Notices (`packages/contracts`, `apps/workers`, `apps/seller`):** `seller.carrier_no_scan` (bell + email) and `seller.carrier_problem` (bell only) registered in `NOTIFICATION_TYPES`, `NOTIFICATION_EVENT_CATALOG`, `DEFAULT_NOTIFICATION_TEMPLATES` (seeded via `db:seed`), `order-notifications.ts`, `order-dispatch.ts`, and seller i18n. Returning carrier boxes use existing `buyer.parcel_stopped` without any word about a driver.
  - **Live update (finished by Claude 2026-12-21):** every worked scan batch of a label with a box writes one `suborder.tracking_updated` outbox row (ids only); the live publisher sends `order.updated` (status `tracking`) to the buyer, so a scan that does not move the box (a second TRANSIT, PRE_TRANSIT, FAILURE) also re-reads the open order page. No polling.
  - **Manual UI tests (`plan/Manual_UI_tests.txt`):** Section 26 (`T552`–`T559`) covering D5, D6, D19–D23 with `carrier:send-event` commands.

### 4.5c Carrier returns, replacements and send-backs (SH6, written 2026-12-21 after SH5 passed on review; wins over SH-T28 and SH-T58 where they differ)

**Probe results for SH6** (Claude, 2026-12-21, Shippo test key, Shippo's sample addresses; scripts `tmp/shipping/sh6/return-probe*.mjs`, log `tmp/shipping/sh6/return-probe.log`):
- A pay-on-use return label works when the shipment is written **in the outbound direction** (from = seller, to = buyer) with `extra.is_return: true`: Shippo turns it round. USPS Ground Advantage, same price as the outbound rate ($6.77 in test), tracking number, PDF, our metadata `label:<id>` back, found again by its rate. The SH4a probe had sent the addresses the other way round, which USPS refused (`user_input_problem`, "toAddress … more information is needed").
- A void of a return label answers `ERROR` with no message: return labels are paid only when used, so there is nothing to void.
- A plain label with the addresses swapped (buyer → seller) also works and can be voided; it is the fallback if a carrier refuses `is_return`.
- UPS return services are not on this Shippo account ("Return Services accessories are unavailable"); only USPS gives return labels. To check again before live mode.
- SH6a step 1 (2026-12-21): `carrier:probe` now asks the return label through our own provider (`quote` with `isReturn`): "rates USPS; ok", our label id back. The printed test label reads "USPS Ground Advantage Returns", from the buyer to the seller's warehouse, "no postage necessary" (image `tmp/shipping/sh6/return-label-test-1.png`).

**Owner decisions (confirmed 2026-12-21, Claude's proposals accepted)**

- **SH-D8** A return lost or ruined by the carrier on its way to the seller: the buyer is refunded as for an accepted return (seller-fault rules, no pickup fee) and **Shopnetic pays the seller** what that refund took from the seller (`carrier_loss` to the seller's available balance, as SH-D7 after SH5a-fix), because Shopnetic bought the label. Admin uses the existing "Accept as lost" on the return; for a carrier return it pays the seller too.
- **SH-D9** A return label the buyer never uses: the buyer has **14 days** from the label to drop the box off; a reminder on day 10; no scan by day 14 → the return is cancelled ("not sent"), nothing is charged (pay-on-use). The buyer can ask again while the return window (RT-D1) is still open.

**Who goes which way (SH-T58 made exact)**

- **SH-T71** `return_request.way` (`own_staff` / `carrier`), set when the return is made: `carrier` when every box that held the returned lines went by carrier and the provider is not `none`; otherwise `own_staff` (pickup by staff, as today). A mixed return (lines from a carrier box and an own-staff box) is `own_staff`. Never changes later except by the admin "Switch to own staff" (SH-T77).
- **SH-T72** A replacement parcel (`47` RT5) takes the `way` of the part it replaces, so its boxes go by carrier in a carrier zone. The seller gets its label like any box; `partPaymentOf` already says "nothing to pay"; the label cost is Shopnetic's (`carrier_cost_expense`), as the delivery is free for the buyer (RT-D8).
- **SH-T73** A send-back (RT-D12) of a carrier return goes back by carrier: the seller gets a `send_back` label from the warehouse to the buyer in the seller portal (same size dialog as "Get label"), paid by Shopnetic at once (normal label, voidable). Own-staff send-backs stay as they are.

**Return label (kind `return`)**

- **SH-T74** `shipping.label` gains `return_id` (nullable, index; no foreign key, like `parcel_id`; check: a label that is not `outbound` has a `return_id`; at most one open label of each kind per return). A `return` or `send_back` label has `return_id` set and `parcel_id` null. `boxLabels` keeps reading `kind = outbound` only.
- **SH-T75** Buying a return label: the return is made in its transaction with a `pending` label row (key, size); the network call runs after the commit in a job, as SH-T24 (one shared buy step, `kind` decides the direction and `is_return`). From = the seller's default warehouse, to = the buyer's order address, `is_return: true`. Size: the largest outbound label of the boxes that held the lines. A failed buy is retried by the label sweeper; after 24 hours the return is in "Needs attention" (`return_label_failed`). No capture, no charge at buy.
- **SH-T76** Cost: nothing is booked at buy. At the **first scan** the label cost is booked (`carrier_label` journal, Dr `carrier_cost_expense` / Cr `carrier_payable`, ref the label). The return fee rules of RT-D3 stay as they are ($4.99 off the refund on changed-mind, charged to the seller on seller-fault); the difference to the real label cost is Shopnetic's, as for outbound labels.
- **SH-T77** "Switch to own staff" for an `approved` carrier return without a scan (admin, `return:manage`, note): `way` becomes `own_staff`, the return goes to the pickup pool, the label is left unused (nothing to pay). Audited.
- **SH-T78** Privacy: the buyer downloads the label PDF through a short signed link from the return page; the file is deleted 30 days after the return is received or cancelled (same job as SH-T27). The buyer gets no return code for a carrier return (no driver).

**Tracking of return and send-back labels**

- **SH-T79** `processTrackingEvent` works by label kind. `return`: first physical scan → return `in_transit` (`return.picked_up`, buyer and seller told as today); `DELIVERED` → `received` (sets `seller_deadline_at`, the inspection clock of RT-D5); `RETURNED` (back at the buyer) and `FAILURE` → "Needs attention" `carrier_problem`, the return does not move. `send_back`: first scan → `send_back_picked_up_at`; `DELIVERED` → `closed` (`return.sent_back`). A return never goes backwards; scans after `received`, `closed` or `cancelled` set `scan_after_close`. Every worked scan writes `return.tracking_updated` for a live re-read of the return page (ids only).
- **SH-T80** Sweeper (in the existing return sweeper): carrier return in `approved` with a bought label and no scan → reminder on day 10 (`buyer.return_label_reminder`, once), cancel on day 14 (SH-D9, `return.cancelled` with reason `not_sent`). A `send_back` label without a scan for 7 days → "Needs attention" `no_scan`, and the seller is reminded.
- **SH-T81** "Needs attention" (one SQL rule, L2 of SH5a-fix) adds `return_label_failed` and covers return and send-back labels: `carrier_problem`, `scan_after_close`, `no_scan` (send-back only). "Mark as checked" clears them as for boxes.

**Lost return (SH-D8)**

- **SH-T82** The admin "Accept as lost" of an `in_transit` return (RT5) on a carrier return refunds the buyer with seller-fault rules (no pickup fee) and books `carrier_loss` for what the refund took from the seller (to `seller_available`). Own-staff returns keep today's rule.

**Report (Group E3)**

- **SH-T83** Admin "Shipping costs by zone" (`shipping:labels:read`): per zone and UTC day range (at most 366 days, by label bought day): outbound shipping fees charged, return fees charged, label costs (bought, minus voids, plus corrections), number of labels, and fee minus cost. Read from the ledger and the label table, not a rollup; CSV. Own-staff zones show fees only.

**As built in SH6a** (Claude, 2026-12-21; commit becf245c, passed on review the same day)
- Step 1: probe return check as above. Step 3: `QuoteParams.isReturn` sends `extra.is_return` and keeps only `RETURN_CARRIERS` (USPS) rates, in the Shippo and the fake provider (no rate left → `no_rate`).
- Step 2: migration `20270120100000_shipping_sh6_carrier_returns`: `return_request.way` (default `own_staff`), `return_request.label_reminded_at`, `label.return_id`, check `label_return_check`, unique `label_one_open_per_return_key`, indexes `label_return_id_idx`, `return_request_way_status_idx`.
- Steps 4–5 (`packages/payments/src/carrier/return-labels.ts`, `labels.ts`, `apps/api` returns): `returnWayOf` sets `return_request.way` when the return is made (SH-T71: every box of the lines by carrier **with a bought box label**, and a carrier service set up); a carrier return gets no return code. **Change from SH-T75:** no label row is written in the return's transaction (a quote is a network call); `ensureReturnLabel` quotes and writes the `pending` label right after the commit (the API calls it at once) and the label job (`sweepCarrierLabels`, `findReturnsWantingLabel`) asks again: within 24 hours of approval, 10 minutes after a failed label row. A refused quote (`no_rate`, `address_invalid`, `sender_invalid`, `provider_down`, `too_expensive`) keeps one `failed` row per return, updated on each try, so retries are 10 minutes apart and the return can reach "Needs attention" (changed in step 11; before, a refusal left no row). Box size = the largest bought box label of those boxes, heaviest weight (`returnBoxSize`); none → `LABEL_NO_SIZE` 422. The return label is bought with no money taken and no ledger entry (booked at the first scan, SH-T76); return event `return.label_ready` and outbox `return.label_ready` (`kind`). A return label bought after the return moved on stays `bought` (nothing to void, no notice); a second label of the same rate is kept as `failed` `duplicate`. Locks: the return, then its labels (`lockReturnLabels`); return and send-back labels never take the seller-part lock. Box-label queries by seller part now say `kind = outbound` (cancel close, deadline sweeper). Carrier returns are left out of the driver pool and cannot be taken (409).
- Step 6 (`packages/payments/src/carrier/return-tracking.ts`): `processTrackingEvent` hands a label with a `return_id` to `processReturnLabelEvents` (locks: the return, then its labels). Return label: first `TRANSIT`/`DELIVERED` → `in_transit` (`pickedUpAt` = scan time, event `return.picked_up`, outbox `RETURN_PICKED_UP` with `byCarrier`); `DELIVERED` → `received` with the 2-day inspection clock from when the scan is worked (outbox `RETURN_RECEIVED`); a missed drop-off scan goes through `in_transit` first. Send-back label: first scan sets `send_back_picked_up_at` (event `return.send_back_picked_up`); `DELIVERED` → `closed`, rejected lines closed, outbox `RETURN_SENT_BACK`. `RETURNED`/`FAILURE` only flag `carrier_problem` (cleared by the next moving scan). A cancelled return, or one switched to own staff, flags `scan_after_close`; scans after `received` change nothing (no flag: a late scan is normal). The return label is booked (`carrier_label` journal) at its first physical scan, also on a cancelled return, once. Every worked batch writes outbox `return.tracking_updated` (`{ returnId, labelId }`; live mapping comes with the return page in SH6b). The daily tracking check now also polls open return labels (`approved`, `in_transit`) and send-back labels (`sending_back`). **Solved in step 12:** for a carrier return the buyer's `buyer.return_approved` text tells them to give the 6-digit code to delivery staff, and `buyer.return_picked_up` says "Our delivery staff picked up your return" (both seen on review 2026-12-21); carrier variants are needed (the return label notice replaces the code text).
- Step 7 (`return-labels.ts`, called by the 15-minute `return-sweeper` as its step 5): the days count from when the return label was bought. Day 10, label unused, return still `approved`: `remindUnsentReturnLabels` sets `label_reminded_at` once and writes outbox `return.label_reminder` with `lastDay` (bought + 14 days); no reminder once day 14 has passed. Day 14: `cancelUnsentReturns` cancels the return (lines closed, event `return.cancelled` with `reason: 'not_sent'`, outbox `RETURN_CANCELLED` with the same reason); nothing is booked for the unused label. The cancel runs before the reminder in each sweep. A send-back label bought 7 days ago with no scan: `remindSendBackNoScan` sets `no_scan_reminded_at` once and writes outbox `return.send_back_no_scan` (`sellerId`, `labelId`). The notices for these three events, and a buyer notice for a "not sent" cancel (a return cancel sends no notice today), come in the notices step.
- Step 8, send-back label (SH-T73, `return-carrier-ops.ts`): `POST /seller/v1/returns/:returnNumber/send-back-label` (size, `expectedUpdatedAt`), `…/send-back-label/void` while the carrier has not scanned it, `GET …/send-back-label/file`. From the seller's default warehouse to the buyer; booked when bought; over `label_max_minor` → a `failed` row and `LABEL_TOO_EXPENSIVE`. The seller view says `sendBackLabelNeeded`.
- Step 9, replacement (SH-T72): the $0 part copies `way`, zone and delivery days of the part it replaces; its box gets a normal label with no capture.
- Step 10, "Switch to own staff" (SH-T77): `POST /admin/v1/returns/:returnNumber/own-staff` (`return:manage`, note, audit `returns.own_staff`, outbox `return.way_changed`). An `approved` return gets a return code and goes to the driver pool; its unused label stays `bought` and is no longer shown to the buyer. **More than SH-T77:** a `sending_back` return not yet scanned can be switched too; its label is voided.
- Step 11, lost and attention (SH-T82, SH-D8, SH-T81): force accept of a carrier return sets seller-fault, no pickup fee and always a refund (never a replacement), then books `carrier_loss` (refType `return_request`) once: items + platform discount − commission back, to `seller_available`. `return_label_failed`: the newest return label is `failed` and the return was approved over 24 hours ago; `no_scan` also covers send-back labels.
- Step 12, notices: new `buyer.return_label_ready`, `buyer.return_label_reminder`, `buyer.return_not_sent`, `seller.return_send_back_no_scan`; cases `.carrier` of `buyer.return_approved`, `buyer.return_picked_up`, `buyer.return_sending_back`. The seeded templates need `db:seed`; without them the same fallback text is sent.
- Step 13, views and files (SH-T78): buyer, seller and admin return views carry `way` and `carrierLabels` (never the cost); `GET /orders/v1/returns/:returnNumber/label/file` only while the return is `approved` and by carrier. The daily job deletes a return label file 30 days after the return was received or cancelled, a send-back file 30 days after it closed.

**As built in SH6b** (Claude, 2026-12-21; passed on review the same day)
- Buyer return page: label card ("Open label" with the last day, or "being prepared"), tracking by scan for the return and for the way back, no return code, texts without a driver. Live: outbox events of a return → `return.updated` on the `/buyer` namespace (`{ returnNumber }`); the page reads itself again without a skeleton, and a failed quiet read keeps the page. Escalation events are not in the list (they belong to the dispute). `useBuyerLiveUpdates` is shared with the order page.
- The buyer never sees why a label failed: `carrierLabels[].failureCode` is filled for seller and admin, always null for the buyer.
- Seller return page: tracking of the incoming box; for rejected items "Get label" (size, `expectedUpdatedAt`), "Open label", "Void label" until the first scan; asks again every 5 seconds while a label is being bought or its file is missing.
- Admin returns console: way, labels with state, reason and scans; "Switch to own staff" with a note; "Accept as lost" says that Shopnetic pays the seller. `/returns?return=RT-…` opens a return.
- Admin labels page: rows carry `kind` and `returnNumber`; a return label not used yet shows "Nothing yet: paid when used" and has no correction; void is only for box labels (a send-back is voided by the seller or by the switch to own staff).
- SH-T83 (`GET /admin/v1/shipping/costs`, `…/costs/export`, `shipping:labels:read`, export 10 per minute; page `/shipping/costs`):
  - **Fees** are the movements of the ledger account `shipping_revenue` on the chosen UTC days, so money given back lowers them. Return fees are `payment.refund.pickup_fee_minor` of the refunds booked on those days; outbound fees are the rest, so both columns together equal the account.
  - **Label costs** belong to the day the label was bought: purchase, void and corrections, also when booked later. A return label not used yet costs nothing and is not counted; a voided label is not counted.
  - Fees and costs of one order can therefore fall on different days.
  - Zone = the order's saved zone, shown with its current name; orders without one are in a "No zone" row. A zone of our own staff without labels has fees only (empty cost, labels and difference).

**Batches**

- **SH6a** (backend): step 1 probe extension (`carrier:probe` gets the return-label check in the right direction, PDF text check), migrations (`return_request.way`, `label.return_id`, new attention and cancel reason values), SH-T71 to SH-T82, notices `buyer.return_label_ready`, `buyer.return_label_reminder`, script `carrier:send-event` for return labels. No screens.
- **SH6b** (screens and report): buyer return page (download label, steps by scan, no code, live), seller return page (tracking; send-back "Get label"), admin returns console (way, label, Switch to own staff, Accept as lost text for carrier), labels page with return labels, SH-T83 report with CSV, manual tests, full re-test on review of orders, returns and payouts (Group E). Built and checked on review 2026-12-21.

### 4.6 Permissions and tests

- **SH-T30** `shipping:manage` (exists) for zones. New `seller:shipments:manage` for split, label and void, checked in the service with the seller's id (`CODING-RULES` I1). New `shipping:labels:read` for the admin cost list.
- **SH-T31** Must-have tests, each proved by breaking the rule: box lines always add up to the order lines; two pickups at once → one capture; split and pack at once → one wins; refund of one box → cents, tax, commission and credit note as in section 3; escrow is not released while a box is open; price on the day of release equals the old price for all seeded carts; a late or repeated webhook changes nothing. The existing order, return, payout and campaign suites must pass unchanged.

## 5. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one.

| Batch | Contents | Needs |
| --- | --- | --- |
| **Part 1** | | |
| SH0 | Foundation: migrations SH-T2 to SH-T5 with the fill of old rows, contracts, `resolveZone` / `zonePrice` / `planBoxes` with tests, permissions. Nothing visible changes. | Built 2026-12-16, passed on review 2026-12-17 |
| SH1 | Zones: admin screen in `/settings/shipping`, price and "not delivered here" in cart and checkout, snapshot on the order, delivery date (SH-T7 to SH-T11), missing weights in Catalog health. | Built 2026-12-16, passed on review 2026-12-17 |
| SH2 | Boxes: status per box, boxes by warehouse, delivery staff, seller, buyer and admin screens, packing slip per box, capture at first pickup, jobs (SH-T12 to SH-T15, SH-T19 to SH-T21). The largest and riskiest batch, in two parts: SH2a (data, API, jobs) built 2026-12-16; SH2b (screens) built 2026-12-16; passed on review 2026-12-17. | SH1 |
| SH3 | Partial shipments: split, cancel or failure of one box, refund of its items, returns per delivered box, COD rule (SH-T16 to SH-T18, SH-P7 to SH-P9). Built 2026-12-17, passed on review the same day. | SH2 |
| **Part 2** | | |
| SH4 | Carrier: in two parts. **SH4a** probe, provider, label table and operations, capture at the label, ledger, jobs, API (SH-T32 to SH-T53 without screens). **SH4b** screens: zone way, no cash, seller "Get label" and void, admin labels and costs, texts for the buyer (SH-T54, SH-T55). SH4a is built in two runs: steps 1 to 3 (probe, data, provider) built 2026-12-17 by Claude, all must-haves of the probe passed, checked on review; steps 4 to 6 (operations, API, jobs) built 2026-12-17 by Claude. SH4b built 2026-12-18 by Claude. All of SH4 passed on review 2026-12-18. | SH3, provider test account |
| SH5 | Tracking (section 4.5b), in two parts. **SH5a** (built 2026-12-18) data, provider methods, webhook, tracking job, shared pick-up and delivered functions, daily check, no-scan jobs, "Lost by carrier" API and journal (SH-D7), test script (SH-T59 to SH-T66, SH-T69, SH-T70). **SH5b** (built 2026-12-18, passed on review 2026-12-21) tracking on the buyer, seller and admin order pages, new reasons and the "Lost by carrier" button, notices, manual tests (SH-T67, SH-T68). | SH4 passed (2026-12-18); SH5a passed on review with SH5a-fix (2026-12-18) |
| SH6 | Carrier returns, replacements and send-backs (section 4.5c, SH-T71 to SH-T83), in two parts. **SH6a** backend: return labels (pay on use), send-back labels, replacement by carrier, tracking of return labels, unused label cancel, lost return. **SH6b** screens and costs-by-zone report built and checked on review 2026-12-21, with the re-test of orders, returns and payouts. Passed on review 2026-12-21. | SH5 passed (2026-12-21) |

## 6. UI Tests Specification

### Group A — Zones (SH1)

- A1 Admin: create a zone with states and ZIP beginnings; a state that is already in another zone is refused and names that zone.
- A2 "Rest of USA" cannot be deleted; a zone set to "not delivered" blocks checkout with a clear message and a way to change the address.
- A3 Preview: address + weight + amount → zone, fee and days as in section 3.
- A4 Cart → checkout: changing the address changes fee and date; free from $X shows the old fee struck through; a free-shipping code still works.
- A5 Edit a zone price while a buyer is at the last step → the buyer sees the new total before paying. A placed order keeps its price.
- A6 Product page shows a delivery date for a signed-in buyer with a default address; without one it asks for the address.
- A7 Two admins edit the same zone → the second gets the conflict message.

### Group B — Boxes (SH2)

- B1 Items in one warehouse → 1 box. Items only in two → 2 boxes, shown at checkout as "Arrives in 2 boxes", one shipping fee.
- B2 Seller sees both boxes with their warehouse; packs one; prints a slip with only that box's items.
- B3 Delivery staff see two separate entries, each with one pickup place, its own box code and its own delivery code.
- B4 First pickup charges the card once; the second charges nothing. Order says "partly shipped", then "partly delivered", then "delivered".
- B5 Buyer, seller and admin order pages list the boxes with items, status and code.
- B6 The seller's money is released 7 days after the last box, not the first.
- B7 An order placed before the release opens and can be delivered as before.

### Group C — Partial shipments (SH3)

- C1 "Send the rest later": move 1 of 3 units; the new box has its own date. The buyer gets one notice.
- C2 Split is not offered for COD, for a packed box or for a replacement.
- C3 Second box cancelled after the first was delivered → refund as in section 3, credit note, commission back, order "delivered".
- C4 Second box late → the buyer can cancel just that box.
- C5 Second box fails 3 times → only its items are refunded; stock comes back after "received".
- C6 An item in the delivered box can be returned while the other box is still on its way.
- C7 Cash on delivery is off with the reason when a seller part needs 2 boxes.
- C8 The bank declines the refund of a box → "Needs attention", and the admin can ask again from the order page.

### Group D — Carrier (SH4, SH5)

- D1 Zone set to carrier: COD hidden at checkout; the order shows "Delivered by carrier".
- D2 Seller: "Get label" → card charged, label opens, box packed. Double click → one label, one charge.
- D3 Declined card → no label, "Payment declined", and the seller can cancel.
- D4 Void an unused label → cost reversed; a new label can be made.
- D5 Tracking test numbers: in transit, delivered, returned, failed → buyer page, seller page and bells follow; a repeated event changes nothing.
- D6 No scan in 3 days → seller reminder; 7 days → admin list (`no_scan`); in transit without news for 7 days → `no_news`.
- D7 Wrong address or no price → clear message, nothing charged. D8 Label above the limit → not bought, on the admin list.
- D9 Charged but not shipped: the buyer cannot cancel, the seller can and the buyer gets everything back. D10 Switch to own staff → the driver can take it, no second charge.
- D11 Seller "Pack" or "Pack all" on an order with a carrier box → "get the label for that box first"; nothing is packed.
- D12 Carrier account refused for the cheapest carrier → the label comes from the next carrier; the seller sees that carrier.
- D13 Label bought but the box not sent for 7 days → the job refunds the buyer in full; a box with a label is left alone.
- D14 Warehouse without a state → "update the warehouse address"; nothing charged.
- D15 Delivery staff never see a carrier box in Pickup, Mine or the admin delivery lists.
- D16 Admin "Carrier labels": list with cost and buyer fee, filters, "Needs attention (n)", still owed; Correction both ways; "Bill paid" of 0 or more than owed refused. Without `shipping:labels:read` no menu entry and the page is not found; without `shipping:manage` no buttons.
- D17 Checkout to a carrier zone: "Delivered by carrier", no cash ("a carrier delivers here and takes no cash"); a buyer who had chosen cash is moved back to card.
- D19 Scripted events on a bought label: TRANSIT → buyer, seller and admin pages say on its way and the carrier mail arrives; DELIVERED → delivered, points, return window; the same event again or an older one → nothing changes, only the history.
- D20 RETURNED → the box goes back to the seller and its items are refunded; FAILURE → "Needs attention" with the reason and a seller bell, no move.
- D21 Admin "Lost by carrier" with a note → the buyer is refunded for the box, the seller's balance stays as if delivered, the label cost stays; without `shipping:manage` no button and 403.
- D22 Webhook with a wrong token → 404; with a bad signature → 400; a live event with a test key → refused; nothing stored in any case.
- D23 Buyer order page of a carrier box: status in our words, scans with time and place, carrier link; it updates without a reload when an event arrives.
- D18 Buyer page of a charged carrier box: tracking number, no delivery code, no Cancel and one line why; the confirmed and on-its-way emails mention no driver and no code.

### Group E — Carrier returns (SH6)

- E1 Approved return in a carrier zone → the buyer downloads a label; scan and arrival move the return; inspection and refund as in `47`.
- E2 A replacement and a send-back in a carrier zone use a label.
- E3 Admin report: shipping fees, label costs and the difference per zone.
- E4 Carrier return page: "Preparing your label", then "Open label" (opens through a short link); no return code; steps move by scan (sent, arrived) without a reload; the seller sees the same steps.
- E5 Unused return label: reminder on day 10, cancelled as "not sent" on day 14; the buyer can ask again only inside the return window.
- E6 Admin returns console: way, label and its state; "Switch to own staff" on an approved carrier return without a scan puts it in the pickup pool; "Accept as lost" on a carrier return refunds the buyer and pays the seller (SH-D8).
- E7 A mixed return (items from a carrier box and an own-staff box) goes to the pickup pool.
- E8 Send-back by carrier: the seller gets the label from the return page; scan and delivery close the return; no driver text anywhere.
- E9 Seller send-back label: refused rate keeps the typed size; "Void label" only before the first scan, then a new label can be made; a label being bought appears without a reload.
- E10 Admin labels page: return and send-back labels are marked, link to their return; an unused return label has no cost, no correction and no void.
- E11 Shipping costs by zone: last 7 and 30 days, last month, own days (at most 366); the total equals the sum of the rows; own-staff zones show fees only; the CSV holds the same numbers; hidden without `shipping:labels:read`.

### Group F — Loading, Error & Network Resiliency

- F1 Slow API → skeletons on zones, boxes and tracking; the checkout fee shows a placeholder, never $0.
- F2 500 or malformed answer → localized message with Try again; the zone and split forms keep their input.
- F3 Offline → offline message on save, split, pack and get label; double click → one request.
- F4 Carrier service down → checkout still works; "Get label" says it can be tried again.
- F5 390 px and dark mode: zone form, box list, driver screens and tracking fit without sideways scroll.
- F6 SH6b screens (label card, send-back form, costs page): slow answer → skeleton or spinner and no old numbers; 500, malformed and offline each have their own message; typed values stay; a failed live re-read keeps the return page.

## 7. Risks

1. **SH2 changes the core order flow.** Protected by SH-T1 (money untouched), the fill of old rows, and a full re-test of orders, returns and payouts on review.
2. **The buyer is charged for a box that has not left** (SH-P7). Limited by the 5-day rule, the notice, and the automatic refund.
3. **Own staff across the USA:** if part 2 is late, admin must set the areas staff cannot reach to "not delivered".
4. **Labels can cost more than the fee.** Admin sees fee against cost per zone and can change the zone price.
5. **Missing weights** give wrong prices. Default weight and the Catalog health list reduce this.
6. **Tax origin:** the tax quote keeps using the default warehouse even when a box leaves from another one. Check with a tax adviser before launch.

7. **A label may be bought twice** when the provider does not answer. SH-T39 looks first and never buys blindly; the admin cost list shows every label.
8. **Signed webhooks need Shippo's sales team** (up to 10 business days). Ask early; needed before live mode.

Open for the owner before SH5a step 5: **who pays when the carrier loses a box?** Written as SH-D7 in section 4.5b with Claude's proposal (Shopnetic pays the seller).

9. **Tracking can be late or missing.** Test labels never move, so SH5 is checked with scripted events; the daily check covers lost webhooks; real tracking is first seen in live mode.

## 8. Not in this phase

Express or same-day delivery; delivery time slots; pickup points and hubs (`22` Q37); shipping abroad and customs (`38`, `22` Q38); seller-owned carrier accounts and seller prices; live carrier prices at checkout; box size (dimensional) pricing in our own zones; one box with items of several sellers; insurance.

## 9. Before SH4 the owner needs

A test account at the chosen service, its test key and webhook secret in `.env` (never in chat or git), and later, before live mode, who pays the provider's bill and how. Prices per label should be read from the provider's own page at that time.

## Changelog

- 2026-12-21 — SH6b fixes passed on review (Claude, commit 3e8d96ad). **Shipping SH0 to SH6 Shipped** (test mode). Open for launch: live carrier key, a real label PDF opened from the return page, C8 live.
- 2026-12-21 — SH6b checked on review (Claude, commit 4da3c8f5): all journeys, the cost report against the ledger, and the re-test of orders, returns and payouts pass. Two display fixes made after it (an opened return is scrolled into view for seller and admin; a failed label says "Nothing: not bought"), to be looked at on review.
- 2026-12-21 — SH6b built (Claude): carrier return screens for buyer, seller and admin, live return page (`return.updated`), return labels on the labels page, shipping costs by zone with CSV, UI tests E9 to E11 and F6, manual tests T560 to T569. Not yet checked on review.
- 2026-12-21 — SH6a passed on review (Claude, commit becf245c): own-staff switch, label file link, lost return with the seller paid back, day 10 reminder, day 14 cancel, send-back label with void and no-scan notice, replacement by carrier, refused quote on the attention list, notice texts. Not seen: the end of a send-back void (daily job).
- 2026-12-21 — SH6a steps 8–13 built (Claude): send-back labels, carrier replacements, switch to own staff, lost carrier return, attention, notices, return views and label files. Screens and the report are SH6b.
- 2026-12-21 — SH6 written as section 4.5c (SH-T71 to SH-T83) after a return-label probe (Claude, Shippo test key): pay-on-use return labels work when sent in the outbound direction with `is_return`; split into SH6a and SH6b. Owner decisions SH-D8 (Shopnetic pays the seller for a lost carrier return) and SH-D9 (14 days to send, reminder on day 10) confirmed the same day.
- 2026-12-21 — SH5b passed on review (Claude, commit 5b94eb2a): the "Last news" time shows. Admin dialogs and the seller page are left to the owner's manual tests T556 to T558.
- 2026-12-21 — SH5b checked on review (Claude, commit 15d7810d): not passed for one display bug. Scans, links, filter, live update on every scan, both seller notices, 390 px and dark mode work; "Last news" showed no time on the buyer, seller and admin pages (fixed in main, tests now check the time). Admin dialogs and the seller page not seen live (sign-in).
- 2026-12-21 — SH5b finished by Claude after agy stopped before the gates: live re-read on every scan (`suborder.tracking_updated`), admin error codes matched to the API (`CONFLICT`, `NOT_FOUND`), integration test rewritten (4 tests), same-frame double click and no-polling tests, every status has its own text, manual test commands fixed. Not yet checked on review.
- 2026-12-18 — SH5a with SH5a-fix checked on review (Claude, commit cbbf9bd8): passed. Live: late events keep DELIVERED (M1), a failure after delivery is ignored (L3), the lost-box money goes to the seller's available balance and equals a delivered box (H1), "Mark as checked" with its errors and audit (L1), one attention rule (L2), a stored but unqueued event is worked when the carrier repeats it (M2). By tests only: the daily re-queue of events older than 10 minutes and of failed jobs. M3 can only be proven with a live key. Order SN-261218-3D9QER, lost before the fix, keeps its old escrow entry on review (no backfill).
- 2026-12-18 — SH5a checked on review (Claude, commit 2361e5ad): not passed. The webhook, box moves, refunds and the lost-box refund work; open: the seller's lost-box money stays in escrow (H1), a late event overwrites the tracking status (M1), unqueued events are never worked (M2), the daily check's carrier code (M3), plus three small items. Fix batch SH5a-fix in `tmp/agy-shipping/SH5a-fix.md`.
- 2026-12-18 — SH5b built: `boxTrackingEventSchema` + `trackingUrl` + `trackingEvents` on buyer/seller/admin order boxes, `attentionReason`/`updatedAt`/`canMarkLost` on admin order boxes, `attentionReason` filter + `Mark as checked` modal on Admin Labels, `Lost by carrier` modal on Admin order page, `seller.carrier_no_scan` (bell+email) & `seller.carrier_problem` (bell) notices/templates, manual tests T552–T559.
- 2026-12-18 — SH5a-fix built: `carrier_loss` credits `seller_available` (H1), older events cannot overwrite `tracking_status` (M1), unprocessed webhooks & >10m stale events re-queued (M2), Shippo `/tracks/{carrier}` carrier token mapped + probed (M3), `POST /admin/v1/shipping/labels/:id/check` (L1), single SQL `attentionReasonSql` (L2), `FAILURE` after `DELIVERED` ignored (L3).
- 2026-12-18 — SH5a built: Shippo tracking probe (all must-haves passed), `shipping.tracking_event` & label tracking columns (migrations `20270119100000`, `20270119100100`), `parseTrackingEvent` / `getTracking`, webhook with constant-time token + HMAC, `carrier-tracking` job, shared `markBoxPickedUpByCarrier` / `markBoxDelivered`, daily tracking check & 3-day no-scan reminder, attention reasons, `POST /admin/v1/shipping/boxes/:id/lost` + `carrier_loss` journal (SH-D7), `carrier:send-event` script. Verified by unit, HTTP, integration, 5 mutation proofs, and local scratch stack run. Not yet checked on review.
- 2026-12-18 — SH4a and SH4b passed on review (Claude): API 29/29 and the screens (seller "Get label", admin "Carrier labels", order page and zones, buyer page in dark mode and at 390 px). SH5 written as section 4.5b (SH-T59 to SH-T70), split into SH5a and SH5b; open owner decision SH-D7 (lost box) with a proposal; UI tests D19 to D23 added.
- 2026-12-18 — SH4b built (Claude): zone way and label limit screens, no cash in a carrier zone, seller "Get label" and void, admin "Carrier labels" with corrections and bills, "Switch to own staff", buyer texts and carrier emails. No migration. New error code `CARRIER_BILL_ABOVE_OWED`, new notice cases `buyer.order_confirmed.carrier` and `buyer.parcel_picked_up.carrier`. UI tests D16 to D18 added; manual tests T538 to T551. Not yet checked on review.
- 2026-12-17 — SH4a steps 4 to 6 built (Claude): operations, cancel rule, API, shared staff filter, jobs, boot check; migration `20270118100200` (`fallback_rates`). New error codes `LABEL_SENDER_INVALID`, `PAID_NO_CANCEL`, `LABEL_NOT_FOUND`. UI tests D11 to D15 added. Not yet checked on review.

- 2026-12-17 — SH4a steps 1 to 3 built (Claude): probe against Shippo's test API (every must-have passed), table `shipping.label`, label limit, carrier journal types and accounts, `CarrierProvider` with Shippo and a fake, `chooseRate`, the switch. From the probe: SH-T39 addition (the same rate can be bought twice), SH-T42a (try the next carrier when the carrier account refuses), the sender email and phone are required. Not wired into api and workers yet.
- 2026-12-17 — Owner: the carrier part is wanted before launch. Section 4.5a written (SH-T32 to SH-T58) after reading Shippo's documentation; SH4 split into SH4a and SH4b. Changes to 4.5: the price is asked before the card is charged, weight corrections are entered by hand, events in test mode come from a script.
- 2026-12-17 — SH0 to SH3 checked on review (edee6b1d, Claude) with Stripe test mode: no fixes needed. Live: A1 to A7 (A5 over the API), B1 to B5, B7 (an old cash order), C1, C3 to C7, the 7-day rule, emails, credit notes, ledger balance, 500 and offline on the return form. B6, C2 and the slow API by tests or the local run. Not run: C8, because it needs the Stripe CLI to pass on the webhook. The storefront ran from main against the review API: its dev cache on review hangs.
- 2026-12-17 — SH3 built: split, cancel, send back and refund of one box, returns per arrived box, no cash with several boxes. Group C1 to C7 and F1, F2, F3, F5 run on a local scratch stack in a headless browser with the fake payment provider (500 answered in the page; first two failed visits dated back). The 7-day job, the emails and C8 by tests only. Not yet on review.
- 2026-12-16 — SH2b built: boxes on the seller, delivery, admin, buyer and checkout screens. Group B1 to B5 and F1, F2, F3, F5 run on a local scratch stack (offline simulated in the page; second box taken, picked up and delivered over the API); B6 by integration test; B7 only on review. Not yet on review.
- 2026-12-16 — SH2a built: several boxes per seller part with their own status, code, courier and slip; one charge at the first pickup; jobs and emails per box. No screen changed yet. Integration tests only, not live.
- 2026-12-16 — SH1 built: zones screen with preview, zone price and "not delivered" in cart and checkout, snapshot, delivery date on product, cart, checkout and order pages, missing weights. Group A and F1, F2, F3, F5 run on a local scratch stack (F3 offline simulated in the page); not yet on review.
- 2026-12-16 — SH0 built: zone table with "Rest of USA" at today's price, box columns, `parcel_line` with the check at commit, zone snapshot columns, fill of old boxes, `resolveZone` / `zonePrice` / `totalWeightG` (contracts), `planBoxes` (API), permissions `seller:shipments:manage` and `shipping:labels:read`. Tried on a copy of the review data: 55 boxes, all match their seller part. SH-P1–SH-P14 accepted with the start of SH0.
- 2026-12-16 — Plan written. Owner decisions SH-D1–SH-D6 (both own staff and carrier, zone decides, own staff first, no COD by carrier, return labels, one multi-carrier service). Proposals SH-P1–SH-P14 wait for the owner. SH-P10 changes the charge moment for carrier boxes from the first scan to the label.
