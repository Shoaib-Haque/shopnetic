# Code sweep: promotions, campaigns, reports, migrations (prefix PRM)

Read-only audit of `/var/www/html/idea/shopnetic-review` at `1c2a0d99` (branch dev-shb), 2026-12-23.
Plans read: `plan/34`, `plan/49`, `plan/30` (decisions and "as built" sections), `plan/VERIFY_RULES.md` sections 3, 4, 6.
I ran nothing except grep/read, `git log -S` / `git show` (read-only), and one small Python index-name comparison script kept in the scratchpad.

## Coverage

| Sub-area | Result |
| --- | --- |
| Coupon apply / claim / limits / budget (`apps/api/src/coupons/coupon.service.ts` applyCoupon, redeemAtPlacement; `coupon-eval.ts` checkSlot, checkLimits) | checked, clean (the coupon row is locked FOR UPDATE on both paths, limits count live claims plus redemptions, an idempotent replay is skipped) |
| Coupon reversal on a full cancel before pickup, tier/deal budget reopen (`packages/payments/src/operations/coupon-reversal.ts`) and every cancel path that calls it (`sub-order-change.ts`, `order-deadline-sweeper.ts`) | checked, clean |
| Coupon admin/seller CRUD, pause/resume, co-funded accept/stop | checked, findings: PRM-01, PRM-03, PRM-04, PRM-12 |
| Spend tiers / BOGO / volume prices: placement, budget end, pause guards (`spend-tier.service.ts`, `bogo-deal.service.ts`, `volume-price.service.ts`) | checked, findings: PRM-02, PRM-04 (the pause/resume flows themselves are clean: conditional `updateMany`) |
| Points earn / spend / return / adjust / expiry / check-in (`packages/payments/src/points/*`, `apps/api/src/coupons/points.service.ts`, `apps/workers/src/promotions/points-expiry-sweeper.ts`) | checked, findings: PRM-11, PRM-12. Ledger lines for points are in the sale, refund and cancel journals (`journals.ts:125-138, 247-287, 388-403`): clean |
| Points storefront page + admin buyer points | checked, findings: F-010 item 9 confirmed, PRM-09 |
| Campaign pricing at placement (entry lock, re-price under lock, `campaign_use`, `sold_qty`, `spent_minor`, budget recompute) in `checkout.service.ts:2874-3160` | checked, clean |
| Campaign reversal per parcel (`campaign-reversal.ts`) | checked, clean |
| Campaign seller apply/withdraw/accept, admin invite/decide (`campaign-entries.service.ts`) | checked, clean (404 for another shop's entry, version guard, audit in tx) |
| Campaign sweeper, reminders (SKIP LOCKED), dispatch (`apps/workers/src/promotions/campaign-*.ts`) | checked, clean (English-only reminder text and `/en/` URL: multi-locale is Phase 3/4, not flagged) |
| Slots service (advisory lock per slot, `updated_at` guard, audit in tx) + admin slots view | checked, findings: F-010 item 5 confirmed, PRM-08 (audit display) |
| Reports: rollup worker, ledger check, finance gating, CSV escaping, seller scoping (`apps/workers/src/reports/report-rollup.ts`, `packages/payments/src/reports/*`, `apps/api/src/reports/*`) | checked, findings: PRM-05, PRM-06, PRM-11 |
| Other worker sweepers: checkout-hold (claim release), sale-window, cart-purge, outbox relay schema list | checked, findings: PRM-11; F-024 confirmed |
| Migrations folder (127 dirs, 126 `migration.sql`): scanned for DROP / RENAME / ALTER TYPE / SET NOT NULL / DELETE / NOT NULL added without a default | checked, findings: PRM-07, PRM-10. Loosening-only drops (`rt4_wallet_capture`, `dg2_part_key`, `dg4_refunded_key`, the idempotent re-adds in `tax_tx1`, FK swaps to RESTRICT) are fine. No `ADD COLUMN ... NOT NULL` without a default. |
| schema.prisma vs migrations (index names) | checked, clean by name: every `map:` name in the schema exists in the migrations (7 of them as inline `CONSTRAINT ... UNIQUE`). Partial indexes made by hand (`points_entry_open_batch_idx`, `points_entry_due_batch_idx`, `volume_price_seller_product_live_key`) are not in the schema, so a future `prisma migrate dev` would try to drop them. This is by design here, but worth knowing. |
| FK and sort-column indexes, promotion schema | checked, findings: PRM-11. Missing FK indexes that are only checked on a rare parent delete (`slot_item.target_campaign_id`, `target_category_id`, `created_by`; `campaign_entry.decided_by`; `platform_campaign.created_by`) are small tables: noted, not flagged. |

**Not covered:**
- The detailed discount math in `coupon-eval.ts`, `bogo-eval.ts` and `volume-eval.ts` (they have unit tests).
- The campaign results CSV queries, the storefront campaign landing page, and the admin campaign editor UI.
- The 69 unnamed `@@index`/`@@unique` entries: I did not compare their Prisma default names against the migrations.
- An FK-index audit of schemas outside `promotion` and `report`.

## Gemini findings

- **F-010 item 5 (slots): CONFIRMED.** `apps/admin/src/features/slots/slots-view.tsx:305`: `onSaved` calls `list.refresh()` when the saved item is on the open tab, which reloads the whole list instead of patching or inserting `saved`. Two related spots also refetch everything: `move()` at :121-124 (`listAllSlots` for active and scheduled on every reorder) and the failure paths at :136 and :150.
- **F-010 item 9 (points): CONFIRMED.** `apps/storefront/src/features/points/points-view.tsx:172` calls `onCheckedIn={() => void load()}`. `load()` (:43-74) sets `loading=true`, so the page goes back to the skeletons at :116-121 and refetches the summary and entries. The check-in response already carries `points`, `streakDay` and `balance` (`apps/api/src/coupons/points.service.ts:81`), so the page could patch itself from it.
- **F-024: CONFIRMED (doc lag only).** `apps/workers/src/outbox/outbox-relay.ts:13-21` polls 7 schemas. The migrations create exactly 7 `outbox` tables (catalog, seller, cart, inventory, review, identity, orders). `plan/FEATURE-INDEX.md:300` still says "now 6 (`cart`, `orders` added)" and leaves out `review`. The code is correct.
- **Gemini's static-check note on `20261226100300_reports_rp1_recon_our_ref_varchar`: PARTLY.** It calls this a widening. It does widen the values, but it is not backward compatible; see PRM-07.

## Findings

### PRM-01: The seller accepts a co-funded coupon without a version check, so they can accept terms they never saw (MED)
- **Where:** `apps/api/src/coupons/coupon.service.ts:1027-1044` (`acceptCoFundedCoupon`: unconditional `coupon.update`, no `expectedUpdatedAt`) and `apps/api/src/coupons/coupon.controller.ts:160-168` (no body).
- **What is wrong:** Until the seller accepts, admin may still change `percentBps`, `amountMinor`, `maxDiscountMinor`, `minSpendMinor`, `appliesToSaleItems` and `platformSharePct` (lock list at :1282-1300, which only applies once `isAcceptedCoFunded`). Accept checks neither the version nor the terms.
- **Failure scenario:**
  1. The seller opens the co-funded offer: 20 % off, platform pays 50 %.
  2. Admin edits it to 40 % off, platform pays 10 %.
  3. The seller clicks Accept on the stale card. The coupon goes live, and the seller now pays 90 % of a 40 % discount. CP-D3 says the coupon works only after the seller agrees.
- **Fix:**
  - Require `expectedUpdatedAt` in the accept body, and update with `updateMany({ where: { id, updatedAt, sellerAcceptedAt: null } })`, answering 409 with the fresh view when it matches no row.
  - Optionally store the accepted terms in the audit `after`.
- **Confidence:** sure.
- **Live check:**
  1. Open the seller Coupons page with a pending co-funded offer.
  2. As admin, `PUT` the coupon and change `platformSharePct`.
  3. Click Accept in the seller tab. It succeeds (200) with the new split. Confirm with `SELECT platform_share_pct, seller_accepted_at FROM promotion.coupon WHERE id=…`.

### PRM-02: Every order bumps `updated_at` on coupons, spend tiers and deals, so a busy promotion's edit form keeps going stale (MED)
- **Where:**
  - Placement: `apps/api/src/coupons/coupon.service.ts:739-745`, `spend-tier.service.ts:147-153`, `bogo-deal.service.ts:~200-208`.
  - Reversal: `packages/payments/src/operations/coupon-reversal.ts:39-44, 65-81, 106-120`.
  - The edit guards that then fail: `coupon.service.ts:1273` and `:1451-1452` (`updatedAt` match), `spend-tier.service.ts:~517` and `:573-574`, and the BOGO update.
- **What is wrong:** The usage counters (`redemption_count` and `spent_minor`, plus `status` on tiers and deals) are written together with `updated_at = now`. That `updated_at` is the optimistic edit token (H7). Campaigns hit the same bug and fixed it on review ("Orders and bells no longer move the campaign's updated_at", plan/49 CM2b; raw SQL at `checkout.service.ts:3117`). Promotions were not fixed.
- **Failure scenario:** On a coupon that gets an order every few seconds, an admin who opens Edit to raise the budget or extend `endsAt` gets 409 CONFLICT on save. Retrying fails again whenever another order lands between load and save. Sellers have the same problem with their own busy codes and tiers.
- **Fix:**
  - Leave `updated_at` alone in placement and reversal SQL, as campaigns do.
  - Where the edit must react to usage (fields locked after the first use, the budget-below-spent check), re-check inside the edit transaction under `FOR UPDATE` instead of relying on the version.
- **Confidence:** sure (the code path is clear); the size of the impact needs a live check.
- **Live check:**
  1. Open the admin coupon edit modal.
  2. Place one order with that code.
  3. Save the modal. Expect 409. `updated_at` on `promotion.coupon` moves with each order.

### PRM-03: Coupon pause/resume writes without checking the status it read, so a seller can end up holding an admin's pause (LOW)
- **Where:** `apps/api/src/coupons/coupon.service.ts:1119-1150` (`findUnique`, then checks, then an unconditional `coupon.update`).
- **What is wrong:** Spend tiers (`spend-tier.service.ts:668-676`), deals (`bogo-deal.service.ts:782-794`) and volume prices (`volume-price.service.ts:455-468`) all use `updateMany({ where: { id, status: expectedFrom } })` and answer 409 on a lost race. Coupons do not.
- **Failure scenario:** Admin and seller both pause an active coupon at the same moment. Both read `active` and both write; the last one wins. If the seller's write lands last, `paused_by = 'seller'`, and the seller can resume a coupon admin meant to stop (CP-D5).
- **Fix:** Use the same conditional `updateMany` on `status: expectedFrom` with a 409, as the sibling services do. Optionally record the audit row in the same transaction.
- **Confidence:** sure about the code; the race window is small.
- **Live check:** Fire two concurrent `POST .../pause` calls (admin and seller) at one coupon with curl `&`, then read `paused_by`.

### PRM-04: Another shop's coupon, tier or deal answers 403 instead of 404 (LOW)
- **Where:**
  - `apps/api/src/coupons/coupon.service.ts:1121-1126`, `:1265-1270`, `:1035-1036`, `:1076-1077`
  - `spend-tier.service.ts:509-513`, `:641-646`
  - `bogo-deal.service.ts:589`, `:762-764`
- **What is wrong:** A seller who calls with another shop's id gets `FORBIDDEN` 403 ("You can only manage your own…"). That confirms the id exists, against the 404-not-403 rule. Volume prices (`ownRowOrThrow`) and campaign entries (`campaign-entries.service.ts:463-466`) already answer 404.
- **Failure scenario:** With a guessed or leaked id, a seller learns that a competitor's coupon or tier exists. The impact is small because ids are UUIDv7.
- **Fix:** Answer the same `*_NOT_FOUND` 404 as for a missing row.
- **Confidence:** sure.
- **Live check:** As seller A, `POST /seller/v1/coupons/<seller B coupon id>/pause` returns 403. Expected: 404.

### PRM-05: Seller report endpoints check no permission (LOW)
- **Where:** `apps/api/src/reports/seller-reports.controller.ts:26-110` (only `AuthGuard`) and `seller-reports.service.ts:195-206` (`approvedSellerIdOf` checks only that the seller row is approved).
- **What is wrong:** Every other seller module checks a shop-scoped permission: `assertCan(actor, Permission.COUPON_SELLER_MANAGE, { sellerId })` at `coupon.service.ts:239`, `SELLER_CAMPAIGNS_JOIN` at `campaign-entries.service.ts:510`, and the plan/49 section 9 fix. Reports test no permission at all. This breaks the "permissions, never roles" rule. It will also leak once seller sub-accounts arrive, which is the next phase (seller depth).
- **Failure scenario:**
  - A seller account whose grant was revoked, but whose seller row is still `approved`, can still read sales and money reports and export the CSVs.
  - A future sub-account with no "reports" right also sees the money pages.
- **Fix:** Add a seller report permission, or reuse an existing seller analytics one. Check it with `assertCan(actor, perm, { sellerId })` inside `approvedSellerIdOf`. Add the shop-scoped grant HTTP test that the section 9 fix uses.
- **Confidence:** sure.
- **Live check:** Remove the seller grant row for a test seller (scratch DB), keeping `seller.status='approved'`. `GET /seller/v1/reports/money` still returns 200.

### PRM-06: A report day can stay unfinished for ever, because the rollup and the ledger stamp the same payment with different clocks (LOW)
- **Where:**
  - `packages/payments/src/reports/rollup.ts:274` and `:332`: the rollup dates sales and refunds by `succeededAt`.
  - `packages/payments/src/reports/ledger-check.ts:49-51`: the check dates them by `journal.createdAt`.
  - `packages/payments/src/operations/capture.ts:175-190` and `refund.ts:285-303`: `succeededAt: new Date()` comes from the app clock; the journal's `created_at` is `@default(now())`.
- **What is wrong:** The two timestamps come from different clocks: JS time versus the DB default, which is the transaction start time. They can fall on different UTC days for a capture or refund within milliseconds of midnight, or further apart if the app and DB clocks drift. `checkAndFinalizeDay` then finds a sales/refund mismatch on both days. A day that already has a rollup row is never recomputed (`report-rollup.ts:44-77` only backfills missing days). So both days stay `final=false`, the "Provisional" badge stays on, and two `report_ledger_mismatch` issues stay open with no real money error behind them.
- **Fix:** Pick one of:
  - Pass `createdAt: succeededAt` into the sale and refund journals.
  - In the check, compare journals by the paid moment of the row they refer to.
  - Compute `succeededAt` in SQL (`now()`) in the same transaction.
- **Confidence:** likely; needs a live check (Prisma may fill `now()` itself, but either way it is not the same value as the JS `new Date()`).
- **Live check:** On a scratch DB, run `SELECT c.succeeded_at, j.created_at FROM payment.capture c JOIN ledger.journal j ON j.ref_id=c.sub_order_id AND j.type='sale' ORDER BY abs(extract(epoch from c.succeeded_at-j.created_at)) DESC LIMIT 5;` to see the gap. A capture at about 23:59:59.995 UTC reproduces the split.

### PRM-07: The `our_ref` UUID-to-VARCHAR change breaks old code during a rolling deploy (LOW)
- **Where:**
  - `packages/db/prisma/migrations/20261226100300_reports_rp1_recon_our_ref_varchar/migration.sql:2-3`
  - The SQL change shipped in the same commit `fe8a085e`: `packages/payments/src/tax/tax-record.ts:350`, `WHERE i."our_ref" = so."id"` became `= so."id"::text`.
- **What is wrong:** The column type change rewrites the table, and old code that compares `our_ref` with a uuid fails with `operator does not exist: character varying = uuid`. That is a contract step, not expand-only. Gemini's static note calls it a "widening".
- **Failure scenario:** During a rolling deploy, old worker pods running the tax-record sweep error on every run until they are replaced. Before launch the impact is close to nothing; the pattern is what counts.
- **Fix:** For later changes like this, expand and contract:
  1. Add `our_ref_text`.
  2. Dual-write.
  3. Switch the readers over.
  4. Drop the old column in a later release.

  Alternatively, keep the uuid and put non-uuid refs in a new nullable column.
- **Confidence:** sure.
- **Live check:** None needed: `git show fe8a085e -- packages/payments/src/tax/tax-record.ts` shows the cast added together with the migration.

### PRM-08: Promotion audit rows show raw UUIDs, and the slot reorder row stores a slot name as its target id (LOW)
- **Where:**
  - `apps/api/src/identity/audit.controller.ts:48-67`: `RESOLVED_AUDIT_TARGET_HANDLERS` has no `coupon`, `spend_tier`, `bogo_deal`, `volume_price`, `slot_item` or `platform_campaign` entry.
  - `apps/admin/src/features/audit-log/components/audit-log.tsx:181-182`: renders `${targetType}: ${targetId}`.
  - `apps/api/src/campaigns/slots.service.ts:534-541`: `slot_item.reordered` with `targetId: body.slot`, for example `home_hero`.
- **What is wrong:** VERIFY_RULES section 4 says ids must be shown by name. The coupon and tier audit rows carry name and code in `before/after`, but the target column and the target filter show the bare id. The reorder row's target id is not an id at all, so a `targetId` filter or deep-link built from it lands nowhere. This overlaps Gemini F-013, which covers other target types.
- **Fix:**
  - Add name resolvers for these target types: coupon code/name, tier name, deal name, slot title, campaign name.
  - Write the reorder row with `targetType: 'slot'`.
- **Confidence:** sure.
- **Live check:** Pause a coupon as admin, then open the Audit Log. The target shows `coupon: 0193…`.

### PRM-09: Two more full reloads after a mutation, not in Gemini's F-010 list (LOW)
- **Where:**
  - `apps/seller/src/features/campaigns/seller-campaign-detail.tsx:107-111`: `done()` calls `load(true)`, which refetches the campaign and page 1 of the entries and replaces `entries`. Pages loaded with "load more" are lost.
  - `apps/admin/src/features/points/buyer-points-view.tsx:117-121`: after an adjust, `loadEntries(accountId)` refetches the whole entries list.
- **What is wrong:** These break the "No Full-List Reloads on Mutation" rule.
- **Failure scenario:** A seller with 60 entries loaded scrolls down, withdraws one at the bottom, and the list jumps back to the first 20.
- **Fix:**
  - Seller campaign detail: patch the changed entry from the response. The apply/withdraw/accept APIs return `{count}` or nothing today, so return the entry view.
  - Admin points: prepend the new entry; `adjust` already returns `entryId`, so return the entry view as well.
- **Confidence:** sure.
- **Live check:** In the seller app, load more than one page of campaign entries, withdraw one, and watch the network panel and scroll position.

### PRM-10: `parcel.status` set NOT NULL in the same release as its backfill (LOW)
- **Where:** `packages/db/prisma/migrations/20270114100100_shipping_sh0_boxes/migration.sql:13` added the column nullable with no default. `20270116100000_shipping_sh2_waiting_boxes` backfills it, and `20270116100100_shipping_sh2_box_status/migration.sql:2` runs `SET NOT NULL` with no default, in the same release.
- **What is wrong:** This is the contract step of expand/contract (M1/M2), and it is not separated from the code that starts writing the column. Any running pod from before SH2 that inserts a `parcel` row without `status` fails with a NOT NULL violation during the rollout.
- **Fix:** Add `DEFAULT 'waiting'` before `SET NOT NULL`, or move the `SET NOT NULL` to the release after every writer sets the column.
- **Confidence:** likely (I did not check whether SH0/SH1 code always set `status` on insert).
- **Live check:** `git show <SH1 commit>:packages/payments/src/...ensureBoxes`, or grep `parcel.create` at the SH1 commit for a missing `status`.

### PRM-11: Missing indexes and whole-day in-memory scans in scheduled jobs (LOW, performance at scale)
- **Where:**
  - `apps/workers/src/catalog/sale-window-sweeper.ts:75-80`: `inventory.offer WHERE sale_starts_at … OR sale_ends_at …` runs every 5 minutes (`apps/workers/src/config/env.ts:76`). No migration indexes `sale_starts_at` or `sale_ends_at`, so every run scans the whole offer table.
  - `packages/payments/src/reports/ledger-check.ts:49-57`: loads every ledger entry of a day (with account and journal) into memory and sums them in JS. The rollup also loads every paid parcel with its lines (`rollup.ts:270-330`) every 15 minutes, for today and yesterday.
  - `apps/api/src/coupons/coupon.service.ts:1235-1237`: the coupon list sorts by `(created_at desc, id desc)`, and no index has `created_at`. The same holds for tiers and deals; their indexes are `(seller_id,status)` and `(status,ends_at)`.
- **Failure scenario:** With about 1M offers, each sale-window run is a full scan. With about 100k ledger entries a day, the check holds them all in worker memory every 15 minutes for every open day.
- **Fix:**
  - Partial indexes on `offer(sale_starts_at)` and `offer(sale_ends_at)` `WHERE … IS NOT NULL`.
  - Do the ledger check as one `GROUP BY journal.type, account.code` SQL query.
  - Add `(seller_id, created_at desc, id desc)` and `(created_at desc, id desc)` on `coupon`.
- **Confidence:** sure about the missing indexes; the impact grows with data.
- **Live check:** `EXPLAIN` the sale-window query on the review DB and look for `Seq Scan on offer`.

### PRM-12: Points given back to an expired batch inflate the balance until the nightly sweep (LOW)
- **Where:**
  - `packages/payments/src/points/points.ts:335-367` (`returnSpentPoints`) and `:395-460` (`returnSpentPointsForRefund`): they increment `remaining` on the original batches and raise `points_account.balance`, whatever each batch's `expiresAt`.
  - `apps/api/src/coupons/points.service.ts:57-73`: the summary shows `points_account.balance`.
  - `points-expiry-sweeper.ts:42-60`: the nightly sweep expires them.
- **What is wrong:** When a parcel paid partly with points from a batch that has since expired is cancelled or refunded, the points come back to the expired batch.
- **Failure scenario:**
  1. The buyer sees their balance jump by, say, 800 points.
  2. Checkout will not let them use those points, because `usablePoints` filters `expires_at > now` (`coupon.service.ts:312-315`), so the points page and checkout disagree.
  3. The next night an `expire` entry takes the points away, with no notice beforehand.

  The ledger stays correct.
- **Fix:** Give back to a batch that has expired:
  - by expiring its share in the same transaction (a `writeExpiry` for the returned part), or
  - per CP-D49, by giving those points back as a new batch with a short grace expiry and saying so in the UI.
- **Confidence:** sure about the code; this is a product decision (CP-D49 says "with their dates").
- **Live check:** On a scratch DB:
  1. Set the spent batch's `expires_at` to the past.
  2. Cancel the parcel.
  3. Compare `GET /api/points` balance against the checkout `points.maxUsable` / `balance`.

### PRM-13: Coupon, tier, deal, volume-price and points audit rows are written after their change commits (LOW)
- **Where:**
  - `apps/api/src/coupons/coupon.service.ts:837`, `978`, `1045`, `1086`, `1152`, `1489`
  - `spend-tier.service.ts:264`, `342`, `613`, `682`
  - `bogo-deal.service.ts:561`, `716`, `798`
  - `volume-price.service.ts:178`, `239`, `287`, `317`, `477`
  - `points.service.ts:146-170` (adjust commits in `$transaction`, then `audit.record` runs without `tx`)
- **What is wrong:** If the audit insert fails, or the process dies between the two writes, a staff pause or a manual points adjustment is applied with no audit row. VERIFY_RULES section 3 asks for an audit row for every staff write. Campaigns and slots pass `tx` (`campaign-entries.service.ts:723-743`, `slots.service.ts:415`, `534`, `572`, `605`).
- **Fix:** Run each write and its `audit.record(…, tx)` in one transaction.
- **Confidence:** sure about the code; a failure needs a DB error at the wrong moment.
- **Live check:** Code reading only, or inject a failure in `AuditService` in a unit test.

## Deferred, not flagged

- Quiz and spin-the-wheel (CP-D1, plan/49 section 8).
- Paid placements, per-campaign commission, A/B banners, per-region campaigns (plan/49 section 8).
- Multi-locale emails and URLs in campaign reminders and the points expiry mail (hard-coded `en`): multi-locale is Phase 3/4.
- plan/34 section 2 "floor price" and section 6 "Future Commerce Differentiators": superseded by CP-D9, or flagged/planned in the plan.
