# 51 — Digital goods: files and licence keys

Status: **Shipped 2026-12-23 (test mode).** DG0–DG5 built and checked on review 2026-12-22/23: DG0 probe and rules; DG1 staff switch, product kind, files with virus check, keys, staff review; DG2 seller + kind parts in checkout, keys held and sold; DG3 charge after placement and release, My downloads, links and key view, notices; DG4 refund of unused items, A-to-Z, chargeback block, 14-day hold, hourly digital job; DG5 staff digital sales, storefront filter and badges, reports per unit; fixes DG-T61, offline message, Refund gone after first use, all-digital orders read "Ready". Open: E2 by hand (`Manual_UI_tests.txt` T593; automated re-test passed). Owner decisions DG-D1 to DG-D6 taken; proposals DG-P1 to DG-P10 accepted when the owner started DG0 (2026-12-22).
Phase: `21` Phase 2b #5 (after shipping `50`, before recommendations v1).
Related: `42-order-lifecycle.md` (seller part, ledger), `44-stripe-payments.md` (card holds), `45-payouts.md` (escrow release), `33-tax-and-vat-engine.md`, `34-coupons-and-promotions.md`, `46-invoices.md`, `47-returns.md` (refund per item), `35-reviews-ratings-and-disputes.md` (disputes), `50-shipping.md` (boxes), `15-realtime-and-notifications.md`.

Shorthand in this file: **DG-D** = owner decision, **DG-P** = Claude's proposal, **DG-T** = technical decision taken by Claude, **DG0…DG5** = build batches. **Seller part** = what one seller sells in one order (`orders.sub_order`); one card hold, one invoice. **Digital part** = a seller part with only digital items. **Release** = the moment the buyer may download the file or see the key. **First use** = the first download of a file, or the first time a key is shown.

## 0. Owner decisions (2026-12-21)

| # | Decision |
| --- | --- |
| DG-D1 | **Files and licence keys**, both. |
| DG-D2 | **Refund until first use:** within 14 days if the file was not downloaded or the key was not shown. After that only if it is faulty or not as described, through a dispute. |
| DG-D3 | **One checkout, two charges.** Digital items of a seller are charged and released at once; physical items are charged when they ship, as today. Orders, refunds and payouts are tested again in full. |
| DG-D4 | **Only sellers we allow.** Staff switch digital selling on per seller. New products still go through the normal review. |
| DG-D5 | **The seller's money is held for 14 days** after the release (physical: 7 days after delivery). |
| DG-D6 | **A bought file can be downloaded for 1 year, at most 10 times.** |

## 1. Claude's proposals (DG-P, accepted 2026-12-22 when the owner started DG0)

| # | Proposal | Why |
| --- | --- | --- |
| DG-P1 | **A key can be read again without an end date.** The year and the 10 downloads count for files only. | DG-D6 speaks about files. A buyer needs the key again on a new computer, and showing it costs nothing. |
| DG-P2 | **10 downloads per file and purchase.** The seller or staff can add 10 more; each time is logged. The year is not extended. | Lost files happen; the log shows misuse. |
| DG-P3 | **No cash on delivery when the cart has a digital item.** Card and wallet only. | The item is released at once, so it must be paid at once. |
| DG-P4 | **Extra bank check (3-D Secure) is asked for every card payment of a digital part.** | Stolen cards are used for digital goods first. This is the "simple guard" of `21`; the fraud phase adds its hold at the same step. |
| DG-P5 | **Allowed files:** PDF, EPUB, MP3, WAV, MP4, JPG, PNG, ZIP; at most 10 files per offer, 500 MB each. No programs; software is sold as a key. | Programs are the main way to spread viruses. |
| DG-P6 | **Every file is scanned for viruses before it can be sold,** with a scanner on our own server. A file that is not scanned yet cannot be sold. | A ZIP can hide anything. No file leaves our servers. |
| DG-P7 | **Staff can open the files in the review.** A replaced file is scanned again; buyers whose year still runs get the new version. | Fixing a mistake in a book should reach those who paid. |
| DG-P8 | **Buyers keep what they bought** when the seller stops, is suspended or removes the product. Files are deleted 30 days after the last buyer's year ends. | The buyer paid for a year. |
| DG-P9 | **Digital-only orders still ask for a US address,** as billing address, without delivery choices. | Sales tax depends on it. |
| DG-P10 | **One of a file per order; keys up to the offer's limit.** Buying a file again while the year still runs shows "You already own this". | A second copy of a file is almost always a mistake. |

## 2. Where we start (read in the code, 2026-12-21)

- **Checkout is built on "one seller = one part".** Prices, coupons, points, wallet, tax and card holds in `checkout.service.ts` are maps by seller id. The database allows one hold per seller and checkout (`checkout_authorization`, unique on session + seller).
- **The card is charged when the first box leaves.** `requestCapture` can already charge a part without a box, but only tests use it that way.
- **The status of a part comes from its boxes** (`50` SH-T13). A digital part has none.
- **Discounts are saved per order line,** so they can be split between two parts without new rules. Points and wallet are split per seller only.
- **Escrow release and the dispute window share one constant,** `ESCROW_RELEASE_DAYS` = 7.
- **The checkout hold needs stock in a warehouse.** A file has no stock.
- **Private files with short signed links exist** (`createViewUrl`), and so does encryption for secrets (`SecretBoxService`). The workers do not have that encryption key.
- **Tax codes per category and product exist** (`33` TX-D4). Digital codes only have to be chosen.

## 3. Worked example

One seller, 10 % seller code, tax 8.25 % on everything, commission 10 %. Shirt $25.00, e-book $10.00, shipping $4.99.

| | Physical part (shirt) | Digital part (e-book) |
| --- | --- | --- |
| Items less code | $22.50 | $9.00 |
| Shipping | $4.99 | – |
| Tax | $2.27 | $0.74 |
| **Total** | **$29.76** | **$9.74** |
| Card held | at placement | at placement |
| Card charged | when the box leaves | right after placement |
| Invoice | when charged | right after placement |
| Commission | $2.25 | $0.90 |
| Seller's money free | 7 days after delivery | 14 days after release |

The buyer sees one order of $39.50 and two lines on the card statement. If the e-book is refunded unused on day 5, the buyer gets $9.74 back and the shop's $0.90 commission is reversed; the shirt is not touched.

## 4. Technical design (DG-T, taken by Claude)

### 4.1 The main choice

- **DG-T1 Digital items get their own seller part.** The key of a part changes from "seller" to "seller + kind" (`physical` / `digital`). Hold, charge, tax, invoice, escrow, refund and chat stay per part and keep working as they are. Rejected: one part with two charges, because one hold can be charged only once (`50`, note on SH-P7).
- **DG-T2 Discounts are still worked out per seller,** over all of the seller's items, so a code or spend tier does not change because the cart is mixed. Then each line takes its own discount to its part. Points and wallet are split between the parts by their totals; the last part takes the rounding cent.
- **DG-T3 A digital part has no box** and goes `pending` → `confirmed` → `delivered` in the release step. "Delivered" is shown as "Ready to download" or "Key ready". Every query that expects a box is checked in DG0.

### 4.2 Data (expand-only migrations, dated after `20270120100000`)

- **DG-T4** `catalog.product.kind` (`physical` default / `digital_file` / `digital_key`). It cannot change once the product has an offer.
- **DG-T5** `orders.sub_order.kind` (`physical` default / `digital`); the same column on `checkout_authorization`. Its unique key becomes session + seller + kind.
- **DG-T6** New schema `digital`:
  - `file`: offer, name, storage key, size, type, checksum, version, scan status (`waiting` / `clean` / `refused`), replaced_by.
  - `license_key`: offer, encrypted value, keyed hash (finds duplicates), status (`free` / `held` / `sold` / `withdrawn`), checkout session, order line.
  - `access`: order line, unit number, file set or key, released_at, first_used_at, ends_at, downloads left per file, status (`active` / `ended` / `refunded` / `blocked`).
  - `access_event`: append-only log of downloads, key views, added downloads, blocks. No IP address or key value in application logs.
- **DG-T7** `seller.seller.digital_allowed_at` and `digital_allowed_by`. Switching off stops new sales only.
- **DG-T8 Stock.** Keys: the free keys are the stock; the hold takes key rows with the same expiry as today's stock hold, and "Only N left" counts them. Files: always available. All readers of stock (product page, cart, search, buy box) are listed and changed in DG1.

### 4.3 Checkout, charge and release

- **DG-T9** A cart with only digital items skips delivery and has no shipping. In a mixed cart, free-shipping limits and shipping codes look at the physical items only. An address outside our zones blocks only the physical items.
- **DG-T10** Placement holds one card amount per part. Right after the order is saved, the digital part is charged with the existing capture step; wallet-only parts use the existing wallet step. If the bank does not answer, the settle job finishes it and the buyer sees "We are confirming your payment".
- **DG-T11 One release function,** in `packages/payments`, called in the transaction that books the charge. It makes the `access` rows and writes one outbox event. The fraud phase puts its hold here. Calling it twice releases once.
- **DG-T12** A charge that is declined after the hold cancels only the digital part, frees its keys and tells the buyer. The physical part stays.
- **DG-T13** The key is decrypted only in the API when the buyer asks to see it. It is never in an email, a log, an export or a list. Emails link to the order.
- **DG-T14** A download asks the API for a link that lives 5 minutes and is made for this buyer. One link counts as one download. Asking again within those 5 minutes for the same file does not count again.

### 4.4 Refund, dispute, chargeback

- **DG-T15** "Refund" on an unused item within 14 days is done at once, without the seller. First use and refund lock the same `access` row, so only one of them wins. An unused key goes back to stock.
- **DG-T16** After first use the buyer can open a dispute "Faulty or not as described" for 14 days after the release. A refund from it ends the access. A key that was shown never goes back to stock.
- **DG-T17** The refund uses the existing per-line refund: tax, code share, points, wallet, commission and credit note.
- **DG-T18** An open chargeback blocks the access; a won one opens it again.
- **DG-T19** Hold time and dispute window depend on the kind: 7 days physical, 14 days digital. One helper is used by the release job, the dispute window and the screens.

### 4.5 Jobs, notices, permissions

- **DG-T20** Jobs: virus scan of new files; reminder 30 days before the year ends; end access; delete files (DG-P8); low key stock (5 or fewer) to the seller.
- **DG-T21** Notices: buyer "ready", "payment not completed", "refunded", "access ends soon"; seller "sold", "keys running out", "file refused". Every notice gets its bell text in the same batch.
- **DG-T22** Permissions: `seller:digital:manage` (scoped to the shop, like the other new seller permissions), staff `digital:manage` (allow a seller, add downloads, block access). Reading a key as staff is not possible.
- **DG-T23** Packing slips, shipping reports and "missing weight" leave digital items out. Sales reports and payouts include them.

### 4.6 Added after the DG0 probe (2026-12-22)

- **DG-T24 Tax codes** (`DIGITAL_TAX_CODES` in contracts): e-book `txcd_10302000`, audio `txcd_10401100`, video `txcd_10402100`, image `txcd_10501000`, software key `txcd_10202000`, game key `txcd_10201000`. We use Stripe's "permanent rights" codes: the downloaded copy stays on the buyer's device, and only downloading it again ends after a year. Stripe's "limited rights" codes are for access that expires. **To confirm by the owner's tax adviser before live mode.** A product gets its code the same way as today (`33` TX-D4): admin sets it on the digital categories; a product may override it.
- **DG-T25 The bank check needs the browser.** Asked for on a card payment, the hold always comes back as "needs action" (`requires_action`), even for a card that is not enrolled; the buyer finishes it on the checkout page, which already handles that step (`44`). So every card payment of a digital part has one check, and the physical part of the same checkout is not asked. A card that always needs the check is still asked once per part, as today with two sellers. A script cannot finish a check, so B4 is checked in the browser in DG3.
- **DG-T26 Charging at once works:** a hold charged right after it was made gives the charge and the card fee straight away.
- **DG-T27 One chat per part** (`48`): a mixed order has two chats with the same seller, one per part. Merging them is left out (section 7).

### 4.7 Added in DG1 (2026-12-22)

- **DG-T28 Staff review of every digital offer.** A digital offer starts "Under review". Staff approve it, or reject it with a note (5 to 500 characters) that the seller sees. New columns on `inventory.offer`: `digital_approved_at`, `digital_approved_by`, `digital_review_note` (migration `20270122100000_digital_dg1_offer_review`). The offer status is worked out by one rule (`digitalOfferStatus` in contracts, `refreshDigitalOfferStatus` in payments) after every file, key and review change: paused or suppressed stays; not approved → "Under review"; approved → "Active" when it can be sold, else "Out of stock". It can be sold when a file offer has at least one checked file and none waiting or refused, or a key offer has at least one free key. Approve is refused until then. A seller can pause and resume, but cannot set "Active" by hand.
- **DG-T29 File versions.** Replacing a file makes version + 1 with the same root; the old version gets `replaced_at` at once (one live version per root), and the new one waits for the check. In DG3 a download takes the newest checked version of the root, so buyers keep the old copy until the new one passes. Removing a file sets `replaced_at` and `delete_after` to now. Storage keys are `digital/<offerId>/…`, private, never under the public media prefixes.
- **DG-T30 File checks before the virus check.** Name ending, type and size (DG-P5), then the first bytes must match the ending (a program renamed to `.pdf` is refused), and a SHA-256 is kept. Uploads stream to disk with a 500 MB cap.
- **DG-T31 Virus check.** The workers job `digital-file-scan` runs every minute and sends up to 3 waiting files to clamd over TCP (`INSTREAM`, `CLAMD_HOST` / `CLAMD_PORT`). No scanner or scanner down → files stay "Being checked" (F4). A refused file writes the `digital.file_refused` event; the seller gets a bell and a locked email ("seller.digital_file_refused"). Local clamd: `docker compose -f infra/docker/docker-compose.yml --profile scan up -d clamav` (not started by default).
- **DG-T32 Keys.** Stored encrypted with the secret box; a keyed hash (purpose `license-key`) finds repeats in the batch and in the offer. Up to 1000 lines at a time, 200 characters each, a first line "key" is skipped. Screens and API show only the last 4 characters and the counts. A seller can withdraw a free key.
- **DG-T8 as built in DG1:** a digital offer has no stock rows and no warehouse (initial stock or stock edits are refused with `DIGITAL_NO_STOCK`), so the buy box, cart and product page see 0 available and buyers cannot buy it. The stock readers learn about keys and files in DG2 and DG3, not DG1.

### 4.8 Added in DG2 (2026-12-22)

- **DG-T33 Part key.** `partKey(sellerId, kind)` is the bare seller id for a physical part and `<sellerId>:digital` for a digital part. So a cart without digital items keeps the very same keys as before: tax parcels, card hold idempotency keys, the temporary id `sub_<key>`, wallet shares. The old unique key (session, seller) on `payment.checkout_authorization` is dropped; (session, seller, kind) from DG0 stays. `orders.checkout_line.kind` is new (migration `20270123100000_digital_dg2_part_key`).
- **DG-T34 Discounts per part.** Codes, deals, spend tiers and points are still worked out per seller, as before. What each part gets is the sum of its own lines (`perLine` for codes and points, new `perLineSpendTier` and `perLineDeal`). Shipping and free-shipping codes count physical lines only. The wallet is shared out over part totals. A deal set that spans both parts is booked on the physical part.
- **DG-T35 Shipping, zones, cash.** The shipping quote uses physical lines only. A digital part has no shipping, no zone, no box and no ship-by. An address outside our zones blocks only the physical lines (B6). An order with only digital items needs no delivery (`needsDelivery: false`): the storefront skips the delivery step and asks the address as the billing address (DG-P9). Cash on delivery is off with the reason `digital_items` when any line is digital (DG-P3).
- **DG-T36 Keys at checkout.** The checkout hold takes free keys (`FOR UPDATE`, oldest first) with the hold's end time; placing the order sells them to the order line. Keys go back to free when the hold is made again, the session is replaced or abandoned, placing fails, or the hold sweeper finds them expired. A held key still counts as sellable for the offer status, so the buyer holding the last key is not blocked. Not enough free keys → `STOCK_UNAVAILABLE` (B5).
- **DG-T37 Files in stock.** A file offer always shows as available (`DIGITAL_FILE_AVAILABLE` = 999), one copy per order: the cart caps a file at 1 and checkout refuses more (`CART_BLOCKED`). A buyer whose access to the file still runs gets `DIGITAL_ALREADY_OWNED` (409) at the start of checkout and is sent back to the cart with "You already own this" (B7). The link to the file comes with "My downloads" in DG3.
- **DG-T38 Stock readers.** Offer view, buy box (API and workers), product page, category lists and the search indexer count free keys, or 999 for a file. The buy box is worked out again after every file, key and review change, so an approved digital offer can win it.
- **DG-T40 Line order.** Checkout lines are made from the cart items in a fixed order (added first, then id) and read back by id. Before, they came back in the order the database happened to keep them, so the cent left over when a wallet amount or a part's tax is shared out could fall on another part or line from one run to the next (totals were always right). Found by the comparison test below.
- **DG-T41 One hold at a time.** A hold call first locks its checkout session row and returns the live hold if another call already made it. Before, two calls of one session at the same moment (a double click on "Continue to review") each reserved the stock and the keys, so a line of 1 held 2 units until the hold ran out. Found on the review check; older than DG2. The storefront also sends only one hold call at a time.
- **DG-T42 Charge job.** The API charges each digital part right after placement and never fails the placement for it. A workers job (`digital-charge`, every minute) charges a digital part that has no charge row 2 minutes after placement, and cancels a digital part whose charge failed (system cancel, reason `capture_failed`). Both run the same `chargeDigitalPart` (`packages/payments`). Until DG4 a digital part followed the 7-day money hold (DG4: 14 days, DG-T51).
- **DG-T43 Notices of a digital part.** No "new order, please confirm / pack" for a digital part; the seller hears of it when it sells (`seller.digital_sold`, with "You earn"). The buyer gets `buyer.digital_ready` (email locked, no key and no link in it). A declined charge sends no "payment problem" notice; its cancel sends one `buyer.order_cancelled.digital_payment` ("Payment not completed. You were not charged.") and the seller is told nothing. Cancelling a part that holds sold keys frees them (API and workers cancels).
- **DG-T44 Buyer API.** `GET digital/v1/me/items[?orderNumber=]`, `POST …/:accessId/files/:rootId/link`, `POST …/:accessId/key`, never cached, rate-limited, another buyer's item is 404. The list shows per file item the newest checked version of each file the seller keeps (DG-T29) with downloads left; the download count of a file starts at 10 and is made on the first link. The order view gets `kind` per part; the order page loads the part's items from the list. Returns stay off for a digital part; A-to-Z is on again from DG4 (DG-T49).
- **DG-T45 Invoice of a digital part.** The snapshot gets `noShipping: true` (absent on older documents): "Bill to" instead of "Bill and ship to", no shipping total. Credit notes copy it from the invoice. The invoice is issued by the existing sweeper once the charge succeeded (wallet-only: the 0 charge).
- **DG-T39 Digital seller part.** At placement a digital part becomes its own `sub_order` with `kind = digital`, status `pending` (no automatic accept), no zone, no ship-by and no boxes; its lines cannot be returned. Charging right after placement and the release come in DG3.

### 4.9 Added in DG4 (2026-12-22)

- **DG-T46 Unit refunds.** A refund of unused digital units is a partial refund like a box refund: `refund_line` rows, no return and no box, `payment.refund.digital = true`, reason `digital`, key `refund:digital:<smallest access id>`. `digital.access.refund_id` links the units. It shares `prepareLineRefund` with box refunds (tax, code share, points spent and earned, wallet, commission), counts as a partial refund everywhere (`PARTIAL_REFUND`, `LINE_REFUND`, points, tax "full reversal", escrow taken), and its credit note has the reason "Refund of digital items" (`digital_refund`). The ledger source is `digital`.
- **DG-T47 Who may refund.** `POST digital/v1/me/items/refund` with `accessIds` (1 to 50, one order part). Refused (`409 DIGITAL_REFUND_NOT_ALLOWED`, `reason`) when an item was used (`used`), is not active (`status`), is past 14 days (`window`), or the money was released or a dispute or chargeback is open (`case`). The payments step locks the part, then the access rows in id order, and checks again. A refunded unused key goes back to stock (the access row lets go of it; migration `20270124110000_digital_dg4_refunded_key` allows a refunded key access without a key), then the offer status and buy box are refreshed. The list shows `canRefund` and `refundEndsAt`.
- **DG-T48 Whole-part refunds.** A whole-part refund of a digital part (a dispute the buyer won, `beginRefund`, or `requestRefund`) ends every access still open; unused keys go back, shown ones stay sold. After unit refunds only the rest is refunded, per line (`refund:digital:rest:<partId>`).
- **DG-T49 Disputes.** A digital part can get a case again. The buyer's reason is "Faulty, not working or not as described" (`materially_different`; `disputeReasonFits` in contracts, 422 for the wrong one); the window is `escrowDaysFor(kind)` (14 days). The dispute window takes `kind`.
- **DG-T50 Chargebacks.** `syncDigitalAccessForChargeback` in the Stripe event handler: open → access `blocked` with the note `Chargeback <ref>`; won → `active` again (only blocks with that note); lost → stays blocked.
- **DG-T51 Hold.** The escrow release job waits `escrowDaysFor(kind)` after delivery: 14 days for a digital part, 7 for a parcel.
- **DG-T52 Jobs.** Workers `digital-access` (every hour, `digital-access-sweeper.ts`): ends file access whose year is over (event `ended`); one reminder per buyer and order part 30 days before (`remindedAt`, event `digital.access_ending`, notice `buyer.digital_access_ending`); one notice when a key offer has 5 free keys or fewer (`inventory.offer.digital_low_keys_at`, cleared when it has more again, event `digital.low_keys`, notice `seller.digital_low_keys`); deletes the stored copy of a version no buyer can reach, one day after it went (removed, or replaced by a newer checked version), and of a deleted offer 30 days after its last buyer's year ended (DG-P8). The row stays with `digital.file.deleted_at` (migration `20270124120000_digital_dg4_file_deleted`); downloads skip such versions.
- **DG-T53 Refund notice.** A card refund of a digital part uses the case `buyer.payment_refunded.digital` ("for digital items from …"); wallet and split refunds keep their cases.

### 4.10 Added in DG5 (2026-12-22)

- **DG-T54 Staff digital sales.** Staff with `digital:manage` find a sold unit by order number or buyer email (part of it is enough) and status. The view shows the item, seller, buyer, release, end, first use, downloads left per file, the access log (newest 200 events, with who and the note) and an open chargeback. A key shows only its last 4 characters; staff never see the value.
- **DG-T55 Add downloads.** Staff add 10 downloads (`DIGITAL_DOWNLOADS_ADDED`) to one file or every file of a ready file item, with a 5 to 500 character note. Each file gets a `downloads_added` event; the audit log gets `digital.downloads_added` with before and after counts. A stale page gets 409 `CONFLICT` (`expectedUpdatedAt`), so a second click adds nothing.
- **DG-T56 Block and open again.** Staff block a ready unit or open a blocked one again, always with a note (`blocked` / `unblocked` events, audit `digital.access_blocked` / `digital.access_unblocked`, target type `digital_access`, linked from the audit log). The buyer sees "Not available" and never the note. While a chargeback is open the unit cannot be opened again (409 `DIGITAL_CHARGEBACK_OPEN`); any other wrong state is 409 `DIGITAL_ACCESS_STATE` with the status as `reason`.
- **DG-T57 Search filter.** The search document has `productKind` and `isDigital` (true only for `digital_file` and `digital_key`); `isDigital` is filterable. `digitalOnly=true` on search, category, brand and shop pages keeps only digital products; it shows as "Digital only" under Availability, as a chip, and survives paging and the price form. Old documents have no `isDigital` until the reindex, so the filter finds nothing until then.
- **DG-T58 Card badge.** A search card of a digital product shows "Instant download" or "Licence key" under the title. Shop fallback and campaign tiles are built from other data and show no badge.
- **DG-T60 Reports count digital refunds per unit.** The daily rollup treats a digital refund (`digital = true`: unused units, or the rest after them) like a box refund: its own refund lines, tax and commission back, not the whole part. Paid digital parts were counted already (they are captured like any part); they have no ship-by, so overdue counts leave them out. Statements read every ledger line of the seller, so the digital sale, commission and release show once.
- **DG-T61 Ledger check counts wallet money.** Found in the DG5c review check, older than digital goods (plan/47 RT4). The ledger check counts the wallet part of a sale (`wallet_reserved`) and refunds back to the wallet (`buyer_wallet:*`); the rollup counts a cash-on-delivery part paid wholly by the wallet (no cash collection) on the day of its `cod_sale` journal. On review this explains the 900 gap on 22 Dec and all of the open 14 Dec mismatch (wallet sales 11556, wallet refunds 16061, one wallet-only COD part 2345 with commission 170).
- **DG-T59 Product page.** The product detail has `kind`. For a digital product the buy box shows the badge and "Instant, in My downloads once paid" instead of shipping time and date, and "Refund if not used, within 14 days" (`DIGITAL_REFUND_DAYS`) instead of the returns rule.

### DG3 as built (2026-12-22)

- **Charge and release:** `packages/payments` `digital/charge.ts` (`chargeDigitalPart`), `digital/release.ts` (`releaseDigitalPart`, `returnSoldKeys`); `saveCapture` and `payWalletOnly` release in the same transaction; `bankCheck` on the hold of a digital part (Stripe `request_three_d_secure: any`, DG-T25). API `checkout.service.ts` charges after placement; workers `digital/digital-charge-sweeper.ts` (DG-T42); deadline sweeper `autoCancelSubOrder` frees sold keys; API part cancel too (`StockService.returnSoldKeys`).
- **Buyer:** `apps/api/src/digital/buyer-digital.*` (DG-T44); storefront BFF `app/api/digital/items/...`, `features/digital/` (list, card with Download and Show key with its confirm), `/account/downloads` ("My downloads" in the account menu and mobile menu), the order page digital part (Confirming payment / Ready / Cancelled, no steps, boxes or delivery notes), "Billing Address" and "None, digital items only" on the order and confirmation pages when every part is digital, the payment note for digital parts.
- **Notices and invoice:** DG-T43, DG-T45; bell texts in storefront and seller.
- **Tests (scratch DB):** `digital-dg3.integration.test.ts` (5: release once with access rows and event, list with versions and removed files, link counting with 5 minutes and 10 downloads, key for its buyer only with every view logged, year over), `digital-charge-sweeper.integration.test.ts` (2: late charge releases once, declined charge cancels and frees the key), DG2 B2 now expects the digital part delivered with one charge. Unit: digital notices (golden file, 3), invoice "Bill to" (1), storefront downloads (7) and order page digital part (3). API 627, payments 291, contracts 335, workers orders/digital/notifications/documents 141, storefront 510, seller 240; API integration orders, checkout, digital, cart all pass (SH-T83 passes on a fresh database; on the long-used scratch database leftover rows of older runs make its whole-ledger sum differ).
- **Not done yet / next check:** browser check on review (B1, B2, B4 with a 3-D Secure test card, C1, C2, C3, C6 to C8, F1 to F3, F5); "Ask the seller" and adding downloads (C1 end) come with the staff and seller screens in DG5; the 30-day reminder and end of access (C4) are DG4 jobs; C5 not tested yet.

## 5. Batches

### DG5c as built (2026-12-22): reports and re-test

- **Found:** the daily rollup took a digital unit refund for a refund of the whole part (all units refunded, tax split and commission of the whole part). On review, 22 Dec shows refunded tax 247, 2 units and commission back 300 for the DG4 test refund of 1 unit, tax 165 and commission back 200; the ledger check would raise a mismatch once the day is 2 days old.
- **Fix:** `packages/payments/src/reports/rollup.ts` (DG-T60). Review corrects itself: the rollup job recomputes today and yesterday every 15 minutes.
- **Tests:** `digital-dg4.integration.test.ts` new case (own seller: unit refund then the rest, seller and product rows), fails without the fix (2 units instead of 1). `digital-data.integration.test.ts` still expected the DG0 hold key; it now checks the DG2 key (session, seller, kind).
- **Re-test (E2, automated, scratch DBs):** payments unit 291 and integration 216/218, API integration digital 22/22, workers 346/352. Every failure was checked: the rollup worked-example, rollup backfill, return-sweeper and file-scan tests pass on a fresh scratch DB or alone; the API bootstrap test needs the seeded buyer; CM3b and INV2a fail on left-over scratch data (older, unchanged).
- **Not done yet / next:** browser check on review: seller and admin reports for 22 Dec after the fix (E3), E2 by hand (a physical order placed, packed, delivered, cancelled, returned), and the open rows D2 end, D3 to D5, D9, Group F.
- **Review check (2026-12-22, commit e0c7e9c1, seeded test admin):** E3 passed: after the 09:15 rollup the 22 Dec rows show 1 refunded unit, tax 165, commission back 200 (platform, seller, product, seller money); admin Reports → Products shows the key 1 of 2 refunded ($19.99), the file none; commission, refunds and card fees match the ledger. A6/A7 passed in the browser: "Digital only" chip with clear, 2 results with "Instant download" / "Licence key", key product page rows. D2 end passed: staff granted DISP-2026-50F58D (double click, one request), the rest 1081 refunded as digital (tax 82, commission back 100), the used file ended, audit `dispute.adjudicated`, ledger balanced. Screenshots in `tmp/digital/dg5c/review/`.
- **Found on review, not changed:** (1) the ledger check counts only the card part of a sale (`gateway_clearing`), not wallet money (`wallet_reserved`), so 22 Dec "sales" is 900 apart (6067 against 5167) and will be flagged when the day is final; older than digital goods (wallet pay at checkout, plan/47) and likely part of the open 14 Dec mismatch. (2) A digital product page still shows the "Free shipping" coupon chip and "Condition: New". (3) `dispute_case.refund_transaction_id` is never written (all cases), old.
- **Fixed after the check (2026-12-22, not yet on review):** (1) as DG-T61: `ledger-check.ts` and `rollup.ts`, new test in `reports.integration.test.ts` (fails without the fix: 1 paid part instead of 2); (2) the product page of a digital product hides free-shipping codes (`public-coupon-badges.tsx`, `isDigital`), the Condition row and, for other sellers, the condition and shipping-time line (`pdp-buy-box.tsx`); tests added. Tests: payments unit 291, report integration 3/3 on a fresh scratch DB, workers report job 1/1, storefront 520. After deploy the 15-minute job fixes 21 and 22 Dec; 14 Dec needs `report:rebuild` for that day.
- **Fixes checked on review (2026-12-22, commit 70ec44a1):** after the 09:45 rollup, 21 and 22 Dec equal the ledger on sales, commission, refunds, card fees and payouts (22 Dec: sales 6067, commission 293, refunds 3245 with the staff grant: 2 refunds, 2 units, tax 247, commission back 300). The key's product page has no free-shipping chip and no Condition row, other codes stay; a physical page still shows Condition. 14 Dec rebuilt on the owner's OK (`report:rebuild --from=2026-12-14 --to=2026-12-14`, 16 paid parts, was 15): at the 10:15 run its ledger check passed, the day is final and the open `report_ledger_mismatch` issue from 16 Dec is resolved. No day before 20 Dec is left open.
- **Open rows, review check (2026-12-22, seeded buyer's own session, no sign-in):** D3 passed: a refund and "Show key" sent at the same moment for the unused key of SN-261222-KH4GHT: the refund succeeded (1737, digital), "Show key" got 404, the key was never shown and is free again, ledger balanced. F5 passed for My downloads: 390 px frame in dark mode, no sideways scroll, cards stack (seller screens not looked at). Small finding: a refunded key still shows a disabled "Show key" button. D4 passed (owner's OK): the escrow-release job run on review with a later clock, limited with `startAt` to the 22 Dec digital orders (a plain later clock would release 33 physical parts early): at 13 days 23 h nothing, at 14 days 1 min the unrefunded file part SN-261222-QHSPTG released 899, the refunded parts skipped, no physical part touched, ledger balanced. D9 passed: the digital access job run with a later clock (file remover stubbed to fail, so no file deleted; the refused EICAR zip goes with the normal job on 23 Dec): 31 days before no notice, 29 days before one notice (bell `buyer.digital_access_ending` and email "download your files before Dec 22, 2027" in review's Mailpit), the same day again none, after the end the access ended and My downloads shows "Download period over" with Download off. The seeded buyer's file on review is now ended and its part released (review data, test). D5 needs a `stripe listen` for review (none running; its secret is in review's `.env`). F1 to F3 need the delay and fault flags in review's `apps/api/.env`, set by the owner. E2 by hand skipped on the owner's OK (automated re-test stands).
- **D5, review check (2026-12-22, Stripe test mode, owner's `stripe listen` on review's own Stripe account):** the seeded buyer paid SN-261222-7MD37Q ($21.71, key) with the dispute test card; Stripe opened a dispute (fraudulent, 2171, fee 1500); the chargeback row was written, the key access went to `blocked` with the note naming the dispute (event `blocked`), ledger `chargeback_opened` 3671 balanced. Winning test evidence submitted: the chargeback closed as won, the access is `active` again (event `unblocked`), ledger `chargeback_won` 2171 balanced. Screens checked on 2026-12-23 with a second order SN-261223-2HY0DP (same card, dispute arrived by itself): My downloads shows "Not available" with Show key off and no Refund (no reason shown to the buyer); admin Digital sales (seeded test admin, signed out after) lists it as Blocked, the dialog shows "Blocked: Chargeback du_…", the note "A chargeback is open. The item stays blocked until the bank decides.", "Open again" off and the key never shown; after winning, Ready in both, log "Opened again". D5 passed. First try failed because the CLI was signed in to another Stripe sandbox and its secret did not match review's `.env` (owner fixed both).
- **Group F, review check (2026-12-23, owner set the flags in review's `apps/api/.env`):** F1 passed for the page load: with a 3 s delay on `/digital/v1/me/items`, My downloads shows the title and two skeleton cards, no counter and no empty state, then the list (action spinners not checked: with no fault the action would really run). F2 passed for Show key and Refund with a 500 and each body (envelope, malformed, empty): a double click sends one request, the dialog shows "Something went wrong. Please try again." and keeps the button for a retry, the key stays unused and not refunded. Download under F2 checked 2026-12-23 on SN-261223-4KSWSG: one request, the same message, still 9 left, nothing counted. Note: My downloads asks for the list twice on load (dev mode; not looked into). F3 on review (2026-12-23, owner set DevTools Offline): Show key, Refund and Download turn off at once, nothing is sent; finding: no offline message on the card or in the open dialogs, the buttons just go grey (`errors.offline` shows only when the list itself fails to load). Fixed 2026-12-23 (commit de92fc17): while offline, My downloads shows the offline line above the list and inside an open Show key or Refund dialog; unit test added. Checked on review 2026-12-23: the line shows above the list, a Refund dialog opened online then taken offline shows it with Refund off, back online the line goes away. F3 passed.
- **C rows, review check (2026-12-23, seeded buyer):** C2 passed (one confirm, key with Copy and Hide key, read again later with no confirm; small finding: Refund and its date stay on the card until a reload). C8 passed (digital-only and mixed notes; no order placed, cart put back). C6 mostly passed ("Digital items", Ready, key, "Open My downloads", no steps, delivery date, code or Return; confirmation wording right); findings: the order header badge says "Delivered" (DG-T3 says it should read as ready), a "Parcel history" section is shown (only "Order placed"), and "Open A-to-Z Dispute" shows, which D8 asks for but C6 says no (C6 wording to settle).
- **C rows, second pass (2026-12-23, owner: "do all"):** C1 passed on review with a new file order SN-261223-4KSWSG ($10.85, saved test Visa): Download takes the count from 10 to 9, a second download at once stays at 9; the limit at 10 and "Ask the seller" rest on the automated test (DG3 integration). C3 passed: a guest asking for a link gets 401, the old link after its 5 minutes gets 403; another buyer gets nothing (automated test, `DIGITAL_ACCESS_NOT_FOUND`). C5: new automated test (seller suspended, product archived, offer suppressed: the buyer still lists, downloads and sees the key), DG3 integration 6/6 on a fresh scratch DB. C7: cannot be made on review (in Stripe test mode a capture right after a good hold does not decline); it rests on `digital-charge-sweeper.integration.test.ts` (DG-T12) and the storefront test for "Payment not completed". C6: the A-to-Z button stays (D8), C6 reworded.
- **Fixes 2026-12-23 (commit fed70449, checked on review the same day: SN-261223-2HY0DP shows "Ready" in the header, no "Delivered", no "Parcel history", A-to-Z there; after Show key Refund and its date went at once; the download case rests on the unit test, no unused file left for the seeded buyer):** after Show key or the first download the card drops Refund and its date at once (was: until a reload); the order page badge of an all-digital order reads "Ready" (DG-T3), not "Delivered"; a digital part has no "Parcel history". Unit tests added (storefront 522). Then the orders list and the account page card: the order summary got `allDigital` (contract, default false, expand-only) and all three places use one `OrderStatusBadge`, so an all-digital order reads "Ready" there too (commit b0b0832a, checked on review 2026-12-23: the list shows Ready for the four all-digital orders, "Partly delivered" for the mixed one, Delivered for physical ones; the account card shows Ready).
- **Still open:** E2 by hand (physical order through cancel, delivery and return): left for the owner's manual test run, full steps in `Manual_UI_tests.txt` T593.
- **Small findings, not changed:** an order page shows one digital refund per part (the newest) when there were two; a failed digital card refund has no staff retry yet ("Refund started", from DG4).

### DG5b as built (2026-12-22): storefront

- **Contracts:** `search.ts` document `productKind`, `isDigital`, request `digitalOnly`; `storefront.ts` product detail `kind`.
- **Indexer:** `document-builder.ts` fills both fields; `isDigital` filterable in `meilisearch/setup.ts`. After deploy run `pnpm --filter @shopnetic/search-indexer reindex` (applies the settings and rebuilds every document).
- **API:** `buildSearchFilter` adds `isDigital = true`; the storefront product detail returns `kind`.
- **Storefront:** listing params, chips, facet panel, results, scroll loading and BFF `/api/search` carry `digitalOnly`; product card badge; buy box delivery and refund rows.
- **Tests:** indexer key product (digital, in stock with free keys), filter clause, URL key and chip, card badges, buy box for a file and a key.
- **Review check (2026-12-22, commit c0f72cf6, after `reindex` on review: 157 documents):** checked on the server-rendered pages and the BFF, not in a browser (extension not connected). A6: "Digital only" gives 1–2 of 2 results (the DG1 file and key) with "Instant download" and "Licence key"; unfiltered 104 results, no badge on physical cards; the Availability link adds `digitalOnly=true`, the chip removes only it (other filters and sort kept); BFF `/api/search?digitalOnly=true` gives the same 2 for scroll loading. A7: both digital product pages show the badge, "Instant, in My downloads once paid" and "Refund if not used, within 14 days", no shipping time or returns rule; a physical product page still shows "Ships within" and "-day returns".
- **Found on review (older, not DG5b):** the review search index holds 153 documents of products that no longer exist in the review database (left from an earlier reseed); they show as duplicate cards. `reindex` only adds, so it does not remove them. Removed on the owner's OK (2026-12-22): 153 documents with no variant in the review database deleted from the review index only (backup `tmp/search/review-cleanup/stale-docs-full-backup.json`); the index now holds 157 documents, search shows 54 products instead of 104 and no duplicates.
- **Not done yet / next:** a browser look at A6 and A7 (layout of the badge and chip).

### DG5a as built (2026-12-22): staff digital sales

- **Contracts:** `digital.ts` `adminDigitalSaleSchema`, `adminDigitalSaleDetailSchema`, `adminDigitalEventSchema`, `adminDigitalSaleListQuerySchema`, `adminAddDownloadsRequestSchema`, `adminAccessBlockRequestSchema`, `DIGITAL_STAFF_NOTE_MIN/MAX`; error codes `DIGITAL_CHARGEBACK_OPEN`, `DIGITAL_ACCESS_STATE`.
- **API:** `apps/api/src/digital/admin-digital-sales.service.ts`; routes on `admin/v1/digital`: `GET sales`, `GET sales/:accessId`, `POST sales/:accessId/downloads`, `POST sales/:accessId/block`, `POST sales/:accessId/unblock` (rate limited, `digital:manage`).
- **Admin:** page `/digital-sales` (Operations, "Digital sales"): search with debounce, status tabs, scroll list, `?target=` opens one unit; dialog with the access log, "Add 10 downloads" (file picker when there are several files), "Block" / "Open again" with a note, Reload on errors, double-click guard. Audit rows `digital_access` link to it.
- **Tests:** `digital-dg5.integration.test.ts` (3: search by order and email with the key never in the answer, add downloads with stale 409 and wrong-kind refusal, block / chargeback refusal / open again with audit rows); admin `digital-sales.test.tsx` (5).
- **Small fix in the same change:** a digital case's message placeholder asks what does not work (`messagePlaceholderDigital`) instead of tracking details.
- **Not done yet / next:** DG5b storefront filter and badges, product page without delivery and returns for a digital product; DG5c reports and statements, full re-test (Group E2, E3) and the open rows D2 end, D3 to D5, D9, Group F on review.
- **Review check E1 (2026-12-22, commit 1162ad7a, seeded test admin):** list of 4 sales, search by part of an order number; a refunded key shows no actions and no key; Add 10 downloads with a note, double click sends one request, 9 → 19 left, log shows staff and note; Block shows "Blocked" with the note in dialog and list, Open again back to Ready; a stale write gets 409 and changes nothing; the list answer has only `keyLast4`; three audit rows `digital_access` link back to the sale. Found and fixed: the search clear button said "Cancel" (now "Clear search"). Not checked: open chargeback on review (integration test only), Group F.

### DG4 as built (2026-12-22)

- **Payments:** `digital/refund.ts` (`refundUnusedDigital`, `beginDigitalRestRefund`, `endDigitalAccessForRefund`), `digital/chargeback.ts`; `operations/box-refund.ts` `prepareLineRefund` (shared with boxes); `operations/partial-refund.ts` (`DIGITAL_REFUND_REASON`, `LINE_REFUND`); `refund.ts` and `return-refund.ts` route the digital reason; `LockedParcel.isDigital`; points, tax record and credit note know digital refunds.
- **API:** `BuyerDigitalService.refund` and `POST digital/v1/me/items/refund`; `PaymentOperationsService.digitalRefund`; dispute window by kind, digital reason check, `canDispute` on for digital parts.
- **Workers:** escrow release by kind; `digital-access-sweeper.ts` (hourly) with the storage remover; `digital-dispatch.ts` for the two new notices; chargeback sync in `stripe-events-processor.ts`; refund notice case.
- **Storefront:** "Refund" with its confirm on a card in My downloads (until date, double-click guard, offline off, refused message pointing to "Report a problem"); the A-to-Z dialog of a digital part shows the digital reason and links to My downloads. Bell texts: buyer download period ending, seller keys running out.
- **Migrations:** `20270124100000_digital_dg4_refunds`, `20270124110000_digital_dg4_refunded_key`, `20270124120000_digital_dg4_file_deleted`.
- **Tests (scratch DB):** `digital-dg4.integration.test.ts` (5: unit refund with escrow −900 and the key back to stock, refusals used / other buyer / open case, rest refund after a unit refund sums to the total, whole-part refund ends every access, chargeback block and unblock; every ledger journal balanced), `digital-access-sweeper.integration.test.ts` (3: end and remind once, low keys once and again after a refill, file cleanup rules), digital, DG2 checkout and box suites (47). Unit: digital notices (3), storefront refund (3) and digital dispute dialog (1). API 627, payments 291, contracts 335, seller 240, storefront 514, workers digital/orders/notifications/payments/documents 170 pass. Three INV2a document sweep tests fail on the shared scratch DB when they run after the Stripe events suite: its older fixture writes succeeded captures without `succeeded_at`; not changed here.
- **Review check (2026-12-22, commit c881bd5c, new test buyer, Stripe test mode):** B4 the 3-D Secure test card was asked and completed at checkout, one charge of the digital part, released at once; C My downloads with "Refund" and its end date; D7 "Keep it" sends nothing, a double click on Refund sends one request; D1/D6 key refund: Stripe refund with tax, one refund line, the key back to stock, the item "Refunded" with "Show key" off, credit note "Refund of digital items" attached to the email "for digital items"; D2 after first use no "Refund"; D8 the A-to-Z dialog shows the digital reason and links to My downloads, the case opens as `materially_different`; D10 the seller got "Keys running out" (bell and email, 3 keys); no unbalanced journal in the review ledger. Small finding: the case message placeholder still said "Share tracking details…" (parcel wording); fixed 2026-12-22, a digital case now asks what does not work (`messagePlaceholderDigital`). Not checked on review: staff deciding the case (D2 end), D3, D4 (14 days), D5, D9, Group F (needs fault flags in the review `.env`).
- **Not done yet / next check:** a card refund that the bank refuses after the items ended shows "Refund started" (staff retry, as for box refunds); the seller and staff screens (blocked reason, add downloads) are DG5.

### DG0 as built (2026-12-22)

- **Probe** `pnpm --filter @shopnetic/payments stripe:digital-probe` (`src/scripts/digital-probe.ts`, 3 unit tests with a fake client). Run on review's Stripe test sandbox; output `tmp/digital/dg0/probe-run.txt`. Every hold it made was charged or cancelled. Results:

| Step | Result |
| --- | --- |
| 1 Not enrolled card, check asked | needs action (browser step), see DG-T25 |
| 2 Hold charged right after it was made | charged $9.74, card fee $0.58 |
| 3 Card that supports the check, not asked | held, no check |
| 4 Same card, check asked | needs action |
| 5 Card that always needs the check, two holds | each needs its own action |
| 6 Digital tax codes at Stripe | 93; the six of DG-T24 found |
| 7 Tax on $10.00 each | TX: 83 cents for all; NY: 0 for e-book, audio, video and image, 89 and 88 cents for software and game keys; PA: 80 cents for all. General goods: TX 82, NY 89, PA 80 |

- **Migration** `20270121100000_digital_dg0_schema`: `catalog.product.kind`, `orders.sub_order.kind` (index with status), `payment.checkout_authorization.kind` with the new key (session, seller, kind); the old key (session, seller) stays until DG2. `seller.seller.digital_allowed_at` / `_by` (both or neither). Schema `digital`: `file` (500 MB check, one live version per root), `license_key` (held needs a checkout and an end, sold needs a line; unique per offer and hash), `access` (file needs an end, key needs a key; one per unit and per key), `download_allowance` (never below 0), `access_event` (append-only trigger). Every old row is physical. Applied on two scratch databases; the schema and the SQL agree except for the id defaults and SQL-only indexes that earlier migrations also have.
- **Contracts** `digital.ts`: kinds, `partKindOf`, the limits (365 days, 10 downloads, 14 days refund and hold, 5-minute links, 10 files of 500 MB, 5 keys "running out"), allowed file types (name and type must agree), `DIGITAL_TAX_CODES`, `escrowDaysFor`, `accessEndsAt`, `canRefundUnused`. 6 unit tests. Nothing uses them yet.
- **Tests:** `digital-data.integration.test.ts` (7, payments, scratch DB). Removing three of the rules (file size, held key, append-only) made 3 of them fail; the rules were put back.
- **List of places that assume one part per seller, a box or stock** (DG1 to DG3 change them, each with a test):
  - *One part per seller:* `checkout.service.ts` (about 70 maps by seller: prices, discounts, shipping, tax parcels keyed by seller, holds `sessionId_sellerId`, the temporary id `sub_<sellerId>`, `subOrderIdBySeller`); `coupon-eval.ts` (about 40); `points-eval.ts`, `spend-tier.service.ts`, `shipping-price.service.ts`; wallet split per seller at placement. Database: `checkout_authorization` (session, seller).
  - *Needs a box:* the order mapper, seller orders, admin orders and deliveries, delivery, returns (`arrived.ts`), documents (packing slip), `sub-order-change.ts`, the payments operations (capture, pickup, refund, void, cash, box over and refund, return refund and replacement, `lockParcel`, `syncOrderStatus`), labels and tracking, payout statement, ledger read, the deadline sweeper and the outbox processor.
  - *Ship-by and pack deadlines:* `order-state.ts`, `box-view.ts`, seller and admin orders, admin reports, the deadline sweeper and the order notices and emails.
  - *Stock:* stock, offer, buy box, bulk offers, catalog health, warehouses, the storefront and campaign services, search and the search indexer, the checkout hold and its sweeper, returns stock.
  - *7 days:* `ESCROW_RELEASE_DAYS` in the escrow release job and `dispute-window.ts`; the return window in returns, storefront and messaging retention.
  - *Cash on delivery:* `cod.ts` and checkout.
- **Also found:** the SH4a test `label-data.integration.test.ts` made a return label without a return, which SH6's `label_return_check` refuses; the test now gives it a return (separate commit).

### DG1 as built (2026-12-22)

- **Permissions:** `seller:digital:manage` (seller bundle), `digital:manage` (Admin and Super Admin). They reach the database with `pnpm --filter @shopnetic/db db:seed`; sellers and staff sign in again.
- **API:** seller `GET /seller/v1/digital/offers/:offerId`, `POST …/files/upload-url`, `POST …/files`, `DELETE …/files/:fileId`, `GET|POST …/keys`, `POST …/keys/:keyId/withdraw`. Staff `PUT /admin/v1/digital/sellers/:sellerId` (`{ allowed }`), `GET /admin/v1/digital/offers?review=waiting|approved|not_approved|all`, `GET /admin/v1/digital/offers/:offerId`, `POST …/review` (with `expectedUpdatedAt`), `POST /admin/v1/digital/files/:fileId/link` (checked files only, 5-minute link, audited). Audit actions: `seller.digital_allowed`, `seller.digital_disallowed`, `catalog.product_kind_changed`, `digital.file_opened`, `digital.offer_approved`, `digital.offer_rejected`.
- **Seller portal:** kind choice in "Propose a product" only for an allowed shop (else a line on how to ask); offer form hides condition, shipping time, returns and stock for a digital product; offer list shows the kind, the review state with the note, and a Files or Keys button; Files window (upload with progress and cancel, "Being checked" / "Ready" / "Refused", replace, remove, checks every 10 s while a file waits); Keys window (paste, .txt/.csv import, result with repeats by line, last 4 only, counts, withdraw, show more). `?digital=<offerId>` opens the window (link in the refused-file notice).
- **Admin:** "Digital selling" switch in the seller window; page Catalog → Digital review (tabs waiting / not approved / approved / all, `?target=<offerId>`), detail with files (open checked ones), key counts, approve, reject with note; product form has the kind (refused with a clear message once the product has an offer).
- **Tests:** API `digital-dg1.integration.test.ts` (8), file signature unit test (3), workers clamd / dispatch / scan sweeper (8), contracts and auth tests, seller dialogs (8), admin review (8).
- **Review fixes (2026-12-22):** clamd crashed on `LogFile /dev/stdout` (line removed); the admin review window showed the raw offer status (now a label); the seller offers page loaded active offers only, so the `?digital=` link from the refused-file notice found no offer under review (now loads all, and fetches the offer if it is past the first page); the keys dialog date used `useFormatter` with no time zone (now `Intl.DateTimeFormat`).
- **A5 note:** the storefront label "Instant download" / "Licence key" comes with the storefront work in DG5; in DG1 A5 checks the staff review.

### DG2 as built (2026-12-22)

- **Code:** `checkout.service.ts` (parts, tax, holds, placement), `coupon-eval.ts` / `coupon.service.ts` (digital lines, per-line tiers and points), `cod.ts`, `cart.service.ts` and `digital-cap.ts` (file qty 1), `owned-files.ts`, payments `key-hold.ts` (hold, release, sell, counts), `offer-status.ts` (held keys sellable), buy box in API and workers, `storefront.service.ts`, search `document-builder.ts`, hold sweeper (expired keys), file scan sweeper (buy box after a verdict). Contracts: `kind` on checkout lines and groups, `needsDelivery`, cod `digital_items`, `DIGITAL_ALREADY_OWNED`.
- **Storefront checkout:** groups keyed by seller + kind; a digital group reads "Digital items from <shop>", "Ready to download or view right after payment", "No shipping"; a digital-only order skips the delivery step and shows "Billing Address"; the cash reason for digital items; "You already own this" sends the buyer back to the cart.
- **Tests:** `checkout-digital-dg2.integration.test.ts` (7, scratch DB): section 3 numbers to the cent (physical $29.76, digital $9.74, total $39.50, commission $2.25 / $0.90), B7, B1 (e-book only, outside our zones: tax 83 cents, total $10.83, no cash), B6, one file copy, B5 last key race with sold and out of stock, key release and sweeper, B3 points and wallet sums. Coupon unit tests (4 new), storefront checkout tests (5 new). All existing checkout, coupon, deal, spend tier, volume, tax, points and Stripe suites pass unchanged (they are the check that carts without digital items give the same amounts).
- **Old and new amounts (2026-12-22):** `checkout-amounts-compare.integration.test.ts` places seeded random carts without digital items (4 sellers, one with two warehouses; platform and seller codes of each kind, a spend tier, a buy 2 get 1 deal, a volume price, points, wallet, card and cash) and writes every money figure: session view, order, seller parts, lines, holds, ledger, coupon, tier and deal uses, points, wallet. It runs only with `CHECKOUT_COMPARE_OUT`. `tmp/digital/dg2/compare/run.sh` runs it on the last commit (exported outside the repo) and on the new code, each on a fresh copy of the same scratch database, and compares the two files. First run: totals equal, but in 41 of 300 carts a cent of wallet or line tax sat on another part or line, because the lines came back in database order in both versions (DG-T40). With the fixed order in both: **identical**, 300 carts (seed 51002) and 500 carts (seed 7); all 500 placed, 376 with two or more sellers, 122 cash, 293 with codes, 225 with a spend tier, 72 with a deal, 85 with a volume price, 174 with points, 105 with wallet.
- **Seen on the scratch database, not caused by DG2** (the last commit fails the same way): `cart.service` SH-T7 (fee 800, expected free) and `carrier-returns-sh6` SH-T83 (ledger 1354 cents apart), from data already in that database; the spend tier test leaves its `race-15` platform tier live, so the deal test fails when it runs after it on the same database.
- **Known gaps, left for later batches:** campaign and Slots stock readers, catalog health and warehouses do not know about digital offers yet (the CSV import does since 2026-12-29, RV-9); the outbox `parcels` payload has no kind (DG3 adds it with the release).

### DG2 review check and fixes (2026-12-22)

- **Passed on review:** B1 (e-book only: "1. Billing Address", no delivery step, cash off with the digital reason, order with a digital part, pending, no zone, no ship-by, not returnable), B2 (two groups for one seller), B3 (two codes, 1000 points and wallet: parts add up to the cent; the key is sold to the line), B5 (another buyer holds every free key: the offer stays on sale for that buyer and the product page shows "Currently unavailable" to others; keys free again after the hold runs out), B6, B7. Resiliency: slow hold (Place order disabled until the hold is back), 500 on the hold (translated message with Try again), offline (own offline message).
- **Fixed after the check (commit 92fdf8a0, checked on review 2026-12-22):**
  - The cart page counted digital lines in its shipping preview: an e-book alone showed "Shipping $4.99 · Get it by …". The cart now marks digital lines (`digital` on the cart line), quotes shipping on physical lines only, and shows "Digital items: no shipping, ready right after payment" for a digital-only seller group and "None, digital items only" in the summary (DG-T35).
  - Checkout summary for a digital-only order said "Shipping & handling: FREE"; now "None, digital items only".
  - Step numbers: with no delivery step, payment and review are 2 and 3 (were 3 and 4).
  - A seller's physical part is listed before its digital part.
  - Search showed approved digital offers as out of stock with no price: the buy box was worked out, but no `offer.updated` event went out, so the search document was never rebuilt. Every digital status refresh now writes `offer.updated`; the file scan sweeper writes it again after the buy box (DG-T38). One-time script for offers set up before this: `pnpm --filter @shopnetic/api digital-refresh` (lists) and `--apply` (refreshes status, buy box and search).
  - Two hold calls at once reserved the stock twice (DG-T41).
- **Tests added:** DG2 integration 4 new (cart preview without shipping for digital lines, physical part first, `offer.updated` on a key change, double hold call holds once; the last one fails without the lock); storefront 3 new (step numbers, summary without shipping, cart group and summary for digital).
- **Fix check on review (2026-12-22):** `digital-refresh --apply` refreshed the 2 digital offers; search now lists them in stock at $9.99 and $19.99. B8: a key-only cart reads "Digital items: no shipping…" and shipping "None, digital items only", total $19.99; with the shoes added, shipping is for the shoes only. B9: digital-only checkout reads 1. Billing Address, 2. Payment Method, 3. Review & Place Order, and the summary says "None, digital items only". Mixed checkout lists the physical part first. F6: four quick clicks on "Continue to review" with a 2 s delay sent one hold request; one stock reservation and one held key. One more test after the check: free shipping over $30 is not reached by an e-book ($25 shirt + $10 e-book still pays $4.99 in the cart).
- **Left for DG3/DG5 (seen on the check):** payment note "charged when the parcel leaves" and the confirmation page "Shipping Address" for digital parts (DG3); product page shows delivery and returns for a digital product (DG5, A5 note).

| Batch | Contents | Done when |
| --- | --- | --- |
| DG0 | Probe on Stripe test mode: 3-D Secure asked for on demand, charge right after the hold, digital tax codes for "1 year of access". List of every place that expects one part per seller, a box or stock. Migrations and rules (contracts), nothing visible | Probe results and the list are in this file; all current tests pass unchanged |
| DG1 | Staff allow a seller; product kind; seller uploads files and pastes or imports keys; scan; review shows files; stock of keys | An allowed seller can prepare a product; buyers cannot buy it yet |
| DG2 | Part key "seller + kind" in cart, checkout, tax, coupons, points, wallet, holds and placement | A mixed cart gives two parts with the numbers of section 3; carts without digital items give exactly the same amounts as before |
| DG3 | Charge after placement, release, order page, "My downloads", links, key view, invoice, notices | A buyer pays and downloads within a minute |
| DG4 | Refund until first use, disputes, chargeback block, 14-day hold, jobs | All refund paths balance in the ledger |
| DG5 | Admin screens (digital sales, access log, add downloads, block), storefront filter and badges, reports, full re-test of orders, refunds and payouts. Built in three parts: DG5a staff screens, DG5b storefront, DG5c reports and re-test | Section 6 passes on review |

DG2 has the highest risk: it changes the code that every order uses. It ships alone, with a comparison test of old and new amounts over many random carts.

## 6. UI Tests Specification

### Group A — Selling (DG1)

- A1 A seller who is not allowed sees no digital choice and a line how to ask; the API refuses too. Staff switch it on → the choice appears; audit row.
- A2 File product: upload PDF and ZIP → "Being checked", then "Ready". A program file or one above 500 MB is refused with a clear message.
- A3 Test virus file → "Refused"; the offer cannot be sold; the seller is told.
- A4 Keys: paste 5 lines with 1 duplicate → 4 added, the duplicate is named. The list shows only the last 4 characters.
- A5 Staff open the files in the review and approve; the product shows "Instant download" or "Licence key".
- A6 (DG5b) Search with "Digital only" shows only downloads and keys, each card with "Instant download" or "Licence key"; removing the chip shows all again; paging keeps the filter.
- A7 (DG5b) A digital product page shows the badge, "Instant, in My downloads once paid" and "Refund if not used, within 14 days", no shipping time or returns rule; a physical product page is unchanged.

### Group B — Buying (DG2, DG3)

- B1 E-book only → no delivery step, no shipping, billing address asked, no cash on delivery. After paying: "Ready to download" and an email with a link.
- B2 Shirt and e-book of one seller → one checkout, one payment step; totals as in section 3; the e-book is ready at once, the shirt "To confirm".
- B3 Seller code, spend tier, points and wallet on a mixed cart → order total equals the sum of both parts to the cent.
- B4 Card that needs the bank check → check once, then both holds. Check refused → nothing is charged and the cart stays.
- B5 Two buyers take the last key at the same time → one gets it, the other sees "Out of stock".
- B6 An address outside our zones: e-book can be bought, the shirt cannot.
- B7 Owning the file already → "You already own this" with a link to it.
- B8 Cart with an e-book only → the seller group says "Digital items: no shipping", the summary says shipping "None, digital items only", the estimated total has no shipping. Mixed cart → shipping only for the shirt.
- B9 Digital-only checkout → steps read 1. Billing Address, 2. Payment Method, 3. Review; a mixed order lists the physical part first.

### Group C — Using (DG3)

- C1 Download → counter goes from 10 to 9; again within 5 minutes → still 9. After 10 → message and "Ask the seller". The seller adds 10.
- C2 "Show key" asks once ("no refund after this"), then shows the key with a copy button; it can be read again later.
- C3 Another buyer, a guest or an old link → no file.
- C4 Year over → "Access ended" and no download; a key can still be read. Reminder mail 30 days before.
- C5 Seller suspended or product removed → the buyer can still download.
- C6 Order page: a digital part reads "Digital items" with "Ready" (the order badge too, never "Delivered"), its files and keys under it and a link to My downloads; no steps, parcel history, delivery date, code or Return. "Open A-to-Z Dispute" stays, with the digital reason (D8). Confirmation page: "Digital items, ready in My downloads once paid"; when every part is digital, "Billing Address" and shipping "None, digital items only".
- C7 Declined charge after the hold → the digital part shows "Payment not completed. You were not charged."; one email; the physical part unchanged.
- C8 Payment step: digital only → the note says digital items are charged right after placing the order; mixed → it also says each parcel is charged when it leaves the seller.

### Group D — Refunds and money (DG4)

- D1 Unused file on day 5 → "Refund" → money back at once, access ended, credit note; the physical part is unchanged.
- D2 After a download or after the key was shown → no "Refund"; "Report a problem" opens a dispute. Staff grant it → refund, access ended.
- D3 Refund and first download at the same moment → only one succeeds.
- D4 Day 14 passes → the seller's money is free; not before. The physical part keeps 7 days.
- D5 Chargeback → access blocked, staff see why; won → open again.
- D6 Refunded unused key is sold to the next buyer; a shown key never.
- D7 "Refund" asks first ("Keep it" sends nothing); a double click sends one request; offline the button is off.
- D8 The A-to-Z dialog of a digital part says "Faulty, not working or not as described" and links to My downloads.
- D9 30 days before a file's year ends the buyer gets one notice (bell and email); on the day it ends the item shows "Download period over".
- D10 A key offer drops to 5 free keys → the seller gets one bell and email; after adding keys and dropping again, one more.

### Group E — Staff and re-test (DG5)

- E1 Staff see digital sales with the access log, add downloads and block with a note; the key itself is never shown.
- E2 Orders without digital items: place, pack, deliver, cancel, return, pay out → as before.
- E3 Seller statement, reports and invoices contain both parts once.

### Group F — Loading, Error & Network Resiliency

- F1 Slow API → skeletons on "My downloads", files and keys; the counter is never shown as 0 while loading.
- F2 500 or malformed answer on download, show key and refund → message with Try again; no download is counted.
- F3 Offline → offline message; an interrupted upload can be started again. Double click on Refund, Show key and Download → one request.
- F4 Scanner down → files stay "Being checked"; everything else works.
- F6 Slow hold → "Place your order" disabled until the hold is back; double click on "Continue to review" → one hold request and one reservation per line.
- F5 390 px and dark mode: downloads, key dialog, seller file and key screens without sideways scroll.

## 7. Left out for now

Subscriptions, streaming in the browser, automatic updates, activation limits and checks of keys, keys from the seller's own server, watermarks with the buyer's name, gifts, sales outside the USA, refunds started by the seller.

## Changelog

- 2026-12-22 — Open rows checked on review: D3, D4, D9, F5 (My downloads) pass; manual tests written: `Manual_UI_tests.txt` section 30 (T580–T595), `41` R16 (T596–T624). Still open: D5, F1–F3, C1–C3 and C5–C8 in a browser, E2 by hand.
- 2026-12-22 — D5 chargeback checked on review (data side): blocked on the dispute, open again when won; screens still to look at.
- 2026-12-23 — F1 (page load) and F2 (Show key, Refund; envelope, malformed, empty) checked on review.
- 2026-12-23 — D5 screens checked on review (buyer and staff, blocked and won): D5 passed; F3 finding: no offline message on My downloads.
- 2026-12-23 — F3 fix: offline line on My downloads and in the Show key / Refund dialogs.
- 2026-12-23 — F3 fix checked on review: F3 passed.
- 2026-12-23 — C2 and C8 checked on review (pass); C6 mostly passes with three findings.
- 2026-12-23 — C1, C3 checked on review; C5 test added; C7 rests on automated tests; fixes: Refund gone after first use, all-digital order badge "Ready", no parcel history on a digital part; C6 reworded (A-to-Z stays).
- 2026-12-23 — Fixes fed70449 checked on review (order badge Ready, no parcel history, Refund gone after Show key).
- 2026-12-23 — Orders list and account card: all-digital order reads "Ready" (`allDigital` on the order summary, shared `OrderStatusBadge`).
- 2026-12-23 — F2 Download checked on review (500: message, nothing counted).
- 2026-12-23 — Orders list and account card "Ready" badge checked on review.
- 2026-12-23 — Digital goods Shipped (test mode); E2 by hand left in `Manual_UI_tests.txt` T593 with full steps.
- 2026-12-22 — DG5c review check (E3, A6, A7, D2 end passed) and two fixes: ledger check counts wallet money (DG-T61), digital product page hides free-shipping codes and condition; both fixes checked on review the same day.

- 2026-12-22 — DG5c built (DG-T60): daily report counts digital refunds per unit; stale hold-key test updated; automated re-test of orders, refunds, payouts and reports. Browser check on review not done yet.

- 2026-12-22 — DG5b A6 and A7 checked on review over HTTP after the reindex (no browser); stale search documents found on review.
- 2026-12-22 — DG5b built (DG-T57 to DG-T59): "Digital only" search filter, card badges, product page delivery and refund rows for digital products. Needs a reindex on deploy. Not yet checked on review.

- 2026-12-22 — DG5a E1 checked on review (staff digital sales); clear-search label fixed.
- 2026-12-22 — DG5a built (DG-T54 to DG-T56): staff digital sales page with access log, add downloads and block / open again with a note; digital case placeholder fixed. Not yet checked on review.

- 2026-12-22 — DG4 built (DG-T46 to DG-T53): refund of unused items, whole-part and dispute refunds, digital dispute reason and 14-day window and hold, chargeback block, hourly digital job (end access, reminder, low keys, file cleanup), notices. All refund paths balance in the ledger in the scratch tests; browser check on review not done yet. UI spec D7 to D10 added.
- 2026-12-22 — DG3 built (DG-T42 to DG-T45): charge right after placement and release, charge job, buyer downloads and key API, My downloads and the order page, notices, invoice "Bill to". Tests pass on the scratch DB; browser check on review not done yet. UI spec C6 to C8 added.
- 2026-12-22 — DG2 fixes checked on review (B8, B9, F6, search after `digital-refresh --apply`); free-over test case added. DG2 done.
- 2026-12-22 — DG2 checked on review (B1, B2, B3, B5, B6, B7, resiliency). Fixes built: cart shipping preview and summaries for digital items, step numbers, physical part first, `offer.updated` for search on every digital refresh plus `digital-refresh` script, one hold at a time (DG-T41, older than DG2). UI spec B8, B9, F6 added.
- 2026-12-22 — DG2 comparison test of old and new amounts built and run (identical over 300 + 500 random carts after DG-T40, fixed line order). DG-T40 added.
- 2026-12-22 — DG2 built (Claude): DG-T33 to DG-T39 added, "DG2 as built" in section 5. Not yet checked on review.

- 2026-12-22 — DG1 built (Claude): DG-T28 to DG-T32 added, DG-T8 as built noted, "DG1 as built" in section 5. Not yet checked on review.
- 2026-12-22 — DG1 checked on review (Claude): A1–A5 and F4 pass with ClamAV (clean PDF Checked, EICAR zip Refused with bell and email, staff Open audited); four review fixes listed in section 5.

- 2026-12-22 — DG0 checked on review: migration applied, 5 `digital` tables, all 108 products and 168 seller parts physical; buyer's 50 old orders and the seller's orders open through the API, product page opens, no API errors. Review build needs the review API running (no code change).
- 2026-12-22 — DG0 built (Claude): probe run on the Stripe test sandbox (section 5), migration `20270121100000_digital_dg0_schema`, contracts `digital.ts`, DG-T24 to DG-T27 added. Proposals DG-P1 to DG-P10 accepted. Not yet checked on review.
- 2026-12-21 — Written by Claude after the owner's six decisions.
