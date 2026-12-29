# 55 — Fraud rules, order hold and staff review

Status: **Accepted 2026-12-28.** Owner decisions FR-D1 to FR-D4, proposals FR-P1 to FR-P8 and FR-Q1
accepted by the owner the same day. FR0 checked on review 2026-12-28; FR1 built the same day, FR2
and FR3 built 2026-12-29, review check open. Holds are switched off until FR2 has passed.
Roadmap: `21` Phase 2b #8. Builds on `12` checkout, `42` order lifecycle, `43` buyer status, `44`
Stripe, `50` boxes and labels, `51` digital goods; answers the threats in `16` and `13` section 10.

Shorthand in this file: **FR-D** = owner decision, **FR-P** = proposal accepted by the owner,
**FR-T** = technical decision, **FR-Q** = open question, **FR0…FR3** = build batches, **FR-U** = UI
test row, **FR-R** = loading, error and network test row. **Part** = what one seller sells in one
order (a sub-order). **Card hold** = money reserved on the card, not yet taken. **Order hold** = our
stop on a risky order. **Strong sign** = holds the order by itself. **Weak sign** = only a note for
staff. **COD** = cash on delivery. **Card fingerprint** = Stripe's fixed code for one card number; it
is not the number.

---

## 1. What exists today (read in the code, 2026-12-28)

- `checkout.service.ts` `placeOrder`: one card hold per part, then one transaction writes the order,
  its parts and `order.placed`. Auto-accept shops get `confirmed` parts in that transaction.
- Digital parts are charged and released right after that transaction (`chargeDigitalPart`), and a
  sweeper charges the ones that were missed. An order hold must therefore be written **in** the
  placement transaction; a later job would be too late.
- Physical parts are charged at pickup, or when a carrier label is bought (`prepareCapture`,
  `payWalletOnly`, `packages/payments/src/carrier/labels.ts`). COD is collected on delivery.
- `checkout_authorization` keeps one row per session, seller and kind, and overwrites it on a second
  try. There is no history of declined cards, so card testing cannot be seen today.
- Placing is limited to 20 calls a minute per address (`checkout:place`). That is a load limit, not a
  card testing limit.
- Stripe's risk result is not read or stored. `saved_card.fingerprint` exists for saved cards only.
- Digital card holds already ask for the bank check (3-D Secure, `51` DG-P4).
- Buyer suspend and ban exist (`43`), and so do chargebacks (`44`). Stripe's early fraud warnings are
  not handled.
- A card hold lasts 7 days online for most brands; Visa can be 4 days and 18 hours, depending on the
  kind of payment (Stripe docs, read 2026-12-28). `auth_expires_at` holds the real time. The deadline
  sweeper cancels 12 hours before it.

## 2. Owner decisions (2026-12-28)

| # | Decision |
| --- | --- |
| FR-D1 | **Hold for staff.** A risky order is placed but waits: nothing ships and no download or key is released until staff approve or cancel. Weak signs only add a note. Nothing is refused automatically, except too many card attempts. |
| FR-D2 | **Cancel after 48 hours** without a decision: card hold released, stock back, email to the buyer. Staff are reminded after 24 hours. |
| FR-D3 | **Neutral message.** Buyer: "We are checking your order, usually within a day." Seller: the order shows "Payment check" and cannot be confirmed. Neither sees the reason. |
| FR-D4 | **Split permissions.** Service Admins and Admins approve or cancel. Only Admins and Super Admins change the limits. Every decision goes to the audit log. |

## 3. Proposals (accepted 2026-12-28)

All numbers are starting values that staff can change on the Limits page. They are judgement, not
measured on our own orders: we have no real buyers yet. FR-P7 is there to correct them.

**FR-P1. Strong signs: each one holds the order**

| Code | Sign | Start value |
| --- | --- | --- |
| `provider_risk` | Stripe rates the card payment "elevated" or "highest" | on |
| `new_buyer_high_value` | No delivered order yet, and the order total is high | $500 or more |
| `new_buyer_digital` | No delivered order yet, and the digital part of the order is high | $100 or more |
| `many_orders` | Many orders by one account in 24 hours, this one included | 6 or more |
| `many_cards` | Paid after different cards were declined on this account in 24 hours | 3 or more |
| `shared_card` | The same card used by different accounts in 30 days, this one included | 3 or more |
| `past_fraud` | This account or this card has a chargeback with the reason "fraudulent", or an early fraud warning | any |

**FR-P2. Weak signs: a note for staff, never a hold**

| Code | Sign | Start value |
| --- | --- | --- |
| `first_order` | The account's first order | on |
| `postcode_mismatch` | The bank says the billing postcode is wrong | on |
| `shared_address` | The delivery address used by different accounts in 30 days | 4 or more |
| `shared_network` | The internet address used by different accounts in 24 hours | 5 or more |
| `large_quantity` | Many units of one product | 10 or more |

Weak signs do not add up to a hold (FR-D1). Families, offices and dorms share addresses and networks,
so these must never stop an order by themselves.

| # | Proposal | Why |
| --- | --- | --- |
| FR-P3 | **Card attempts.** 5 declined tries in 1 hour on one account: card payment is closed for that account for 1 hour. 20 declined tries in 1 hour from one internet address: closed for that address for 1 hour. COD and wallet still work. Message: "Too many card attempts. Please try again in about an hour or choose another way to pay." | This is the one automatic refusal in FR-D1. The address limit is higher because offices share one. |
| FR-P4 | **The whole order is held,** not one part. | The card and the buyer are the risk, not one seller. |
| FR-P5 | **Trusted buyers:** after 3 delivered orders and no fraud chargeback, `new_buyer_*` cannot apply and `many_orders` needs twice the limit. The other strong signs still count. | Fewer honest regular buyers wait. |
| FR-P6 | **The buyer may cancel** a held order as usual. Staff cancelling may tick "Also suspend this buyer" if they hold `buyer:suspend`. | Normal cancel rules stay; one step for a clear fraud case. |
| FR-P7 | **Watch first.** The first release records signs but holds nothing until an Admin switches holds on. The page shows how many orders would have been held. | Lets us correct the limits before a real buyer is stopped. |
| FR-P8 | **Emails.** Held: the order confirmation carries the neutral line. Approved: one short email. Cancelled: "We could not confirm your order. You have not been charged." The wallet and points come back. | The buyer is never left guessing, and no reason is given that would help a fraudster. |

**Open question**

| # | Question | Proposal |
| --- | --- | --- |
| FR-Q1 | A sudden jump in one seller's sales (payout fraud, `13` section 10): build now? | A note for staff only, in FR3: this week's paid sales are at least 5 times the shop's 4-week average and over $5,000. Staff can already hold payouts by hand (`45`). |

## 4. Worked example

Mina signs up at 10:00 and at 10:20 orders a $900 laptop from shop A and a $30 licence key from shop B.

1. Two card holds succeed. `new_buyer_high_value` is found, plus the weak sign `first_order`.
2. The order is written with a hold. The key is not charged or shown. Shop A has auto-accept on, but
   the part stays "Payment check".
3. Mina sees "We are checking your order, usually within a day" on the order page and in the email.
4. Staff get a bell. A Service Admin opens the order, reads both signs and approves at 13:00.
5. The key is charged and released. Shop A's part is confirmed by auto-accept, and its ship-by day is
   counted from 13:00.
6. Had nobody looked: reminder the next day at 10:20, cancelled the day after at 10:20.

## 5. Technical decisions

| # | Decision |
| --- | --- |
| FR-T1 | **No new part status.** `orders.order` gets `held_at` and `hold_released_at`. Held = `held_at` set, `hold_released_at` empty, order not cancelled. A new status value would touch every status list, report and filter in the product. |
| FR-T2 | **New schema `fraud`**, ids only, no foreign keys to other schemas. `order_check`: one row per order (state `clear / noted / held / approved / cancelled / expired`, `would_hold`, keyed hashes of address and network, signs with the value and the limit at that time, deadline, reminder time, who decided, note). `card_attempt`: one row per place call that reached the card provider (account, session, internet address as a keyed hash, card fingerprint, result, decline code). `setting`: one row per changed limit with who changed it; start values and allowed ranges are `FRAUD_SETTINGS` in contracts. |
| FR-T3 | **Rules are pure functions** in the new `apps/api/src/fraud/`: facts in, signs out. Facts are read by one service with indexed counts. Every sign has tests just under, at and over its limit. |
| FR-T4 | **Checked twice.** The card limit (FR-P3) is checked before any card hold is asked for. The signs are computed after the holds succeed. The hold is written in the placement transaction. |
| FR-T5 | **Two orders at once.** `many_orders` counts inside the placement transaction behind a lock per account, so two tabs cannot both slip under the limit. |
| FR-T6 | **If the check itself fails:** the order is placed **and held** with the sign `check_failed`. When holds are switched off it is only recorded. Checkout never shows an error because of the fraud check. |
| FR-T7 | **One guard, `assertNotHeld(tx, orderId)`**, in `packages/payments` next to `lockParcel`, used in: `prepareCapture`, `payWalletOnly`, `releaseDigitalPart`, `collectCash`, label buying, seller confirm / pack / split / label, delivery take and pickup. Error `ORDER_ON_HOLD` (409). The money functions guard themselves, so a forgotten screen cannot take money or release a key. |
| FR-T8 | **Sweepers skip held orders:** digital charge, ship-by reminders, late marking, and seller health counts. `card hold runs out` still applies, so the hold deadline is the earlier of 48 hours and 12 hours before the first card hold ends. |
| FR-T9 | **Approve** in one transaction: lock the order, set `hold_released_at`, confirm auto-accept parts, count `ship_by` again from now, write the event, audit. Then charge digital parts with the existing function; if that call dies, the digital sweeper finishes it. |
| FR-T10 | **Cancel and expiry** use the existing cancel path per part with the new reason `fraud_check`: card holds voided, stock, keys, coupons, campaign use, points and wallet returned. Buyer and seller see "Could not be confirmed". It does not count against the seller (`53` CR). |
| FR-T11 | **Two staff at once, or staff against the sweeper:** row lock, and the state must still be `held`; the second one gets 409 with "Already decided by …". |
| FR-T12 | **Stripe:** `authorize` and `getAuthorization` also return risk level, postcode check and card fingerprint from the charge they already expand. The fake provider gets test cards for each. Proved on a test key 2026-12-28: elevated risk, failed postcode and card code arrive; the "highest" test card is refused by Stripe itself (`fraudulent`), so it shows up as a declined try. |
| FR-T13 | **Seller notices wait.** `order.placed` still sends the buyer's confirmation. For a held order the seller's "new order" notice goes out on `order.hold_released`. |
| FR-T14 | **Permissions:** `fraud:review` (Service Admin and up), `fraud:manage` (Admin and up). The seed adds them; existing databases get them by migration. |
| FR-T15 | **Privacy.** The internet address is stored only as a keyed hash, never shown, and `card_attempt` rows are deleted after 90 days (in the hourly `order-deadline-sweeper`). A row whose order has a fraud chargeback or bank warning stays, because `past_fraud` needs its card code; anonymizing the buyer deletes it too. Signs are never sent to the storefront or seller API, not even in a hidden field; a test checks both answers. Anonymizing a buyer (`43`) also clears their attempts. |
| FR-T16 | **The internet address can be forged** by a caller when no trusted proxy is in front. It is therefore used only for FR-P3 and a weak sign, never for a hold. Since 2026-12-29 the sites pass on only the last address in `x-forwarded-for` (RV-3); launch work must make the front proxy put the visitor's address last or overwrite the header. |
| FR-T17 | **Early fraud warnings:** webhook `radar.early_fraud_warning.created` is recorded once per warning. Not charged yet: the order is held. Already charged: staff get a bell with a link to the order; refunding stays their decision. |
| FR-T18 | **Delivered orders:** a digital part is "delivered" seconds after it is bought, so it counts only once it is 14 days old. Otherwise one cheap file would make any buyer look known. |
| FR-T19 | **A try without an answer yet counts as declined for 2 minutes,** and tries of one account are counted one after the other. Twenty tries at the same moment give 5 answers, not 20. |
| FR-T20 | **Own addresses do not count:** loopback, private and link-local internet addresses are ignored, else one wrong proxy setting would close card payment for everybody. For IPv6 only the first half (/64) counts, because one customer owns all of it. |
| FR-T21 | **Test cards are shared.** All testers use the same Stripe test card, so on review `shared_card` marks nearly every order. Switch that sign off on review before holds go on. The fake provider gives no card code for a good card. |
| FR-T22 | **Seller waits in silence.** While an order is held its seller sees it with "Payment check" and no ship-by day, but gets no notice, also not when it is cancelled in that time. They may still cancel it (for example out of stock). |
| FR-T23 | **Lock order:** decisions lock the seller parts first and the check last, like every cancel path. The state of the check is changed by one conditional update, so the first decision wins and the job and staff cannot both act. |
| FR-T24 | **Buyer cancels all parts** (or they end some other way): the check closes as `cancelled` by itself (`closeHoldIfAllCancelled`), so nothing stays on the staff list. |
| FR-T25 | **Hold job:** `sweepOrderHolds` runs at the start of the hourly `order-deadline-sweeper`, before the card hold rule, so the reason reads "could not be confirmed". A part that could not be cancelled is tried again on the next run. The hold can last up to an hour longer than 48 hours. |
| FR-T26 | **Delivery day:** none is promised while the order waits; after approval it is counted from the approval. |
| FR-T27 | **Staff pages:** `/order-checks` (`fraud:review`) and `/order-checks/limits` (`fraud:manage`). API under `admin/v1/fraud`. Waiting orders are sorted by the time they cancel themselves, which is already the earlier of 48 hours and 12 hours before the card hold ends. |
| FR-T28 | **Limits:** one row per changed limit, its range is checked by the same function on the page and in the API. A first change has no row to lock, so changes of one limit wait for each other on a database lock. |
| FR-T29 | **Cancel and suspend** are two steps: the permission is checked first, then the order is cancelled, then the buyer is suspended. If only the second one fails, staff are told and do it on the buyer page. |
| FR-T30 | **Bank warning (FR-T17), details.** Table `fraud.early_warning`, one row per warning, found by the payment or the charge. The order waits only when holds are on, nothing of it is charged and no part has left the shop; an order staff approved before waits again. In every other case staff get the bell and the check shows the sign `bank_warning`; a wholly cancelled order is only recorded. The sellers already know such an order: they get no second "new order" notice after approval, but do hear of a cancellation. Confirmed and packed parts keep their status and get new ship-by days. The 24 hour reminder counts from the hold, not from the order. |
| FR-T31 | **`past_fraud`** counts orders with a "fraudulent" chargeback or a bank warning, on this account or this card. A chargeback we won clears both. |
| FR-T32 | **Sales jump note (FR-Q1):** read from the daily report table when the Order checks page opens, no job and no bell. 7 days with today, at least 5 times the average week of the 28 days before, and over $5,000. A new shop has an average of 0, so $5,000 is enough. |
| FR-T33 | **Counts per sign** on the Limits page: found in 30 days, and how many of those staff approved or cancelled. Orders ended by the buyer or by the time limit are not counted as a decision. |

**Known limit.** Time spent on hold comes out of the card hold. With a Visa hold of 4 days and 18
hours, a full 48 hour wait leaves the seller about 2 days before the sweeper cancels. The staff page
therefore shows "card money reserved until …" and sorts by it.

## 6. Batches

| Batch | Contents | Done when |
| --- | --- | --- |
| **FR0 Signs, watching only** | Stripe field probe, migration, settings with start values, card attempt log, facts, rules, `order_check` written at placement, card attempt limit (FR-P3) | Orders on review get the right signs, nothing is held; 5 declined test cards close card payment for an hour |
| **FR1 The hold** | `held_at`, guard in every place of FR-T7, sweepers, approve / cancel / expiry functions, buyer and seller wording, emails. The events for the staff bell (`order.held`, `order.hold_reminder`) are written; the bell itself comes with its page in FR2 | A held order cannot be charged, shipped or released by any route; approve and cancel give everything back or let it go on |
| **FR2 Staff pages** | "Order checks" list (Waiting, Decided, Noted) and detail, approve / cancel, Limits page, "holds on" switch, audit links, badge on admin orders, staff bell on hold and after 24 hours | A Service Admin can decide but not open Limits; the switch goes on only after this batch passes |
| **FR3 After the order** | Early fraud warnings, `past_fraud` from chargebacks, seller sales jump note (FR-Q1), counts per sign with how often staff approved it, 90-day cleanup | Warnings reach staff once; the page shows which signs stop too many honest buyers |

Holds stay switched off until FR2 has passed on review, so no order can wait without a page to decide it.

**Left out:** automatic refusal by score, device fingerprinting, block lists by hand, machine learning,
and paid Stripe Radar rules. They can come later on the same tables.

## 7. UI Tests Specification

**Checkout and buyer**

| # | Steps | Expected |
| --- | --- | --- |
| FR-U1 | Normal buyer, normal order | No change: no message, order goes on |
| FR-U2 | New buyer, $500 order by card | Order placed; order page and email show the neutral line; no reason anywhere |
| FR-U3 | Same with a file and a licence key | My downloads shows neither until approval |
| FR-U4 | Same order one cent under the limit | Not held |
| FR-U5 | New buyer, $500 COD order | Held the same way |
| FR-U6 | Buyer cancels a held order | Cancelled; card hold, stock, points and wallet back; the check closes |
| FR-U7 | Five declined cards, then a good card | Sixth try is refused with the FR-P3 text; COD and wallet work; card works again after an hour |
| FR-U8 | FR-U2 on a phone, in dark mode and by keyboard | Message readable and reachable |

**Seller and delivery**

| # | Steps | Expected |
| --- | --- | --- |
| FR-U10 | Open a held order as the seller | "Payment check"; no confirm, pack, split or label button |
| FR-U11 | Shop with auto-accept | Stays "Payment check"; confirmed after approval with a new ship-by day |
| FR-U12 | Team member with only the orders permission | Same as FR-U10 |
| FR-U13 | Delivery list | The held parcel is not offered |
| FR-U14 | After approval | Seller gets the "new order" notice once |

**Staff**

| # | Steps | Expected |
| --- | --- | --- |
| FR-U20 | Service Admin opens Order checks | Waiting orders, soonest card end first, with signs in plain words |
| FR-U21 | Approve | Order goes on; digital items released; audit row with the name |
| FR-U22 | Cancel with a note | Buyer email without the reason; card hold released; audit row |
| FR-U23 | Cancel with "Also suspend this buyer" | Buyer suspended; box missing without the permission |
| FR-U24 | Two staff decide at once | Second one sees who decided |
| FR-U25 | Service Admin opens Limits by its address | No access |
| FR-U26 | Admin changes a limit | Used for the next order; old checks keep their old value; audit row |
| FR-U27 | Holds switched off | New risky orders are only marked "would have been held"; waiting orders stay waiting |
| FR-U28 | Nobody decides | Reminder at 24 hours, cancelled at 48 hours, one email each |
| FR-U29 | Early fraud warning, before and after the charge (Stripe test card `pm_card_createIssuerFraudRecord`) | Before: order held. After: staff bell only |
| FR-U30 | Approve an order held by a bank warning | It goes on with new ship-by days; no second "new order" notice to the seller |
| FR-U31 | Shop with a sudden jump in sales | Note above the list with both amounts, link to the shop; no note without a jump |
| FR-U32 | Limits page after some decisions | Under each sign: how often found, approved and cancelled in 30 days |

**Loading, error and network**

| # | Steps | Expected |
| --- | --- | --- |
| FR-R1 | Slow answer (3 s) on list, detail and Limits | Skeleton; tab change clears old rows at once |
| FR-R2 | Slow approve, double click | One decision, button disabled with spinner |
| FR-R3 | 500, malformed and empty answers | Plain message with retry, no blank page |
| FR-R4 | Offline while deciding | Connection message; the order is still waiting |
| FR-R5 | Fraud check throws during placement | Order placed and held with "check failed"; buyer sees no error |
| FR-R6 | API stops right after approval, before the digital charge | The sweeper charges and releases once |

## 8. Change log

- 2026-12-28: first draft from the owner's four decisions and a read of the code.
- 2026-12-28: accepted. FR0 built: tables, rules, card try limit, check written with every order. Holds do not exist yet. Added FR-T18 to FR-T21. Tests: 29 rule tests, 14 on the database, provider and checkout page tests. On review with Stripe test cards: signs for risk, postcode and earlier fraud, sixth card try refused, cash still works, message seen on desktop and phone (FR-U7; reopening after an hour only in the database test). Found there and fixed: a card refused at the first step was saved without its card code.
- 2026-12-28: FR1 built: the hold, one guard in the money, label, pickup, seller and delivery steps, approve, cancel and expiry, buyer and seller wording, three emails. Added FR-T22 to FR-T26; the staff bell moved to FR2, where its page is. Tests on the scratch database: 11 for the hold, plus guards for card charge, labels and the delivery list, 4 for the jobs, 8 for the notices.
- 2026-12-29: FR2 built: permissions, staff bell, order checks list and decision, limits page with the holds switch, badge on admin orders, audit links. Added FR-T27 to FR-T29. Tests: 6 over HTTP, 5 on the scratch database, 18 page tests. Not looked at in a browser yet (long load test running on review).
- 2026-12-29: FR3 built: bank warnings, `past_fraud` from chargebacks and warnings, sales jump note, counts per sign, 90-day cleanup. Added FR-T30 to FR-T33 and FR-U30 to FR-U32. Tests on the scratch database: 7 for warnings and cleanup, 3 for approval, counts and the jump. Not seen on review yet.
- 2026-12-29, 5:35 PM: FR2 checked on review in the browser and over HTTP. Passed: FR-U20, U22 (neutral email, card hold voided, audit row), U24 (two staff at the same moment: one decision, the other gets "does not wait for a decision"), U25, U32, FR-R1 for the list, FR-R3, FR-R4 for the list. Not checked yet: U21, U23, U26 to U31, FR-R2, R5, R6. Holds are still switched off.
