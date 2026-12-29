# 42 — Order Lifecycle, Delivery, COD and Ledger

> Owner: product owner · Written 2026-11-24 · Status: **built** (OL-1 to OL-10). Open review rows are in section 13
> Runs after Phase 14.5 and before Phase 15 (reviews).
> Related: `12` (order states), `13` (money), `05` section 4 (seller), `03` (roles), `15` (notifications), `31` (jobs), `35` (reviews), `39` (shipping), `41` (manual tests).
> Where this file and an older document disagree, this file wins.

Owner decisions here are numbered OL-D1 … OL-D27; batches OL-1 … OL-10. Column "#" in section 1 is that decision number.
Notation: "parcel" = everything one seller sends for one order (a sub-order). "Hold" = card authorization. "Capture" = taking the money.

## 1. Owner decisions (2026-11-24)

| # | Decision |
|---|---|
| OL-D1 | Seller confirms each order by hand; each seller can switch on auto-accept |
| OL-D2 | Seller can cancel with a reason any time before pickup |
| OL-D3 | Own delivery staff only (new role). No carriers, no tracking numbers; each parcel gets its own code |
| OL-D4 | Delivery staff share one list and take parcels; admin can reassign |
| OL-D5 | Card is captured when staff pick the parcel up; that is also "shipped" |
| OL-D6 | Only staff mark delivered. Never automatic; overdue parcels are listed |
| OL-D7 | Proof: paid online -> receiver name + 6-digit code shown to the buyer. COD -> receiver name + cash collected, no code |
| OL-D8 | No code available -> finish with receiver name + reason, flagged and audited for admin |
| OL-D9 | Failed delivery: up to 3 attempts with reasons, then return to seller + refund (amount: OL-D25); stock returns when the seller confirms receipt |
| OL-D10 | Hold about to expire and not picked up: remind 2 days before, cancel 12 h before (void, stock back). Payment reference stored for later re-authorization |
| OL-D11 | handlingDays limited to 5 everywhere (was 30) |
| OL-D12 | Buyer cancels a whole parcel, until packed; also when packed if the order is late |
| OL-D13 | Late (not packed by ship-by): red label, reminder the day before and on the day, buyer may cancel, recorded for a future seller score. No penalties |
| OL-D14 | Full double-entry ledger + seller balance page. No payouts yet (Stripe Connect) |
| OL-D15 | Commission 10% of items (not shipping, not tax); per-seller override kept; rate saved on each sub-order at placement |
| OL-D16 | Escrow 7 days after delivery. Tax goes to a platform tax account (D4). Platform absorbs card fees |
| OL-D17 | Platform delivers, so the shipping fee is platform revenue |
| OL-D18 | Platform sets one shipping price (flat + free-over) per parcel. REPLACES D5 (there is no seller shipping screen today) |
| OL-D19 | Whole USA, no area limits in this phase |
| OL-D20 | Cash on delivery included in this phase (resolves Q15) |
| OL-D21 | Email + bell (checked every 30–60 s) in seller and buyer apps. No sockets |
| OL-D22 | 21 old review orders: one-time script run by the owner, no emails |
| OL-D23 | COD has no amount limit (config value, empty = no limit) |
| OL-D24 | 2 unpaid COD parcels (refused or 3 failed attempts) hide COD for that buyer until an admin clears it |
| OL-D25 | Paid parcel refused by the buyer at the door: refund items + items tax, keep shipping + shipping tax. Every other failure reason: full refund |
| OL-D27 | Platform shipping price at start: $4.99 per parcel, free when the parcel's items reach $50.00 |
| OL-D26 | Delivery staff live in the admin app, phone first, staff plane with TOTP |

## 2. Flow

```
pending -> confirmed -> packed -> picked_up -> delivered
   |           |           |          |
   |           |           |          +-> returning -> returned      (3 failed attempts or refused; card: refunded at "returning")
   +-----------+-----------+-> cancelled                              (before pickup only; card: void)
```

| Step | Who | Card order | COD order |
|---|---|---|---|
| confirm | seller / auto-accept | | |
| pack | seller | closes normal buyer cancel | same |
| take | delivery staff | parcel assigned to one person | same |
| pick up | that staff member, scans or types the parcel code | capture, then picked_up | picked_up (no money) |
| attempt failed | staff + reason | count 1..3 | same |
| deliver | staff | code + receiver name | exact cash confirmed + receiver name |
| return to seller | staff after 3rd failure (or wrong address / refused: at once) | refund (OL-D25) | nothing to refund |
| received back | seller | stock back (or "damaged": no stock) | same |

Parent order status is calculated from its sub-order statuses via `rollupOrderStatus`:
- Drop cancelled and returned parts ("active" = the rest).
- If empty: `placed`.
- If no active parts remain:
  - all cancelled -> `cancelled`
  - all returned -> `returned`
  - mix of cancelled and returned -> `closed`
- All active delivered -> `delivered`
- Some delivered -> `partially_delivered`
- All active picked_up/returning -> `shipped`
- Some active picked_up/returning -> `partially_shipped`
- Else -> `placed`

## 3. Cash on delivery — rules

- Buyer chooses "Cash on delivery" at checkout; email must be verified; no amount limit (OL-D23); whole order is COD, not mixed.
- Each parcel is paid separately at the door, exact amount shown to staff; no change rounding, no partial payment.
- No hold, so no expiry: a COD parcel not picked up within 7 days is cancelled the same way.
- Refused or 3 failed attempts counts against the buyer: 2 unpaid COD parcels -> COD hidden for that buyer until an admin clears it.
- Cash: staff see "cash to hand in"; a staff member with `cash:receive` confirms the amount; a difference is recorded, never edited away.
- Money is in the ledger as "cash with staff" until handed in. Escrow release to the seller needs delivered + 7 days AND cash handed in.

## 4. Ledger

Accounts: gateway_clearing, cash_with_staff:{account}, cash_office, cash_difference, escrow:{seller}, seller_available:{seller}, seller_receivable:{seller}, seller_reserve:{seller} (payout reserve, `45` PO-T2), commission_revenue, shipping_revenue, tax_payable, promotion_expense (`expense`), card_fee_expense (`expense`), chargeback_hold, dispute_fee_expense (`expense`), buyer_wallet:{buyer} (`liability`, the buyer's Shopnetic wallet), wallet_reserved (`liability`, wallet money of placed parcels before their paid moment), wallet_cashout_clearing (`asset`, cash-outs paid by hand outside Shopnetic) — wallet accounts from `47` RT4. Carrier accounts from `50` SH4a: carrier_cost_expense (`expense`), carrier_payable (`liability`), carrier_paid_clearing (`asset`), with the journals carrier_label, carrier_label_void, carrier_adjustment and carrier_bill_paid (`50` SH-T50; no seller or buyer account takes part). Booked since SH4a steps 4 to 6: carrier_label when a label is bought (refType `label`, one per label), carrier_label_void only when the carrier confirms the void, carrier_adjustment for a weight correction typed by an admin, carrier_bill_paid when an admin records a carrier bill paid outside Shopnetic. Since SH5a (`50` SH-D7, SH-T66, SH5a-fix): `carrier_loss_expense` (`expense`) and journal `carrier_loss` (Dr `carrier_loss_expense` / Cr `seller_available:{seller}`) when admin marks a carrier box lost so the seller ends as if delivered and released; shared `markBoxDelivered` and `markBoxPickedUpByCarrier` in `packages/payments` (SH-T63).
Every journal balances (checked in code AND by a database constraint trigger); entries are never updated or deleted; corrections are reversal journals.

Example SN-261124-A0VA52 (items 19.99, shipping 4.99, tax 2.06 = 27.04):

| Event | Debit | Credit |
|---|---|---|
| Pickup (card capture) | gateway_clearing 27.04 | escrow 19.99, shipping_revenue 4.99, tax_payable 2.06 |
| Pickup with coupon (platform_disc P, seller_disc S) | gateway_clearing (total), promotion_expense P | escrow (items - S), shipping_revenue, tax_payable |
| Pickup with free-shipping code (platform ship disc PS, seller ship disc SS) | gateway_clearing (total), promotion_expense P + PS | escrow (items - S - SS), shipping_revenue (full shipping), tax_payable |
| Card fee (with Stripe pickup capture, when fee is known) | card_fee_expense (fee) | gateway_clearing (fee) |
| COD delivered instead | cash_with_staff 27.04 (or total) | same three (plus Dr promotion_expense P if coupon) |
| Cash handed in | cash_office 27.04 | cash_with_staff 27.04 |
| Commission (with the sale) | escrow 2.00 (or commission on items - S) | commission_revenue 2.00 |
| Release, 7 days after delivered | escrow 17.99 (or items - S - commission) | seller_available 17.99 |
| Refund, failed delivery | escrow 19.99 (or items - S), shipping_revenue 4.99, tax_payable 2.06; commission reversed | gateway_clearing 27.04 (or total), promotion_expense P |
| Refund, buyer refused | escrow 19.99 (or items - S - SS), tax_payable 1.65 (tax of discounted items), seller_available SS (seller-paid free shipping stays with the seller); commission reversed | gateway_clearing 21.64 (platform keeps 4.99 + 0.41 tax), promotion_expense P (PS stays as expense: the parcel was carried) |
| Chargeback opened (full) | chargeback_hold (disputed amount), dispute_fee_expense (fee) | gateway_clearing (amount + fee) |
| Chargeback won | gateway_clearing (returned amount + returned fee) | chargeback_hold (amount), dispute_fee_expense (returned fee, if any) |
| Chargeback lost (in escrow) | escrow (items - S - SS - commission), commission_revenue (commission), shipping_revenue, tax_payable | chargeback_hold (disputed amount), promotion_expense (platform promo, when present), points_liability (points, when present) |
| Chargeback lost (already released) | seller_receivable:{seller} (items - S - SS - commission), shipping_revenue, tax_payable, commission_income | chargeback_hold (disputed amount) |

Wallet journals (`47` RT4): placement `wallet_spend` buyer_wallet → wallet_reserved (the parcel's wallet share); at the paid moment the sale journal debits wallet_reserved for that share and gateway_clearing (or cash) only for the rest; a cancel before the paid moment `wallet_spend_reversal` wallet_reserved → buyer_wallet; a refund credits buyer_wallet with its wallet part (pro rata, COD and wallet-only parcels wholly) instead of gateway_clearing; a cash-out marked paid `wallet_cashout` buyer_wallet → wallet_cashout_clearing. A card parcel paid wholly by the wallet has a capture of 0 with no authorization as its paid moment.

Payout journals (reserve hold and release, owed offset, transfer, transfer reversal, paid outside Stripe, Stripe top-up) are in `45` section 3.2. A release may be followed by a `reserve_hold` journal in the same transaction when the seller has a reserve.

Commission is rounded half-up to the cent per sub-order. Card fee: recorded with Stripe later (platform absorbs).

The database refuses: an unbalanced or empty journal (at commit), any update / delete / truncate, and entries added after the journal's transaction.
A journal is identified by (type, ref_type, ref_id): posting it again writes nothing, posting it with other lines is an error. Wrong journals are corrected with a `reversal`.
Posting rule: one parcel per transaction, READ COMMITTED; a deadlock or write conflict rolls the whole transaction back and is retried.
Orders without a saved commission (placed before OL-1a) cannot be posted.
Tax of a refused parcel: items tax = tax x items / (items + shipping), half-up; `order_line.tax_minor` also contains shipping tax and is not used.

## 5. Safety rules

- Every outside payment call: (1) row lock + check + write `pending` with an idempotency key, commit; (2) call provider; (3) second transaction writes result, ledger, event, outbox, audit together.
  A crash leaves `pending`; `payment-settle-sweeper` repeats with the same key. While pending, pickup / cancel / refund on that parcel answer 409.
- Lock order: sub-order, then authorization. Keys: `capture:{subOrder}:{n}`, `refund:{subOrder}:{n}`, `void:{authorization}:{n}`; n grows only after a FINAL refusal. A timeout or error is "unknown", never a refusal.

| Operation | Allowed when | Final refusal | Success |
|---|---|---|---|
| capture | card, authorization `authorized` and not expired, parcel not cancelled, saved commission, at most 3 tries | capture `failed`, hold stays | capture `succeeded`, authorization `captured`, sale + commission journals |
| void | authorization `authorized`, no capture pending or done (voided, or the hold has run out = already done, no provider call) | back to `authorized`, logged and audited | `voided`, no journal |
| refund | capture `succeeded`, money not released, not more than captured; one per parcel | refund `failed` until an admin asks again | refund `succeeded`, refund + commission reversal journals |

  The capture result also writes the pickup (same transaction, also when the settle job finishes it). Void and refund do not change the parcel status. Payment events are hidden from buyer views.
- Ship vs cancel: the row lock decides; exactly one wins. All changes use `expectedUpdatedAt`.
- A carrier label (`50` SH4a) charges the card before anything has left: capture on the carrier box, under the lock order sub-order, labels, authorization. `saveCapture` moves only own-staff boxes. Cancelling a part then follows `cancelPathOf`: not charged → void of the hold (as before); charged → the whole part is refunded with shipping and tax (seller, admin, deadline job); the buyer cannot cancel (`PAID_NO_CANCEL`); the order view says so with `paidNoCancel` (`50` SH4b). Open labels are closed or voided in the same transaction; a label being bought blocks the cancel (409).
- Capture declined at pickup: staff are told NOT to take the parcel; it stays packed; seller, buyer and admin are notified (mails: OL-5); buyer may cancel.
  After the 3rd decline, or when the hold has run out, it leaves the delivery lists and the assignment is removed; the seller sees "Payment declined" and can cancel.
- Delivery code: 6 digits, random, stored encrypted only (a hash of 6 digits is found by trying all; `code_hash` stays unused), max 5 wrong tries per attempt, never sent to staff or seller APIs.
- Buyer data: seller sees name and city only (they no longer ship); delivery staff see name, address, phone for parcels they have taken; hidden again 30 days after delivery.
- Delivery staff are staff-plane accounts: invite only, TOTP, permissions `order:deliver` only. Cash office: `cash:receive`. Nobody can confirm their own cash.
- Packed but not picked up in time is NOT the seller's lateness; it shows to admin as "waiting for pickup", red 48 h before hold expiry.

**Parcels paid wholly with the wallet (owner, 2026-12-29, RV-66).** They have no card hold that runs out. If such a parcel is
not picked up within 7 days after placement (`WALLET_UNPICKED_CANCEL_DAYS`), the hourly deadline job cancels it with reason
`late`; the wallet money and the stock go back. Digital parts are not included, they have their own charge job.

**Ship-by reminder (RV-138).** One per seller, kind of day and run, with the number of orders and up to 10 order numbers,
linked to the To pack tab.

## 6. Data model (expand-only; approved)

| Change | Detail |
|---|---|
| `SubOrderStatus` add | confirmed, packed, picked_up, delivered, returning, returned, cancelled |
| `OrderStatus` add | partially_shipped, shipped, partially_delivered, delivered, cancelled, returned, closed |
| `orders.order` add | payment_method_type (card, cod; default card) |
| `sub_order` add | ship_by, confirmed_at, packed_at, picked_up_at, delivered_at, cancelled_at, returned_at, late_at, ship_by_reminded_day_before_at, ship_by_reminded_day_of_at, cancelled_by, cancel_reason, cancel_note (500), commission_bps, commission_minor |
| new `orders.parcel` | sub_order_id UNIQUE, parcel_code UNIQUE, assigned_to, assigned_at, code_hash, code_encrypted, code_tries, received_by (100), without_code_reason, flagged_at, proof_type (code, override, cod_cash) |
| new `orders.delivery_attempt` | parcel_id, attempt_no, staff_account_id, outcome, reason, note (500), created_at; UNIQUE (parcel_id, attempt_no) |
| new `payment.capture`, `payment.refund` | sub_order_id, amount_minor (refund also reason), status (pending, succeeded, failed), provider_ref, idempotency_key UNIQUE, attempts, failure_code |
| `payment.authorization` | status add captured, expired, void_pending; payment_method_ref, updated_at, expiry_reminded_at |
| new schema `ledger` | account (code UNIQUE, type, owner), journal (type, ref_type, ref_id, UNIQUE per ref + type), entry (journal_id, account_id, debit_minor / credit_minor, checks) |
| new `payment.cash_collection`, `payment.cash_handin` | sub_order_id UNIQUE, staff, amount, handin_id; hand-in: id from the client, staff, expected, received, difference, note, confirmed_by (checks: not one's own, a difference needs a note) |
| new `orders.cod_unpaid` | sub_order_id, account_id, reason, cleared_at, cleared_by, clear_note; 2 that are not cleared = blocked |
| new `identity.notification` | account_id, type, payload, read_at; index (account_id, read_at, created_at desc) |
| `seller.shop` add | auto_accept_orders boolean default false |
| new `orders.platform_shipping` | flat_rate_minor, free_over_minor, currency, updated_by; `seller.shipping_policy` kept, no longer read or seeded |
| `order_event` add | actor_type, actor_account_id |
| Roles / permissions | Role DELIVERY_STAFF; order:deliver, cash:receive, shipping:manage, ledger:read |

## 7. API (contracts first; approved)

| Endpoints | Permission |
|---|---|
| GET /seller/v1/orders, /:id; POST /:id/confirm, /pack, /cancel; /received-back (OL-4); GET/PUT /seller/v1/order-settings (auto-accept); GET /seller/v1/balance, /balance/entries | seller.order:fulfil, own only; balance: seller owner |
| POST /orders/v1/me/orders/:no/sub-orders/:id/cancel; GET order detail gains status, timeline, delivery code | buyer, own only |
| GET /delivery/v1/parcels (pool, mine), /:id; POST /:id/take, /release, /pickup, /attempt-failed, /deliver, /return; GET /delivery/v1/cash | order:deliver |
| GET /admin/v1/orders (q, status), /:id; POST /admin/v1/orders/parcels/:id/cancel, /send-back; GET /admin/v1/deliveries (`active`, `attention`, `waiting_pickup`, `overdue`), POST /admin/v1/deliveries/:id/reassign, /refund, /flag-check; POST /admin/v1/cash/handins; GET /admin/v1/ledger; GET/PUT /admin/v1/shipping-price | order:manage, cash:receive, ledger:read, shipping:manage |
| POST checkout sessions / place accepts payment method `cod` | buyer |
| GET /notifications/v1, unread-count; POST read | signed in |

Unknown or foreign ids -> 404. 409 CONFLICT, INVALID_TRANSITION, PAYMENT_PENDING; 402 CAPTURE_FAILED; 422 CODE_INVALID, CODE_LOCKED.

## 8. Screens

- Seller: Orders (tabs To confirm / To pack / Waiting for pickup / With delivery / Delivered / Cancelled / Returned), detail, Balance, auto-accept switch, bell.
- Buyer: order detail with one card per seller (status, timeline, delivery code after pickup, Cancel), COD at checkout, bell.
- Delivery staff (admin app, 390px first): To pick up / Mine / Cash. Big buttons, works on a phone.
- Admin: Orders, flagged and overdue deliveries, cash hand-in, shipping price, ledger view.
- All: skeleton, empty, error + retry, offline (buttons off), stale (409 -> that row refreshes). Rows update one by one, no list reload.

Delivery staff, 390:
```
[To pick up 6] [Mine 4] [Cash $81.12]
Parcel P-7F3K2   Shopnetic Retail, Austin
 2 items         Waiting since Nov 25
                              [Take]
-- Mine --
P-7F3K2  Jane Buyer, 123 Market St, SF   [Call]
 COLLECT $27.04 CASH        attempt 1 of 3
 [Delivered]            [Could not deliver]
```

Seller orders as built (OL-3):
- "Mark as packed" creates the parcel with its code (P- and 5 characters, without 0 O 1 I L) and shows it; the seller writes it on the box.
- Seller cancel is done at once: status, stock, event, outbox, audit and `void_pending` in one transaction; the bank is called afterwards and the settle job finishes what stays open. A bank that refuses never un-cancels the order.
- Units go back to the rows they came from (reservation `committed` -> `released`), not for out of stock / damaged.
- The seller sees name, city, items, commission; never address, shipping, tax, total paid or payment events. Ownership decides while the seller is suspended (the suspension takes the grant away); an approved seller also needs `seller.order:fulfil`.
- "Late" is worked out from ship-by until OL-7 stores it. The seller's cancel note is not in the buyer event. Storefront status texts and mails come in OL-5.

Delivery screen as built (OL-4a), admin app `/deliveries`, role DELIVERY_STAFF only (others get 404; the API asks `order:deliver`):
- The list shows packed, untaken parcels that can be paid: shop, warehouse addresses of the reserved units, city and state of the buyer. Name, address and phone only for my own parcels.
- The parcel code is not shown to staff before pickup (this replaces the sketch above): it has to be read from the box, typed or scanned. After pickup it is shown.
- Take, give back and pickup need no `expectedUpdatedAt`: under the row lock "nobody has it" / "it is mine and packed" is the check. Asking again after a lost answer is fine.
- Pickup answers: paid (take it), declined (do not take it, may be tried again), blocked (do not take it, gone from the list), checking (wait; asked every 3 s, the settle job finishes it and the parcel becomes picked up for the same person). While checking it cannot be given back or cancelled.
- Camera: `jsqr`, loaded when the camera is opened; needs https or localhost; pictures stay on the phone. The seller prints the label (QR + code + order number, buyer name and city) from `/orders/[id]/label` while the order is packed.

At the door as built (OL-4b, owner decisions 2026-11-25):
- Delivery code: made when the buyer first opens the order page after pickup (the settle job has no key), shown there until delivered, card orders only, also for parcels picked up before. Removed from the database at delivery.
- Deliver: receiver name and code, or name and a reason (flagged, audited). 5 wrong codes lock the code until the next visit; the way with a reason stays open. Cash on delivery: OL-6 below.
- Failed attempts: the request carries its attempt number, so sent twice it counts once. At least 4 hours apart. Refused, wrong address and damaged go back at once, at any time; so does the 3rd failure.
- Going back, attempt, event and the `pending` refund are one transaction; the bank is called afterwards and the settle job finishes what stays open. Refused: without shipping; everything else: full. COD: no refund.
- While going back staff see the shop address and no longer the buyer's. It stays in "Mine" until the seller confirms. The attempt note is for staff and admin only.
- Received back (seller): fine = units go back to the rows they came from; damaged = they do not. The refund does not wait for it.
- All parcels (admin, `order:manage`, `/deliveries`): "On the way" and "Needs attention" (delivered without code, refund declined). No buyer name, address or phone. Reassign to active delivery staff; to nobody only before pickup; not while the bank is asked. A declined refund can be asked again with the same amount. Marking a flag as checked comes with OL-7.
- Endpoints: `GET /admin/v1/deliveries`, `/staff`, `/:id`; `POST /:id/reassign`, `/:id/refund`. `POST /delivery/v1/parcels/:id/return` from section 7 is not needed. New codes: 422 CODE_LOCKED, 409 ATTEMPT_TOO_SOON.

Buyer as built (OL-5, owner decisions 2026-11-25):
- Order page: one card per parcel with its status, steps with dates, a history that opens, the delivery code and "Cancel parcel". Cancelled parcels and those going back show a text instead of the steps. The list shows the parent status.
- Cancel: reason required ("Late" only when it is late, checked by the API), note optional and read by the seller; `expectedUpdatedAt`; lost races get 409 and the page shows the latest state. Stock always goes back.
- Late for the buyer: ship-by has passed and it is not picked up, whoever caused it. A packed parcel may be cancelled when late or when the card was declined at pickup (section 5). Seller "Late" stays "not packed by ship-by".
- The parcel answer gains `late`, `paymentFailed`, `canCancel`, `refund`, `cancelledBy`, `returnedAt`, `updatedAt`. A declined refund is shown as still on its way. Payment summary keeps the totals of the placed order.
- Cancel, event, outbox and audit are shared by seller and buyer (`sub-order-change.ts`).

Cash on delivery as built (OL-6, owner decisions 2026-11-25):
- Checkout: the session answer has `cod` (available, email_unverified, blocked, over_limit). Blocked: not shown at all. The other two: shown, off, with the reason. Checked again at placement (409 COD_NOT_AVAILABLE with `cod`; the stock stays held). No hold is made. Limit: `COD_MAX_ORDER_MINOR`, empty = none.
- The payment step, order page, confirmation page and confirmation email say the exact amount, per parcel when there are several.
- Deliver: receiver name and the exact amount, confirmed with a tick; no code. Status, cash with staff, sale and commission are one transaction. A card parcel never takes cash, a cash parcel never a code; the amount is the parcel total less any wallet part, and a cash parcel the wallet paid in full takes no cash and is delivered with the buyer's code (plan/47 RT4).
- Cash tab of delivery staff (`GET /delivery/v1/cash`): total, parcels, the last 10 hand-ins without the office's note.
- Cash page (`/cash`, Admin and Super Admin): With staff, Hand-ins, Blocked buyers. `cash:receive`: `GET /admin/v1/cash/holders`, `/holders/:id`, `/handins`, `POST /handins`. One hand-in covers all cash of that person. Another amount than expected needs a note and goes to `cash_difference`; the parcels count as handed in. Own cash: 403 OWN_CASH (code and database). The request carries its id (sent twice = once) and the amount seen (changed = 409). It cannot be changed afterwards.
- Block: counts refused parcels, and those going back after the 3rd visit whose last reason is nobody home or wrong address. Damaged, unsafe, other and a wrong address before the 3rd visit do not count. Running orders are not touched. `order:manage`: `GET /admin/v1/cod-blocks`, `POST /:accountId/clear` with a note, for exactly the parcels the admin saw. Audited.
- 7 days without pickup: OL-7. Release only after hand-in: OL-9.

Admin orders as built (OL-7a, owner decisions 2026-11-26):
- Orders page (`/orders`, Admin and Super Admin; the API asks `order:manage`): newest first, search by a part of the order number or the buyer's email, filter by order status, "Late" and "Cash on delivery" labels. Search and filter are kept in the address.
- Order page (`/orders/[id]`): the buyer's name, address, phone and email (admins see all of it; actions are audited, opening is not), totals, one card per parcel (lines, pack-by, parcel code, who has it, commission, attempts with notes, delivered without code, cancel reason, refund) and the history with the staff notes.
- Cancel, before pickup: reason (`staffCancelReasonSchema`) and a note (3 to 500) are required. Same path as a seller cancel: hold released after the commit, stock back except out of stock and damaged, buyer and seller emailed. The note is in the history and the audit only; the seller sees the reason. Refused while the bank is asked (409 PAYMENT_PENDING) and after pickup.
- Send back, after pickup ("Stop and send back"): reason (damaged, wrong item, buyer asked, other) and a note. Same way back as a failed delivery: going back, full refund (card), the staff member keeps the parcel until the seller confirms it. No attempt is written and cash on delivery is not counted as unpaid. Buyer and seller emailed ("stopped"); the note is never in an email.
- Both carry `expectedUpdatedAt`; sent again they get 409 CONFLICT and the page shows the newest state.
- "Needs attention" on All parcels: "Mark as checked" for a parcel delivered without the code (`parcel.flag_checked_at`, `flag_checked_by`; asked twice = once; audited `orders.parcel_flag_checked`). A declined refund stays until it is refunded. Each parcel links to its order.
- Old orders (OL-D22): `pnpm --filter @shopnetic/api old-orders` lists the open parcels without a saved commission; `--apply` cancels them (system, reason other, hold released, stock back, no emails). Delivered or cancelled ones stay. Run once by the owner.

Deadlines and reminders as built (OL-7b, owner decisions 2026-11-26):
- Hourly `order-deadline-sweeper` (`apps/workers`): skips orders placed before `ORDER_DEADLINE_START_AT` (if set) or without saved `commission_minor`.
  1. Sets `late_at` on `pending`/`confirmed` sub-orders once `ship_by` has passed.
  2. Sends seller ship-by reminders (`suborder.ship_by_reminder`, day before and day of `ship_by`, UTC) once per window (`ship_by_reminded_day_before_at`, `ship_by_reminded_day_of_at`).
  3. Sends card hold-expiry reminder (`payment.hold_expiring`, 48 h before `auth_expires_at`, once via `expiry_reminded_at`): to the seller if not yet packed, to admins (`order:manage`) if already packed.
  4. Auto-cancels card parcels 12 h before `auth_expires_at` (`reason: hold_expired`, voids hold, returns stock) and cash-on-delivery parcels 7 days after `order.placed_at` (`reason: late`, returns stock).
- Daily 9:00 UTC `order-overdue-daily` (`apps/workers`): emails admins (`order:manage`) when at least one `picked_up` parcel is 5+ days past `picked_up_at`, linking to `/deliveries?view=overdue`. Sends nothing when 0 overdue parcels exist.
- Admin `/deliveries` tabs: `On the way`, `Needs attention`, `Waiting for pickup` (packed parcels; red badge within 48 h of hold expiry + expiry timestamp), and `Overdue` (picked up 5+ days ago, red `Overdue` badge).

### Jobs and emails

| Job | Every | Does |
|---|---|---|
| payment-settle-sweeper | 1 min | Repeats pending captures, voids and refunds with the same key |
| order-deadline-sweeper | 1 h | Late flag, reminders, cancel before hold expiry (card) or after 7 days without pickup (COD), admin overdue mail. Ignores orders placed before OL-7 |
| escrow-release | 1 h | Moves escrow to available after 7 days, COD only when the cash is handed in |

Emails (OL-5, updated in Batch 5 to route buyer/seller notifications through `QueueName.NOTIFICATION_DISPATCH` with DB-backed templates seeded from `order-notices.ts` and code text as fallback): buyer: confirmed by hand, on its way (with where to find the code), delivered, attempt failed, stopped by support, cancelled, refunded, card declined. Seller: new order, cancelled by buyer / system, parcel coming back, card declined. Admins with `order:manage`: card declined (direct mail, no preferences). Card declined is sent for the first and the last try only. An order that was accepted automatically sends no "confirmed" in-app notification. Transactional emails are always sent (locked in preferences); `in_app`, `push`, and `sms` follow recipient preferences and quiet-hours deferral. The delivery code and staff notes are never in any template variable or email.
OL-7: seller ship-by tomorrow and today, hold expires in 2 days; admin daily overdue list. Each event sends once (outbox id is the job id, kept 7 days). The code itself is never in an email.

## 9. Batches (one commit each; verified on review before the next)

| Batch | Content | Status |
|---|---|---|
| OL-1a | Migrations, contracts, state rules, event-name fix, handlingDays 5, commission snapshot, auto-accept at placement | Done |
| OL-1b | Platform shipping price: table, API, admin setting, checkout | Done |
| OL-2a | Ledger schema + service in new shared package `packages/payments` (no payment calls) | Done |
| OL-2b | Capture / void / refund in provider + fake, settle sweeper | Done |
| OL-3 | Seller orders: list, detail, confirm, pack, cancel, auto-accept | Done |
| OL-4a | Delivery role, To pick up / Mine, take, give back, pickup with capture (type or scan), parcel label | Done |
| OL-4b | Attempts, deliver with code, return and refund, received back, admin reassign | Done |
| OL-5 | Buyer: statuses, timeline, code, cancel; emails for all steps | Done |
| OL-6 | COD: checkout, collection, hand-in, limits and blocks | Done |
| OL-7a | Admin orders (list, search, detail with buyer), cancel before pickup, send back after pickup, flag checked, old-orders script | Done |
| OL-7b | Deadline sweeper, late flag, reminders, hold-expiry and COD 7-day cancel, admin overdue list and 9:00 daily mail | Done |
| OL-8 | Bell + notifications (seller, buyer) | Done |
| OL-9 | Seller balance + escrow release job, admin ledger view | Done |
| OL-10 | Full resiliency and concurrency sweep, plan docs, manual tests (`41` + seller + delivery lists) | Done |

Capture and pickup go live only together (OL-4). OL-2 is the riskiest and is tested alone first.

## 10. Must-have tests

Two pickups at once = one capture. Pickup vs cancel race. Crash between capture and second transaction. Refund retried = one refund. Void fails then works.
Every journal balances; replayed event makes no second journal. Stock back to the same rows, once. Commission rounding. COD difference recorded, own cash not confirmable.
Wrong code 5 times locks. Code absent from staff and seller responses. Staff without the parcel cannot see the address. Foreign ids 404. Sweeper leaves old orders alone.
Suspended seller can still confirm / pack. Cancel of 1 of 2 parcels: parent status, shipping and tax of the other unchanged.

## 11. Risks

1. Size: about 10 batches; reviews (Phase 15) wait for OL-4 at least (delivered orders exist then).
2. Own delivery across the whole USA is a business promise; the software will not stop an order you cannot deliver (OL-D19).
3. "Never automatic": a forgotten parcel blocks the seller's money and the buyer's review until staff act. Overdue list + daily email to admin from day 5 after pickup.
4. Failed deliveries that are not the buyer's refusal refund shipping too: the platform loses the delivery cost. COD without a limit raises cash and refusal risk.
5. D5 is replaced. Today seller rates exist only in the database and checkout (no seller screen or API edits them), so nothing disappears for sellers.
6. Tax on shipping depends on the platform price now; the fake tax service keeps its rate.

## 12. Out of scope (later)

Returns after delivery and their refunds, single-item cancel, partial parcels, carriers and labels, delivery area limits, payouts, real Stripe and its fees,
invoices and packing slips, sockets, disputes and chargebacks, seller health score, made-to-order goods (handling over 5 days), COD fee.

## 13. Order UI Tests Specification

Status column: Planned until the batch is built. Resiliency group last.

### Group 1: Seller orders (OL-3)

| # | Scenario | Steps | Expected | Status |
|---|---|---|---|---|
| 1.1 | New order appears | Buyer places an order, seller refreshes | "To confirm" count +1; row with number, items, items total, buyer name and city, pack-by | Passed 2026-11-25 (Claude, review) |
| 1.2 | Confirm and pack | Confirm, then Mark as packed | Row moves tab by tab without a list reload; parcel code shown once, again under "Waiting for pickup"; timeline updated | Passed 2026-11-25 (Claude, review) |
| 1.3 | Auto-accept | Switch on, place an order; switch off again | New order starts in "To pack"; waiting orders unchanged | Passed 2026-11-25 (Claude, review) |
| 1.4 | Seller cancel | Cancel with each reason; "other" without a note or only spaces | Reason required, note for "other"; hold released; stock back except out of stock / damaged; dialog says which | Passed 2026-11-25 for out of stock and other (Claude, review); the other reasons not run |
| 1.5 | Own orders only | Open another seller's order id, a wrong id | 404 page | Passed 2026-11-25 (Claude, review) |
| 1.6 | Suspended seller | Suspend, open Orders from the status page, confirm and pack | Allowed; new sales impossible | Not run |
| 1.7 | Search and tabs | Search by part of the number; every tab; reload the page | Right rows and counts; empty text per tab; tab and search stay in the URL | Passed 2026-11-25 except empty texts of every tab (Claude, review) |
| 1.8 | Changed elsewhere | Same order in two browser tabs: confirm in one, then in the other | "was changed in the meantime"; only that row updates | Passed 2026-11-25 (Claude, review) |
| 1.9 | Two sellers | Order with two sellers, one cancels | Other parcel, its money and stock unchanged; order still placed | Passed 2026-11-25 (Claude, review) |
| 1.10 | Late order | Order past pack-by, not packed | Red "Late" in list and detail; gone after packing | Not run |
| 1.11 | Phone, dark | 390 px, dark theme, keyboard only | No sideways scroll (tabs scroll by themselves), 44 px buttons, visible focus | 390 px and dark looked at 2026-11-25 (Claude); keyboard not run |
| 1.12 | Slow, broken, offline | Delay 3000; 500 on list and action; offline | Skeleton at once on tab change; Try again; offline text and buttons off; double click sends one request | Passed 2026-11-25 with an in-page fetch override (Claude, review) |

### Group 2: Delivery staff (OL-4)

| # | Scenario | Steps | Expected | Status |
|---|---|---|---|---|
| 2.1 | Take | Two staff press Take | One wins; the other is told and the row leaves | Passed 2026-11-25 (Claude, review) |
| 2.2 | Pick up | Type the parcel code; scan the label | Card captured once; picked_up; wrong code refused | Passed 2026-11-25, scan with a fake camera picture (Claude, review); real phone camera not run |
| 2.3 | Capture declined | Fake declined capture, three times | "Do not take this parcel"; stays packed; after the 3rd gone from the list, seller sees "Payment declined" (mails: OL-5) | Passed 2026-11-25 (Claude, review) |
| 2.4 | Deliver with code | Right code + receiver name | Delivered; proof stored | Passed 2026-11-25 (Claude, review) |
| 2.5 | Wrong code | 5 wrong codes | Locked for this attempt; finish with reason stays possible | Passed 2026-11-25 (Claude, review); new tries after a failed visit: integration test |
| 2.6 | Without code | Reason + name | Delivered, flagged in admin, audited | Passed 2026-11-25 (Claude, review) |
| 2.7 | Failed attempts | 3 attempts with reasons | Returning; refund; seller sees it coming back | First attempt and "damaged" on review; three attempts and the 4 hours: integration test |
| 2.8 | Refused (paid) | Reason "refused" | Refund without shipping (OL-D25) | Passed 2026-11-25 (Claude, review): 18.39 of 23.79 |
| 2.9 | Received back | Seller confirms ok / damaged | Stock back / not back; returned | Passed 2026-11-25 (Claude, review) |
| 2.10 | Privacy | Open a parcel not taken by me | No address or phone; code never shown | Passed 2026-11-25 (Claude, review API and screen) |
| 2.11 | Bank silent | Pickup while the bank does not answer | "Checking the payment"; becomes paid or declined by itself; cannot be given back | Screen passed 2026-11-25 with an in-page fetch override (Claude, review); settle job: integration test |
| 2.12 | Give back | Give back a parcel before pickup | Back in the shared list; not possible after pickup | Passed 2026-11-25 (Claude, review) |
| 2.13 | Delivery staff only | Sign in as delivery staff; open other pages; admin opens /deliveries | Only Deliveries in the menu; start page leads there; service admin gets 404 (admins see All parcels since OL-4b) | Passed 2026-11-25 (Claude, review): other pages open empty, their API answers 403; 404 tried as service admin |
| 2.14 | Label | Seller prints the label | Only the label on paper; QR can be scanned; no label after pickup | Label shown and read, 404 after pickup: passed 2026-11-25 (Claude, review); real printing not run |

| 2.15 | Reassign | Admin gives a parcel to someone else, and back to the list | Old holder loses it at once; to nobody only before pickup; second admin gets "changed" | Passed 2026-11-25 (Claude, review); back to the list and "changed": tests |
| 2.16 | Refund declined | Test card with declined refund, refused at the door | Under "Needs attention"; "Try refund again" | Passed 2026-11-25 (Claude, review) |
| 2.17 | Attempt too soon | Second "Nobody home" within 4 hours | Not saved, text says why; "Refused" still works | Passed 2026-11-25 (Claude, review) |

### Group 3: Buyer (OL-5)

| # | Scenario | Steps | Expected | Status |
|---|---|---|---|---|
| 3.1 | Status per seller | Order from 2 sellers, move one | Each card has its own status and steps; parent status right on page and list | Passed 2026-11-25 (Claude, review) |
| 3.2 | Delivery code | After pickup | 6-digit code shown on that parcel only | Passed 2026-11-25 (Claude, review) |
| 3.3 | Cancel | Until packed; after packed; packed and late | Allowed; no button; allowed | Passed 2026-11-25 (Claude, review); late: tests only |
| 3.4 | Emails | Each step | One email per step, right text, "no charge" on cancel, links work | Passed 2026-11-25 (Claude, review); links not clicked |
| 3.5 | Cancel dialog | No reason; not late; note; double click | Reason asked; "It is late" not offered; seller sees the note; one cancel | Passed 2026-11-25 (Claude, review); note seen through the seller API |
| 3.6 | Cancel one of two | Order from 2 sellers | Only that parcel; stock and hold back; the other goes on | Passed 2026-11-25 (Claude, review) |
| 3.7 | Seller was faster | Seller packs while the dialog is open | Message, latest state shown, no button | Passed 2026-11-25 (Claude, review) |
| 3.8 | Card declined at pickup | Declined card | Text on the parcel, cancel possible; mails to buyer, seller, admin | Passed 2026-11-25 (Claude, review); cancel button seen, not pressed |
| 3.9 | Going back | Refused at the door | Text with the refund amount; mails: attempt failed, refunded; seller: coming back | Passed 2026-11-25 (Claude, review) |
| 3.10 | History | Open it | Dated steps of this parcel only, attempt reasons, no staff notes | Passed 2026-11-25 (Claude, review) |
| 3.11 | Phone and keyboard | 390px; Tab, Enter, Esc | Steps below each other, no side scroll; dialog usable | Passed 2026-11-25 (Claude, review); Esc not run |
| 3.12 | Loading and errors | delay 3000; 500, 429, offline on load and cancel | Skeleton; plain message + retry; dialog stays; button off offline | Passed 2026-11-25 (Claude, review); offline load: tests only |

### Group 4: COD (OL-6)

| # | Scenario | Steps | Expected | Status |
|---|---|---|---|---|
| 4.1 | Place | Choose cash, one and two sellers | No hold; amounts per parcel in checkout, order page and mail | Passed 2026-11-26 (Claude, review); two sellers, $153.69 + $27.04 on payment step, review, confirmation, order page, email; no hold |
| 4.2 | Not allowed | Unverified email; blocked buyer; blocked while on the review step | Off with reason; not shown; back to the payment step, stock still held | Passed in part 2026-11-26 (Claude, review); blocked buyer: not shown; unverified: API says off (screen: tests only); blocked during review: tests only |
| 4.3 | Collect | Deliver a cash parcel | Exact amount shown; name and tick required; no code asked; the cash tab grows | Passed 2026-11-26 (Claude, review); amount, no tick refused, no code asked, cash tab grew to $153.69, one delivery for a double click |
| 4.4 | Cash tab | Open it with and without cash | Total, parcels, last hand-ins; empty text | Passed 2026-11-26 (Claude, review); total, parcel, last hand-in without the office note |
| 4.5 | Hand-in | Same / less / more; own cash; a parcel paid meanwhile | In full / note required, difference kept; no button; told and reloaded | Passed 2026-11-26 (Claude, review); paid meanwhile: told and reloaded; $0.08 short needs a note, kept in cash_difference; one hand-in for a double click; delivery staff get 404 / 403. Own cash: tests only |
| 4.6 | Blocked | 2 refused parcels; a damaged one | Cash hidden at the 2nd; the damaged one does not count; list shows them | Passed 2026-11-26 (Claude, review); 2 refused hid cash, the damaged one did not count |
| 4.7 | Clear | Clear with a note | Cash is offered again; audit entry | Passed 2026-11-26 (Claude, review); cleared with a note by keyboard, audit entry |
| 4.8 | Cancel | Buyer and seller cancel a cash parcel | Nothing to pay; stock back | Passed 2026-11-26 (Claude, review); buyer cancel: nothing to pay. Seller cancel: not run |
| 4.9 | Phone and keyboard | 390px; Tab, Enter, Esc on all new screens | No side scroll; usable | Passed 2026-11-26 (Claude, review); 390px Cash page and payment step without side scroll (iframe); Esc, Tab, Enter on the clear dialog. Delivery dialogs at 390: not run |
| 4.10 | Loading and errors | delay 3000; 500, 429, offline on load and on every button; double click | Skeleton; plain message + retry; one request; same hand-in id on retry | Passed 2026-11-26 (Claude, review); Cash page: delay 3000, tab switch drops the old answer, 500, 429, retry, offline (simulated). Delivery cash tab errors: tests only |

### Group 5: Deadlines, admin, balance, bell (OL-7 to OL-9)

| # | Scenario | Steps | Expected | Status |
|---|---|---|---|---|
| 5.1 | Late | Pass ship-by | Red label; reminders sent once; buyer may cancel | Passed 2026-11-27 (Claude, review); late label on SN-261125-XNYC3K, one ship-by reminder per parcel in Mailpit, late parcel SN-261125-252E8R cancelled by the buyer |
| 5.2 | Hold expiry | Not picked up | Reminder, then cancel 12 h before; stock back | Integration + unit tests 2026-11-26 (`order-sweepers.integration.test.ts` on scratch DB); review pending |
| 5.3 | Waiting for pickup | Packed, no pickup | Admin list sorted by hold expiry ascending (nulls last), red 48 h before expiry; seller not late | Passed in part 2026-11-27 (Claude, review); 4 rows sorted by hold expiry. Red 48 h: no hold that close on review |
| 5.4 | Overdue delivery | 5 days after pickup | Overdue list + daily email (`&list=all`); never auto-delivered | Unit + local UI sweep 2026-11-26 (`order-deadline-sweeper.test.ts` 2026-11-27); review pending |
| 5.5 | Admin cancel | Before pickup, with reason and note; again with the old page; while the bank is asked; after pickup | Cancelled, hold released, stock back, emails, note only in history; 409 shows the newest state; refused; no button | Integration + local UI sweep (Claude, review 2026-11-26); review pending |
| 5.6 | Balance | Before and 7 days after delivery; COD not handed in | Pending, available; stays pending | Integration + local UI sweep 2026-11-26 (`order-sweepers.integration.test.ts`); review pending |
| 5.7 | Bell | New order, status change | Count within a minute; read clears; 99+ | Passed in part 2026-11-27 (Claude, review); in-app rows written, seller count shown, admin bell live with badge. Read clears and 99+: manual tests |
| 5.8 | Shipping price | Admin changes it | New checkouts use it; placed orders unchanged | Passed integration tests 2026-11-26 (`shipping-price.integration.test.ts`: 17/17 on scratch DB) |
| 5.9 | Orders list | Search by part of a number, by buyer email; filter a status; show more; reload the page | Matching orders, newest first; no repeats; search and filter kept | Passed 2026-11-26 (Claude, review); part of a number (lower case), buyer email, Cancelled filter, both kept in the address and after reload. Show more: tests only |
| 5.10 | Order page | Open an order with two parcels | Buyer name, address, phone, email; parcels, attempts, history with notes | Passed 2026-11-26 (Claude, review); H1D0P6: both parcels with the right button each; XVQFYA: attempt note, declined refund, history |
| 5.11 | Send back | Picked-up parcel, reason and note; card and cash | Going back, full refund (card only), still in the staff member's Mine, buyer and seller told "stopped"; no note in the email | Passed 2026-11-26 (Claude, review); 939V3N by keyboard only: full refund $23.79 done, no attempt written, still in Mine without the address, seller sees going back, mails without the note. Cash parcel: tests only |
| 5.12 | Flag checked | Needs attention, delivered without code; double click | Leaves the list once; count goes down; audit entry | Passed 2026-11-26 (Claude, review); 6DCAJ5: count 2 to 1, one audit entry; the order link opens the order |
| 5.13 | Old orders | Run `old-orders`, then with `--apply` | Lists, then cancels the open old parcels; no emails | Dry run 2026-11-26 (Claude) on dev: lists 74 parcels, changes nothing. `--apply` left to the owner; review has none |
| 5.14 | Access | Delivery staff open /orders | 404; API 403 | Passed in part 2026-11-26 (Claude, review); API 403 for delivery staff. Page 404: same role check as /cash, not opened as delivery staff |
| 5.15 | Admin ledger labels | Open `/ledger` | Seller shop/legal name, staff email, order+parcel, hand-in date; `(deleted)` fallback; no raw UUIDs | Passed 2026-11-27 (Claude, review); Escrow: Apex Sellers, Cash with staff: delivery@shopnetic.test, Order #SN-... (P-...), Hand-in 2026-11-26. `(deleted)`: tests only |

### Group 6: Loading, error and network resiliency (OL-10)

| # | Scenario | Condition | Expected | Status |
|---|---|---|---|---|
| 6.1 | Loading | delay 3000 on every new route | Same-shape skeletons; buttons locked | Passed CDP sweep 2026-11-26 (`admin-ledger-loading.png`, `seller-balance-loading.png`) |
| 6.2 | Faults | 500 / 429 / malformed body | Localized message + retry; no raw text | Passed CDP sweep + unit tests 2026-11-26 (`admin-ledger-fault-500.png`, `seller-balance-fault-500.png`) |
| 6.3 | Offline | DevTools offline | Offline message; actions off | Passed CDP sweep 2026-11-26 (`admin-ledger-offline.png`) |
| 6.4 | Stale row | Change in another tab | 409: that row refreshes + message | Passed integration + UI tests 2026-11-26 (`shipping-price`, `delivery`, `all-parcels-view.test.tsx`) |
| 6.5 | Double submit | Double click every action | One change | Passed integration + UI tests 2026-11-26 (`all-parcels-view.test.tsx`, `seller-notification-bell.test.tsx`) |
| 6.6 | Races | Pickup vs cancel, 2 pickups, 2 delivers | Exactly one wins | Passed integration tests 2026-11-26 (`delivery.integration.test.ts` 40/40, `seller-orders.integration.test.ts` 63/63) |
| 6.7 | Crash mid-capture / refund | Kill API between steps | Sweeper finishes; one charge / refund | Passed integration tests 2026-11-26 (`operations.integration.test.ts` 67/67, `ledger.integration.test.ts` 36/36) |

## Changelog

- 2026-12-29 — Section 5: wallet-paid parcels are cancelled after 7 days without pickup; one ship-by reminder per seller.
- 2026-12-17 — `50` SH4a steps 4 to 6: carrier journals are booked (section 4); cancel of a part charged for a carrier label refunds it whole, the buyer cannot cancel it (section 5). Not yet checked on review.

- 2026-12-17 — `50` SH4a: carrier cost accounts and journal types added to the ledger (section 4). Not booked yet.
- 2026-12-17 — `50` SH3: one box can be cancelled, sent back and refunded by itself, and a seller can send some items later. `delivered` now also means: the rest arrived and one box went back. Rules in `50` section 4.4.
- 2026-12-16 — `50` SH2b: seller, delivery, admin and buyer pages list the boxes of a part when there are several.
- 2026-12-16 — `50` SH2a: a seller part can have several boxes, each with its own pickup, attempts, code and delivery. The card is charged at the first pickup; points and escrow follow the last box. Where this file says "parcel" for delivery steps, read "box" (`50` section 4.4).
- 2026-12-16 — `50` SH1: checkout prices a parcel from its zone, not from `orders.platform_shipping`; `admin/v1/shipping-price` is replaced by `admin/v1/shipping`.
- 2026-12-16 — The shipping phase is planned in `50`: carriers next to own staff (changes OL-D3), prices per zone (OL-D18, OL-D19), several boxes per seller part. Nothing built; this file describes what runs today.
- 2026-12-14 — Section deliver: the cash amount is the parcel total less the wallet part; a cash parcel the wallet paid in full is delivered with the buyer's code (`47` RT4 fix).
- 2026-12-07 — Section 4: account `seller_reserve:{seller}` and a pointer to the payout journals in `45` section 3.2 (P1). Escrow release also holds the seller's reserve share.
- 2026-12-01 — No ledger rule changed for `34` Batch C4 (buy X get Y): a deal saving is booked as `platform_discount_minor` (platform deal) or `seller_discount_minor` (seller deal), so the existing coupon rows of the pickup, refund and `buyer_refused` journals cover it.
- 2026-11-27 — Section 4: free-shipping code lines (C2, `34` section 8 S8). Failed-delivery refund also credits promotion_expense PS and debits escrow items - S - SS; on buyer refused a seller-paid shipping discount is debited from seller_available, which may go below 0 until payouts exist.
- 2026-11-27 — Header set to built (OL-1 to OL-10). Rows 5.1, 5.3, 5.7 and 5.15 updated with the review-stack run after fix batches 1–7.
- 2026-11-27 — Batch 7 (verification leftovers): Admin `/ledger` resolves seller shop/legal name, staff email, order+parcel, and hand-in date (`(deleted)` fallback, no raw UUIDs); OL-7b mail links append `&list=all`; Admin `waiting_pickup` sorts by `(auth_expires_at ASC NULLS LAST, id ASC)` with keyset cursor and expand-only indexes (`20261130120000_batch7_indexes_and_template_unique`); shared `returnCommittedStock` moved to `@shopnetic/payments`; `escrow-release-sweeper` checks existing notification before insert instead of catching `P2002` inside tx; `order-sweepers.integration.test.ts` assertions scoped to its own sub-orders; rows 5.1–5.7 marked review pending. Status: Built, review pending.

- 2026-11-27 — Batch 5 (notifications through `QueueName.NOTIFICATION_DISPATCH`) built: buyer and seller order notifications now route through `buildOrderDispatchJobs` -> `notification-dispatch-processor` with seeded v1 DB templates (golden-tested against `order-notices.ts`), locked transactional email, preference switches, quiet-hours delayed BullMQ deferral, and `in_app` bell push; staff-only `order:manage` alerts stay direct. Status: Built, review pending.

- 2026-11-27 — Batch 4 (live events through realtime gateway) built: `apps/workers` `live-event-publisher` publishes committed outbox events (`suborder.*` -> `/buyer` `user:{buyerAccountId}` `order.updated`, inventory stock/offer -> `/catalog` `product:{productId}` with 2s Redis `SET NX` coalescing, dispute/report -> `/admin` queue rooms), `OrderDetailView` subscribes to `/buyer` and refetches debounced 1s on matching `orderNumber`, `CatalogRealtimeSync` receives server-side `REALTIME_URL` prop (`NEXT_PUBLIC_REALTIME_URL` removed), and `AdminNotificationBell` displays localized alert labels. Status: Built, review pending.

- 2026-11-26 — OL-10 completed (by agy): added DB integration tests for `order-deadline-sweeper` and `escrow-release-sweeper` (caught and fixed `j."ref_id" = s."id"` UUID cast in `escrow-release-sweeper.ts`), ran `@shopnetic/payments` (115/115), `@shopnetic/api` orders/checkout/shipping (155/155), and `@shopnetic/workers` sweeper (2/2) integration tests on a scratch DB; ran headless Chromium UI & resiliency sweep across Admin `/deliveries`, `/ledger`, and Seller `/balance` + bell (`tmp/orders/*.png`); added Section O (T196–T201) to `plan/41-storefront-manual-tests.md` and finalized `plan/42-order-lifecycle.md` and `plan/FEATURE-INDEX.md`.

- 2026-11-26 — OL-9 built (by agy): hourly `escrow-release` sweeper (`apps/workers`, moves delivered sub-orders to `seller_available` 7 days after delivery, COD only after hand-in, and sends `seller.escrow_released` bell notification), `GET /seller/v1/balance`, `GET /seller/v1/balance/entries`, `GET /admin/v1/ledger` (`ledger:read`), Seller `/balance` page, and Admin `/ledger` page.

- 2026-11-26 — OL-8 built (by agy): `identity.notification` table (migration `20261128100000_identity_notifications` with `(account_id, event_id)` deduplication), `GET /notifications/v1`, `GET /notifications/v1/unread-count`, `POST /notifications/v1/read`, worker in-app notification dispatch + Redis pub/sub push, `apps/realtime` Socket.IO `/buyer` and `/seller` namespaces with JWKS auth, and `SellerNotificationBell` / `BuyerNotificationBell` (`30s` poll + live push, `99+` badge cap, click-to-read + mark-all-read).

- 2026-11-26 — OL-7b built (by agy): hourly `order-deadline-sweeper` (late flag, seller ship-by reminders, 48h hold-expiry reminder to seller if unpacked or admin if packed, 12h pre-expiry card auto-cancel with void/restock, 7-day COD auto-cancel with restock), daily 9:00 UTC `order-overdue-daily` email to `order:manage`, and `Waiting for pickup` / `Overdue` tabs on Admin `/deliveries`. Migration `20261127120000_order_deadline_reminders` (three nullable reminder timestamps); optional worker env `ORDER_DEADLINE_START_AT`.

- 2026-11-26 — OL-7a reviewed (agy) and closed. Fixed: a dialog closed with Esc or Close gives the focus back to the button that opened it (shared `Modal`, all apps); the seller's cancel email names every staff reason and no longer says the items are back in stock for out of stock or damaged. Added: HTTP tests for the order, cash and delivery endpoints (`apps/api/src/test/http-app.ts`, guards per role, bad ids, bodies, rate limit); integration tests for cancel without restock, cash cancel, races (two cancels, cancel vs pickup, send back vs delivery), a checked flag with a declined refund, and the old-orders script run twice at once with a hold that ran out.
- 2026-11-26 — OL-7a checked on review (Claude): rows 5.5, 5.9 to 5.14; no fault. Loading (skeleton, older answer dropped), 500, 429, retry, offline (simulated), unknown order, 390px.
- 2026-11-26 — OL-7 split into OL-7a (admin orders) and OL-7b (deadlines). OL-7a built (by Claude). Owner decisions: admin cancel before pickup; after pickup "Send back" on the return path with a full refund; admins see the buyer's contact details; open old orders are cancelled; the daily overdue mail (OL-7b) goes to `order:manage` at 9:00. Migration `20261127100000_parcel_flag_checked` (two nullable columns).
- 2026-11-26 — OL-6 reviewed (agy) and closed: no findings; integration tests added for the cash limit and a card replay of a cash order.
- 2026-11-26 — OL-6 checked on review (Claude): group 4, no fault found.
- 2026-11-25 — OL-6 built (by Claude): cash on delivery. Migration `20261126100000_cash_on_delivery` (three new tables), permission `cash:receive` (Admin, Super Admin; seed needed), optional API env `COD_MAX_ORDER_MINOR`.
- 2026-11-25 — OL-5 reviewed (agy) and closed: the buyer's history carries only the reason of a failed visit (the return condition was readable in the API); the text of a failed payment fits a declined card and a hold that has run out.
- 2026-11-25 — OL-5 checked on review: two clicks in one moment send one request, "Shipped" for an order whose parcel goes back, order badge on phones.
- 2026-11-25 — OL-5 built (by Claude): buyer statuses, steps, history, cancel, emails of the order steps. No migration. Worker env gains APP_WEB_URL, SELLER_WEB_URL, ADMIN_WEB_URL, ADMIN_BASE_PATH.
- 2026-11-25 — OL-4b reviewed (agy) and closed: the refund is written before the order row is locked (lock order of section 5). For OL-7: "Needs attention" reads all declined refunds at once.
- 2026-11-25 — OL-4b checked on review: a locked code stays locked in the dialog after the next answer; texts of parcels going back and delivered.
- 2026-11-25 — OL-4b built (by Claude): attempts, delivery with code, return with refund, received back, All parcels with reassign. No migration. The box with the code on the buyer's order page is already here (was OL-5).
- 2026-11-25 — OL-4a reviewed (agy) and closed: a hold that was given back counts as blocked; the pickup screen never says "Paid" for cash on delivery.
- 2026-11-25 — OL-4a checked on review (Claude): the code field keeps the focus after a wrong code, placeholder no longer looks like a code.
- 2026-11-25 — OL-4 split; OL-4a built (by Claude). Owner decisions: wait on screen while the bank is silent, a parcel declined 3 times leaves the lists and stays packed, only delivery staff deliver, code typed or scanned (label with QR). `canTransition` / `rollupOrderStatus` moved to `packages/contracts` (API and workers share them).
- 2026-11-25 — OL-3 reviewed (agy) and closed: sellers who were never approved are refused (403); a deleted offer is not put back on sale when units return.
- 2026-11-25 — OL-3 built (by Claude). Owner decisions: cancel at once, parcel code shown when packed, auto-accept switch on the Orders page. Own endpoint for the switch instead of PATCH shop; tab "With delivery" also holds parcels coming back.
- 2026-11-25 — OL-2b reviewed (agy) and closed: a void of a hold that has run out no longer calls the provider.
- 2026-11-25 — OL-2b built (by Claude): payment operations, settle sweeper, retry columns (migration `payment_operation_retry`, not in the approved section 6 list: `try_no`, `next_attempt_at`, `void_*`).
- 2026-11-25 — OL-2a reviewed (agy) and closed: posting rules written down. Before launch the app must not connect as the owner of the ledger tables (an owner can switch triggers off); a second currency needs a currency check per entry.
- 2026-11-25 — OL-2a built (by Claude): schema `ledger`, `packages/payments`. Owner decisions for OL-2b: a final refund failure stays failed until an admin retries; at most 3 capture tries per parcel.
- 2026-11-25 — OL-1b verified. OL-2 split into OL-2a (ledger) and OL-2b (payment calls); the item tax of a parcel for refunds is its tax x items / (items + shipping), half-up.
- 2026-11-24 — Batch OL-1b, Admin screen part: built shipping price form under Operations (path /settings/shipping), permission-gated with shipping:manage. Dynamic preview, OCC 409 conflict reload, unsaved-changes beforeunload guard, free-over round-trip restoration, audit log orders domain filter and platform_shipping target link.
- 2026-11-24 — Batch OL-1b, API part: checkout prices every parcel from `orders.platform_shipping` (read once per request; no fallback price). `GET` / `PUT /admin/v1/shipping-price` with `shipping:manage`, row lock + `expectedUpdatedAt` (409), audit `orders.shipping_price_updated`. The admin screen is not built yet.
- 2026-11-24 — Batch OL-1b, migration only: `orders.platform_shipping` (one row, 499 / free over 5000). API and checkout followed (entry above).
- 2026-11-24 — Batch OL-1a built: lifecycle statuses, enums, tables (`orders.parcel`, `orders.delivery_attempt`, `payment.capture`, `payment.refund`), sub-order lifecycle fields, seller commission override rule (`seller.commission_override_bps ?? env.COMMISSION_DEFAULT_BPS`), handlingDays limit (5), `shop.auto_accept_orders`, outbox domain events, and state rules (`canTransition`, `rollupOrderStatus`, `commissionMinor`, `shipBy`).
- 2026-11-24 — Created from the approved proposal. Decisions OL-D1 to OL-D27. Replaces D5 (seller shipping rates) and `12` section 4 states.
