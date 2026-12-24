# C — Order lifecycle, returns, shipping (code sweep 2026-12-23)

Repo audited: `/var/www/html/idea/shopnetic-review` (dev-shb, HEAD 1c2a0d99). Read-only; no tests run (code only).
Paths below are relative to that repo.

## Coverage

| Sub-area | Result |
|---|---|
| Delivery staff: pool, take, release, pickup (capture), attempt failed, deliver (code / override / COD cash), code tries (`apps/api/src/orders/delivery.service.ts`, `packages/payments/src/operations/pickup.ts`) | checked, clean |
| COD cash: collect at delivery, hand-in, own-cash ban, difference needs a note (FE zod + DB check), idempotent client id (`cash.service.ts`, `packages/payments/src/operations/cash.ts`, migration `20261126100000_cash_on_delivery`) | checked, clean |
| Seller orders: confirm, pack, split, cancel (part / box), received back, auto-accept setting + audit (`seller-orders.service.ts`, `sub-order-change.ts`) | checked, clean |
| Buyer cancel (part / box), own-only lookup under lock (`orders.service.ts`) | checked, clean |
| Admin orders cancel / send-back, admin deliveries reassign / flag check / retry refund (`admin-orders.service.ts`, `admin-deliveries.service.ts`) | checked, clean (retry audit pattern: see F-032) |
| Deadline sweeper: late flags, hold reminder, card auto-cancel 12 h before expiry, COD 7 days, late box cancel, charged box cancel; recheck under lock (`apps/workers/src/orders/order-deadline-sweeper.ts`) | checked, findings: ORD-06 |
| Returns: buyer create (ownership, arrived units, qty caps, mixed reasons, replacement stock), buyer cancel / escalate, seller inspect, admin cancel / force accept / own-staff / retry refund (`returns.service.ts`) | checked, findings: ORD-05, ORD-07 |
| Return trips by own staff: take, pickup with code, failed pickup, send-back (`delivery-returns.service.ts`) | checked, clean (skimmed, status gates and code checks under row lock) |
| Admin returns console / seller returns list (UI) | checked, findings: ORD-02, ORD-03 |
| Carrier webhook: token, HMAC, test-key guard, idempotent store, re-enqueue (`apps/api/src/shipping/carrier-webhook.controller.ts`, `packages/payments/src/carrier/webhook-hmac.ts`) | checked, findings: ORD-08 |
| Tracking processor: ordering, never backwards, voided / closed scans, carrier RETURNED -> box back + refund (`packages/payments/src/carrier/tracking.ts`) | checked, findings: ORD-01 |
| Lost by carrier, label void / correction / bill, attention reasons (`labels-admin.service.ts`, `tracking.ts` `markLostByCarrier`) | checked, findings: ORD-01 |
| Shipping zones + settings: advisory lock for area overlap, stale check, soft delete + restore (`shipping-zones.service.ts`) | checked, findings: ORD-04 |
| Shipping costs report + CSV (`shipping-costs.service.ts`) | checked, clean (CSV names escaped) |
| Admin UI: returns, shipping, carrier labels, cash (F-010 items 1-4) | checked, see Gemini section |
| NOT covered in depth | `order-dispatch.ts` / `order-notifications.ts` (bell + email routing), `escrow-release-sweeper.ts`, `return-sweeper.ts` beyond step list, `packages/payments/src/carrier/labels.ts` buy/void flow internals, `return-refund.ts` money math, storefront order/return pages, seller order page components. Not run live. |

## Gemini findings

- **F-010 item 1** (admin returns `onChanged` reloads): **CONFIRMED.** `apps/admin/src/features/returns/admin-returns-view.tsx:463-470`: `onChanged` and `onReload` both call `load()`. `load()` runs `setLoading(true)` (`:84`), and the table becomes a 2-row skeleton (`:214-218`). Every action in the detail panel blanks the list and fetches it again.
- **F-010 item 2** (shipping zone save `resync()`): **PARTLY.** `apps/admin/src/features/shipping/shipping-view.tsx:131-135`: `onSaved` drops the `ShippingZoneView` it receives (`zone-form-modal.tsx:27`) and calls `resync()`, which fetches the whole view again. But `load()` (`:23-31`) keeps the old `view` on screen, so there is no skeleton flash. It is a full re-fetch, but users see no layout shift.
- **F-010 item 3** (carrier labels `write()` reloads): **CONFIRMED.** `apps/admin/src/features/carrier-labels/labels-view.tsx:147-149` calls `await load()` after every write. `load()` runs `setList(null)` (`:111`), so the list goes to a skeleton. It also throws away the pages fetched by "load more" (`:123-134`), so after acting on row 40 the admin is back on page 1.
- **F-010 item 4** (cash `receive` reloads): **PARTLY.** `apps/admin/src/features/cash/cash-view.tsx:121-133`: the row is removed locally first. Then `load('holders', true)` runs with `keep = true`, which skips `setList(null)` (`:57`), so there is no skeleton. The comment says this is deliberate: a parcel paid in the meantime brings the row back. It is a background re-fetch, not a disruptive reload.
- **F-032** (audit row before the retryable return refund): **PARTLY.** `apps/api/src/orders/returns.service.ts:1435-1443`: `returns.refund_retried` is committed on its own, outside any transaction, before `payments.returnRefund`. The row records that staff asked for a retry, so a refusal from the bank afterwards does not make it false. Two cases do leave a misleading row:
  - `prepareReturnRefund` rechecks state under the lock and throws `INVALID_STATE` (`packages/payments/src/operations/return-refund.ts:110-112`), for example when a second admin already retried.
  - The `failed` precheck (`returns.service.ts:1426-1434`) runs without a lock, so two concurrent retries write two audit rows.

  The same pattern is in `admin-deliveries.service.ts:424-437` (`orders.refund_retried`). LOW.

## Findings

### ORD-01 — Tracking job locks label before seller part; label/cancel paths lock seller part before labels (lock-order inversion, deadlock)
- **Severity:** MED
- **Where:**
  - `packages/payments/src/carrier/tracking.ts:173` locks the label (`lockLabelRow`), then `:206` locks the seller part (`lockParcel` = `sub_order` FOR UPDATE, then the authorization).
  - `packages/payments/src/carrier/labels.ts:119-126` (`lockLabelPart`, used by request, void, own-staff and cancel paths at `:150, :383, :403, :506, :707, :997, :1203`) locks the seller part, then the labels.
  - `tracking.ts:485` then `:509-513` (`markLostByCarrier`) locks the seller part, then writes to the label.
  - Plan rule: `plan/50-shipping.md:109` SH-T14 "Lock order: seller part, then its boxes, then the authorization"; `plan/42` section 5 "sub-order, labels, authorization".
- **What is wrong:** The carrier webhook job takes the locks in the opposite order to every API path that changes a label or cancels a part.
- **Failure scenario:** A Shippo scan for box A is processed while the seller presses "Void label", an admin presses "Lost by carrier", or the seller or admin cancels the part:
  1. The job holds the label row and waits for the `sub_order`.
  2. The API holds the `sub_order` and waits for the label row.
  3. Postgres raises 40P01 and aborts one side. `inTransaction` (`packages/payments/src/operations/common.ts:21-26`) does not retry.

  If the API side is aborted, the seller or admin gets a 500 and must retry. If the job side is aborted, BullMQ retries it (fine). The plan's claim "a deadlock ... is retried" (`plan/42` section 5) is not implemented for these paths.
- **Fix:** In `processTrackingEvent`, read `label.subOrderId` first. Then lock the `sub_order` (`lockParcel`), then the label row: the same order as `lockLabelPart`. Optionally add a 40P01/40001 retry wrapper to `inTransaction`.
- **Confidence:** sure (order inversion), likely (rare in practice).
- **Live check idea:** In two psql sessions, run in this order:
  1. Session 1: `BEGIN; SELECT 1 FROM shipping.label WHERE id=$L FOR UPDATE;`
  2. Session 2: `BEGIN; SELECT 1 FROM orders.sub_order WHERE id=$S FOR UPDATE;`
  3. Session 1: `SELECT 1 FROM orders.sub_order WHERE id=$S FOR UPDATE;`
  4. Session 2: `SELECT 1 FROM shipping.label WHERE sub_order_id=$S FOR UPDATE;`

  Expect `deadlock detected`. On the review stack, `carrier:send-event` TRANSIT for a box and a seller "Void label" fired at the same moment.

### ORD-02 — Admin returns console and seller returns list never page past the first 20 rows
- **Severity:** MED
- **Where:**
  - `apps/admin/src/features/returns/admin-returns-view.tsx:83-109`: parses `meta.nextCursor` (`:24`) but never uses it. No "load more" anywhere in the file.
  - `apps/seller/src/features/returns/seller-returns-view.tsx:60-85`: same, `/api/seller/returns?tab=` with no cursor.
  - The API pages at `limit` default 20: `packages/contracts/src/returns.ts:396`, `apps/api/src/orders/returns.service.ts:1385-1413` and `:833-842`.
- **What is wrong:** Only the newest 20 returns (per filter / tab) can ever be listed.
- **Failure scenario:** With 21 or more returns, older returns disappear from both consoles, including `received` returns waiting for inspection and `under_review` ones. Admins and sellers can reach them only by luck with a narrower filter, or by a deep link. The seller may miss an inspection deadline, after which the return sweeper auto-accepts it.
- **Fix:** Add cursor "load more" (or the shared scroll loader used by `orders-view.tsx:78-90` / `labels-view.tsx:123-134`), keyed by `nextCursor`.
- **Confidence:** sure.
- **Live check idea:** Seed 25 returns for one seller (or use an existing heavy seller). Open admin `/returns` and seller Returns, and count the rows: 20, no control to see more. Then `SELECT count(*) FROM orders.return_request WHERE seller_id=…` to compare.

### ORD-03 — Admin returns "seller" filter is a raw-UUID text box that fetches on every keystroke
- **Severity:** LOW
- **Where:**
  - `apps/admin/src/features/returns/admin-returns-view.tsx:183-186`, with placeholder `apps/admin/messages/en/orders.json:254` "Filter by seller UUID...".
  - `load` depends on `sellerId` (`:109`) and the effect runs on every change (`:111-113`). There is no debounce.
  - The API requires `z.string().uuid()` (`packages/contracts/src/returns.ts:384`).
- **What is wrong:** A human must paste a database id (VERIFY_RULES section 4). While typing, each partial value sends a request that fails validation (400), so the table flips between skeleton and the "load failed" panel.
- **Failure scenario:** An admin types `3f2a…` character by character and sees 36 requests and error flashes. They cannot search by shop name at all.
- **Fix:** Replace the box with a seller picker (shop name search, like other admin lists), or at least debounce and send only when the value parses as a UUID.
- **Confidence:** sure.
- **Live check idea:** Open admin Returns with DevTools Network open and type in the seller box. One `/returns?sellerId=` request per key, with 400s until 36 characters.

### ORD-04 — Shipping zone and shipping settings audit rows are written after the commit, outside the transaction
- **Severity:** LOW
- **Where:**
  - `apps/api/src/shipping/shipping-zones.service.ts:81, :113, :130, :145`: `this.record(...)` runs after `this.locked(...)` returns.
  - `:196-204`: `this.audit.record(...)` runs after `$transaction`.
  - `AuditService.record` accepts a `tx` (`apps/api/src/audit/audit.service.ts:30-31`), but none is passed.
- **What is wrong:** A staff write to platform pricing can commit with no audit row if the audit insert fails, or if the process dies between the two statements. The other order services in this area write audit inside the same transaction (e.g. `delivery.service.ts:452-470`, `sub-order-change.ts:129`).
- **Failure scenario:** A zone price change is saved, the audit insert then fails (connection drop), and the audit log shows no record of who changed shipping prices.
- **Fix:** Pass `tx` to `this.audit.record` inside `locked(...)` and inside the settings transaction.
- **Confidence:** sure (code), needs live check for impact.
- **Live check idea:** Code only. Optionally make `identity.audit_event` insert fail for the API role in a scratch DB, then save a zone: the zone row changes and no audit row exists.

### ORD-05 — Return window never closes while one box of the part is still under way
- **Severity:** LOW
- **Where:**
  - `apps/api/src/orders/returns.service.ts:387-393`: the window is checked only when `sub.deliveredAt !== null`.
  - `deliveredAt` is set only when the whole part becomes `delivered` (`packages/payments/src/boxes/boxes.ts:231`, `packages/contracts/src/order-boxes.ts:122-125`).
  - Lines from boxes that already arrived are returnable (`arrivedUnitsOfPart`, `:381-384`).
- **What is wrong:** SH-P8 says the window starts with the last box. If a later box never arrives (own-staff overdue is "never automatic", OL-D6; a carrier box with no news until an admin acts), the delivered box stays returnable with no time limit.
- **Failure scenario:** Box 1 is delivered on day 0. Box 2 stays `picked_up` for 3 months because staff forget it. On day 90 the buyer can still open a changed-mind return for box 1.
- **Fix:** Fall back to the latest arrived box's `delivered_at` (or `picked_up_at` + cap) when the part has no `deliveredAt`. Or decide with the owner and document the open-ended case in `plan/50` SH-P8.
- **Confidence:** likely (owner may accept it).
- **Live check idea:** A two-box part with box 1 delivered: `UPDATE orders.parcel SET delivered_at = now() - interval '60 days' WHERE id = box1`, keeping box 2 `picked_up`. Then POST a buyer return for a box 1 line and expect 201 (no `window_closed`).

### ORD-06 — A card parcel paid wholly with the wallet is never auto-cancelled
- **Severity:** LOW
- **Where:**
  - `apps/workers/src/orders/order-deadline-sweeper.ts:259-273`: 4a uses an inner `JOIN payment."authorization"`.
  - `:288-311`: 4b covers COD only.
  - Wallet-only card parts have no authorization (`plan/42` section 4 wallet paragraph; `packages/payments/src/operations/pickup.ts:66-71`).
- **What is wrong:** OL-D10 (cancel before the hold runs out) and the COD 7-day rule both have a wallet-only counterpart that is missing. Such a part has no expiry at all.
- **Failure scenario:** A wallet-only part is packed but never picked up, or the seller never confirms and the buyer does not cancel. Stock stays committed and the wallet money stays in `wallet_reserved` indefinitely. Nobody is forced to act.
- **Fix:** Owner decision. Either add a 4c "wallet-only card part not picked up N days after placement → `autoCancelSubOrder(..., 'late')`", or record in `plan/42` / `plan/47` that wallet-only parts are left to the buyer and seller.
- **Confidence:** sure (code), needs owner decision.
- **Live check idea:**
  ```sql
  SELECT s.id
  FROM orders.sub_order s
  JOIN orders."order" o ON o.id = s.order_id
  LEFT JOIN payment.authorization a ON a.sub_order_id = s.id
  WHERE o.payment_method_type = 'card'
    AND a.id IS NULL
    AND s.wallet_paid_minor = s.total_minor
    AND s.status IN ('pending', 'confirmed', 'packed')
    AND o.placed_at < now() - interval '7 days';
  ```
  Any rows found are stuck parts.

### ORD-07 — Suspended seller cannot see or inspect returns (orders still allowed)
- **Severity:** LOW
- **Where:**
  - `apps/api/src/orders/returns.service.ts:1729-1737`: `sellerIdOf` always calls `assertCan(SELLER_RETURNS_MANAGE)`.
  - Compare `seller-orders.service.ts:152-174`, where ownership decides while suspended (`plan/42` section 8 line 201: "the suspension takes the grant away").
- **What is wrong:** A suspended seller keeps fulfilling orders but gets 403 on the returns list, detail and inspect.
- **Failure scenario:** A suspended seller receives a damaged-claim return and cannot reject it. After `seller_deadline_at` the return sweeper auto-accepts every line as `resellable` (`apps/workers/src/orders/return-sweeper.ts:120-160`). The buyer is refunded, the item goes back to stock as resellable, and the seller had no chance to inspect.
- **Fix:** Use the same rule as `SellerOrdersService.sellerIdOf`: only an `approved` seller needs the grant, and a suspended one is allowed by ownership. Add this to `plan/47`.
- **Confidence:** likely (needs live check that suspension removes `seller.returns:manage`).
- **Live check idea:** On review, suspend a seller with a `received` return. As that seller, call `GET /seller/v1/returns` and expect 403. Then call `POST /seller/v1/returns/:no/inspect` and expect 403.

### ORD-08 — Carrier webhook HMAC has no timestamp tolerance
- **Severity:** LOW
- **Where:** `packages/payments/src/carrier/webhook-hmac.ts:47-70`: `t=` is parsed and signed but never compared with the current time.
- **What is wrong:** A captured signed request can be replayed forever. Today the damage is limited: events are deduplicated by `eventRef` (`tracking.ts:40-100`) and the URL token is also required. But the HMAC check gives no replay protection, which is the usual point of a `t=` field. The HMAC secret becomes required with the live key (`plan/50` SH-T70).
- **Failure scenario:** Someone who obtained one signed body and the URL (logs, proxy) can resend it. A body with a fresh `eventRef` cannot be forged, so the risk is low. It matters if `eventRef` is ever derived from the payload in a way that an old event re-submitted after cleanup of `shipping.tracking_event` is treated as new.
- **Fix:** Reject `|now - t| > 300 s` before computing the HMAC.
- **Confidence:** sure (code), low impact.
- **Live check idea:** Sign a body with `t = now - 86400` using `signCarrierWebhookHmac` and POST it to `/shipping/v1/carrier/webhook/:token`. Expect 200 today.

## Deferred, not flagged

- `plan/42` section 12 "Out of scope (later)": seller health score, made-to-order goods (handling over 5 days), COD fee, delivery area limits. Returns, partial parcels, carriers and labels, payouts and Stripe fees, invoices, sockets and disputes are also on that list but were built later in `plan/47`, `plan/50`, `plan/44` and `plan/45`, so they were checked here.
- `plan/47` section "later" (`:342`): restocking fees, partial-amount refunds chosen by the seller, seller return policy text, return-rate metrics/enforcement, messaging on returns, return-abuse fraud rules, wallet top-ups / gift cards / bank payouts to buyers, digital returns.
- `plan/50`: Express service level (SH-P3), `free_over_minor` column clean-up (`:98`), HMAC secret mandatory only with the live key (SH-T70), live carrier key not switched on.
- `plan/42` section 13 rows marked "review pending" / "Not run" (e.g. 1.6 suspended seller, 5.2–5.6): these are status notes, not code gaps. ORD-07 is a returns-side gap, separate from 1.6.
