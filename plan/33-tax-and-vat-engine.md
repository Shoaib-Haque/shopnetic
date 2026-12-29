# 33 — Tax: US sales tax with Stripe Tax (test mode first)

Status: SHIPPED — owner decisions taken 2026-12-08; TX0 built and run on review 2026-12-08 (probe passed); TX1 built and passed on review 2026-12-08; TX2 built and passed on review 2026-12-08; TX3 built and passed on review 2026-12-08. Stripe Tax phase (TX0–TX3) SHIPPED 2026-12-08 (test mode; live mode not switched on).
Related: `22` Q1 (USA, USD) and Q11 (Stripe Tax, platform is marketplace facilitator), `12-cart-checkout-orders.md` (checkout), `34` section 7 T8 (tax on discounted amounts), `42-order-lifecycle.md` (ledger, capture, refunds), `44-stripe-payments.md` (Stripe, reconciliation), `43-buyer-and-seller-management.md` (admin buyer page), `45-payouts.md`.

Shorthand in this file: **TX-D** = owner decision, **TX-T** = technical decision taken by Claude, **TX0…TX3** = build batches, "parcel" = a sub-order, "calculation" = a Stripe Tax calculation (a quote, keeps 90 days), "tax transaction" = a calculation recorded in Stripe as collected, "reversal" = a tax transaction that gives tax back (refund).

The earlier worldwide draft (VAT, inclusive prices, Avalara/TaxJar, own rate tables) is kept in section 8 for later phases.

## 0. Owner decisions (2026-12-08)

| # | Decision |
| --- | --- |
| TX-D1 | **Stripe Tax, platform is marketplace facilitator** (from `22` Q11, 2026-11-18): the platform calculates, collects and owes the tax for every seller; tax is based on the shipping address; US only, USD (`22` Q1). Tax is added on top of prices (US style). |
| TX-D2 | **Charge tax in every US state that has sales tax, plus DC.** In test mode the platform registers all of them in Stripe (free). Buyers in states without sales tax (AK, DE, MT, NH, OR) pay $0. Real registrations for live mode are launch work. |
| TX-D3 | **Stripe Tax down → block and retry.** Checkout shows "We could not calculate tax. Try again." and places no order. Never a guessed amount. |
| TX-D4 | **Tax codes per category, with a product override.** Admin sets a Stripe tax code on a category (children inherit); admin may override it on one product; nothing set = general goods. Sellers see the code, cannot change it. |
| TX-D5 | **Reports stay in Stripe.** Shopnetic shows tax per parcel on order pages and the Stripe tax transaction id with a link; reports by state and filing use Stripe's dashboard. |
| TX-D6 | **Tax-exempt buyers, admin-marked.** Admin marks a buyer exempt after checking a certificate outside Shopnetic (reason, optional end date); Stripe Tax returns $0 for that buyer while it is on. Audited. |
| TX-D7 | **Cart shows "Tax: calculated at checkout"**, no number; checkout shows the exact tax once the address is chosen. |
| TX-D8 | **Platform pays the Stripe Tax fee** (Stripe bills it monthly); sellers are not charged; not posted per order in the ledger. |

## 1. What exists (do not rebuild)

- `apps/api/src/tax/tax.service.ts`: `TaxService.quote({ address, subOrders })` returns one tax amount per parcel; fake fixed rate (`TAX_FAKE_RATE_BPS`, default 825) on items + shipping, half-up. `TAX_PROVIDER` env is `fake | stripe_tax` (only `fake` built).
- Checkout calls `quote` in three places (`checkout.service.ts`: session summary, address/delivery step, placement). Tax is quoted on discounted amounts (`34` T8), per parcel, and stored: `checkout_session.tax_total_minor`, `sub_order.tax_total_minor`, `order_line.tax_minor` (line share incl. its part of shipping tax).
- Ledger (`packages/payments`): the sale journal credits `tax_payable` with the parcel's tax; `splitTax` splits a parcel's tax into items and shipping; refunds give tax back (refused at the door: the platform keeps shipping and its tax). Payment holds already include tax.
- Stripe (`44`): one hold per parcel, capture at pickup, refunds, chargebacks, nightly reconciliation job with an admin issue list; cash on delivery with hand-in (`42`).
- Storefront labels say "Estimated tax" (cart, checkout, order pages).
- Warehouses have a US address (state, postal code) in `warehouse.address`.

## 2. Worked example

Buyer in Austin, TX buys a $40.00 shirt (category Clothing, tax code clothing) from seller A shipping from Dallas, and a $20.00 lamp (no code set = general goods) from seller B shipping from Portland, OR; a 10 % platform coupon; shipping $5.99 per parcel.

- Checkout, address chosen: two calculations, one per parcel (each with its own ship-from). Parcel A: lines $36.00 (after coupon) + shipping $5.99 → Texas rate on both, e.g. $3.46. Parcel B: $18.00 + $5.99 → $1.98. Checkout shows "Tax $5.44".
- Placement: same inputs → the stored calculations are used (no new call). Holds are $45.45 and $25.97.
- Pickup of parcel A: capture, then a tax transaction from A's calculation (reference = parcel id). Ledger as today (`tax_payable` credited $3.46).
- Parcel B cancelled before pickup: hold released, no tax transaction (nothing was collected).
- Parcel A refused at the door: refund of items + item tax; a partial reversal for the item line only (shipping and its tax are kept, as `42` says).

## 3. Technical design (TX-T, taken by Claude)

### 3.1 Probe and setup (TX-T1 – TX-T2, batch TX0)

- TX-T1 Opt-in script `pnpm --filter @shopnetic/payments stripe:tax-probe` (refuses without `sk_test_`/`rk_test_`, never prints keys, like `44` SP-T35). It reads tax settings, makes one calculation for a TX address with a general goods line + shipping + `ship_from_details`, one for OR (expect $0), one with `taxability_override: customer_exempt` (expect $0), one with the clothing code for NY and PA (check the code is used); records one as a tax transaction (`create_from_calculation`), makes a partial and a full reversal, reads them back. Writes results into section 3.1.1 "Probe results". If calculations need something we cannot give (e.g. full street for ZIP+4), STOP and ask.
- TX-T2 Script `stripe:tax-setup` (test mode only): sets the head office address in Stripe Tax settings (from env, a test address) and adds `state_sales_tax` registrations for every state with sales tax plus DC (TX-D2); safe to run again (skips existing). List of states kept in code with a test.

#### 3.1.1 Probe results

Run on review's Stripe sandbox 2026-12-08 (output `tmp/tax/tx0/setup-run.txt`, `tmp/tax/tx0/probe-run.txt`). Head office set to a test address in Austin, TX; Stripe Tax status `active`; 46 registrations (`state_sales_tax`, active now). Setup run again: 46 existing, 0 added.

| # | Check | Result |
| --- | --- | --- |
| 1 | Tax codes | `txcd_99999999` General - Tangible Goods, `txcd_30011000` Clothing & Footwear, `txcd_92010001` Shipping |
| 2 | TX, $40 + $40 (2 units) + $5.99 shipping | $7.09 tax at 8.25 %: lines $3.29 + $3.30, shipping $0.50. Stripe rounds per line so the lines add up to the total. Calculation keeps 90 days. |
| 3 | TX with ZIP only (no street) | Same $7.09. We still send the full address. |
| 4 | OR | $0, reason `not_subject_to_tax` |
| 5 | Exempt buyer (`customer_exempt`) in TX | $0, reason `customer_exempt` |
| 6 | NY clothing $50 + general $50 | clothing $0 (`product_exempt`), general $4.44 (8.875 %), shipping $0.53 |
| 7 | PA (Philadelphia) same lines | clothing $0, general $4.00 (8 %), shipping $0.24: shipping is taxed only in the share of taxable items. So shipping must stay in the same calculation as its parcel's lines (TX-T7 holds). |
| 8 | TX buyer, ship-from OR instead of TX | Same tax. Not conclusive for origin rules (Dallas and Austin share 8.25 %); we keep sending ship-from. |
| 9 | Record (`create_from_calculation`) | Transaction with one line item id per line and shipping tax. |
| 10 | Same calculation again with a new idempotency key | Refused: "You already created tax transaction tax_… from tax calculation taxcalc_…" (error code `none`). One calculation gives at most one transaction. |
| 11 | Partial reversal of one line (negative amounts) | ok, type `reversal`, linked to the original |
| 12 | Full reversal | ok |
| 13 | Speed | 8 calculations, median 393 ms, slowest 406 ms (from this PC) |

Outcome: TX-D1–TX-D8 hold; no STOP. Design notes taken from it: TX-T10 timeout 5 s is ample; TX-T15 updated (a repeat after the idempotency window is refused, see there).

### 3.2 Tax codes (TX-T3 – TX-T5)

- TX-T3 `catalog.category.tax_code` and `catalog.product.tax_code` (varchar 20, null, check `^txcd_[0-9]{8}$`). Effective code = product code, else the nearest category up the tree with a code, else `txcd_99999999` (general goods). Resolved at quote time; the code used is stored on `order_line.tax_code` (snapshot).
- TX-T4 Admin picks codes from Stripe's list (`GET /v1/tax_codes`), cached 24 h in Redis, searchable by name; only codes in that list are accepted. Category edit modal: "Tax code" with "Inherited from <parent>: <name>" when empty. Product edit: "Tax code (overrides category)". Permissions: existing `category:manage` and `product:manage`. Audit as part of the existing edit events.
- TX-T5 Seller product and offer views show the effective tax code name (read only). Shipping uses Stripe's shipping code.

### 3.3 Quote at checkout (TX-T6 – TX-T11)

- TX-T6 `TaxService.quote` becomes async and provider based: `FakeTaxProvider` (today's math, stays for dev and tests) and `StripeTaxProvider`. It is never called inside a database transaction (placement moves the call before its transaction, like the payment hold).
- TX-T7 One Stripe calculation per parcel: line items with the discounted amount (`34` T8), quantity, effective tax code, `tax_behavior: exclusive`, reference = cart line id; `shipping_cost` = discounted shipping; `customer_details.address` = shipping address with `address_source: shipping`; `ship_from_details` = the parcel's warehouse address; exempt buyer → `taxability_override: customer_exempt` (TX-D6). Parcels are quoted in parallel.
- TX-T8 Calculations are cached per parcel by a hash of all inputs (lines, amounts, codes, address, ship-from, exempt) in the checkout session (`checkout_session.tax_quote` JSON: hash, calculation id, expires at, per-line tax, shipping tax). Same hash → no new call. Placement re-quotes only if the hash changed or the calculation expires within 1 day.
- TX-T9 Stored per parcel at placement: `sub_order.tax_calculation_ref`; per line `order_line.tax_minor` (now Stripe's line tax plus its share of shipping tax, as today) and `order_line.tax_code`. Shipping tax kept on `sub_order.shipping_tax_minor` so `splitTax` uses real numbers instead of the pro-rata split for new orders (old orders keep the split).
- TX-T10 Errors: timeout 5 s, one retry on network error or 5xx, then 503 `TAX_UNAVAILABLE` → storefront "We could not calculate tax. Try again." with Try again (TX-D3). An address Stripe cannot place → 422 `TAX_ADDRESS_INVALID` → "Check the shipping address: we could not work out tax for it." No order, no hold.
- TX-T11 Storefront labels: cart "Tax: calculated at checkout" (TX-D7, no number, cart no longer quotes); checkout "Tax" (exact, no "Estimated" once an address is set); order pages "Tax". Existing orders keep their fake-rate tax.

### 3.4 Record and reverse (TX-T12 – TX-T16)

- TX-T12 New table `payment.tax_transaction`: id, sub_order_id, kind `sale | reversal`, stripe_ref (unique), reference (unique; parcel id for a sale, refund id / chargeback id for a reversal), amount_tax_minor, created_at. Append-only.
- TX-T13 Card parcel: after a successful capture, a tax transaction from the parcel's calculation (`create_from_calculation`, reference = parcel id, idempotent). COD parcel: at delivery when the cash is collected. Cancel before capture: nothing.
- TX-T14 Refund after capture (any reason) and lost chargeback: a reversal — full when the whole parcel goes back, partial per line (and shipping when shipping is refunded) otherwise; amounts from the same split the ledger uses. Reference = refund or chargeback id.
  - Since 2026-12-29 (RV-6): a refunded order line is matched to Stripe's line through its checkout line (the calculation runs before the order exists) and sent after discounts; an unknown line raises `tax_not_recorded`. The sale is also due for a COD parcel the wallet paid in full (RV-7).
- TX-T15 Recording runs outside the money transaction and is retried (BullMQ job `tax-record`, 5 tries, backoff) with a stable idempotency key per parcel (`tax-sale:<sub_order_id>`), so a retry within Stripe's 24 h idempotency window returns the same transaction. After that window Stripe refuses a second transaction from the same calculation (probe check 10); the job then marks the parcel for admin as a reconciliation issue instead of guessing. A parcel with tax > 0 and no tax transaction 1 h after capture/delivery shows as a reconciliation issue `tax_not_recorded` in the existing `44` reconciliation list; the nightly job retries it first. A calculation expired before recording (90 days, should not happen) → issue `tax_calculation_expired` for admin.
- TX-T16 Ledger unchanged: `tax_payable` is credited at sale and debited on refund as today. Remitting tax to states is outside Shopnetic (Stripe filing or an accountant).

### 3.5 Exempt buyers (TX-T17 – TX-T18)

- TX-T17 `identity.account` columns: `tax_exempt_reason` (varchar 200, null), `tax_exempt_until` (date, null), `tax_exempt_set_by`, `tax_exempt_set_at`. Exempt = reason set and (no end date or end date ≥ today, UTC).
- TX-T18 Admin buyer page (`43`): "Tax exempt" card with Mark exempt (reason 3–200 chars, optional end date) and Remove; new permission `buyer:tax` (Admin, Super Admin); audit `buyer.tax_exempt_set` / `buyer.tax_exempt_removed` with before and after; edit guard on `updated_at`. Buyer sees "Tax exempt until <date>" on the checkout tax line. A change after placement does not touch placed orders.

### 3.6 Admin views (TX-T19)

- TX-T19 Admin order page, per parcel: tax amount, items tax and shipping tax, tax codes per line, "Tax exempt" when used, the Stripe calculation id and tax transaction / reversal ids with copy and "Open in Stripe". No own tax report (TX-D5).

### 3.7 Testing rules (TX-T20 – TX-T21)

- TX-T20 Unit tests use `FakeTaxProvider` and a mocked Stripe client; integration tests on scratch DBs only; the probe and setup scripts are the only code that call Stripe in tests, opt-in.
- TX-T21 Every money test that already checks totals keeps passing with the fake provider (amounts identity in `ledger/amounts.ts` unchanged).

## 4. Batches

Each batch is built, stopped, committed by the owner, refreshed on review and verified by Claude before the next one.

| Batch | Contents | Needs |
| --- | --- | --- |
| TX0 | Probe + setup scripts (TX-T1, TX-T2); run on review's sandbox; probe results written. STOP if a calculation cannot be made from our data. | Stripe test keys on review |
| TX1 | Data and codes: migration (category/product `tax_code`, `order_line.tax_code`, `sub_order.tax_calculation_ref` + `shipping_tax_minor`, `checkout_session.tax_quote`, `payment.tax_transaction`, account exempt columns), `buyer:tax` permission, tax code picker in admin category and product edit, seller read-only view, admin exempt card on the buyer page. | TX0 |
| TX2 | Quote: async `TaxService` with providers, Stripe calculations per parcel with cache, placement re-quote rules, errors 503/422, storefront labels (cart / checkout / orders), `TAX_PROVIDER=stripe_tax` on review. | TX1 |
| TX3 | Record and reverse: `tax-record` job after capture and COD delivery, reversals on refund and lost chargeback, reconciliation issues, admin order page tax block with Stripe links. | TX2 |

Invoices (PDF per parcel) are a separate plan after TX3.

### TX0 as built (2026-12-08, built by Claude)

- `packages/payments`: `StripeClient.tax` (settings, registrations, calculations with line items, transactions with line items, reversals, tax codes); `src/tax/us-sales-tax-states.ts` (`US_SALES_TAX_STATES`: 45 states + DC; `US_NO_SALES_TAX_STATES`; `GENERAL_GOODS_TAX_CODE`), exported from the package.
- `stripe:tax-setup` (`src/scripts/tax-setup.ts`): head office from `--line1 --city --state --postal-code` (all or none; needed when none is set), then one `state_sales_tax` registration per missing state, `active_from: now`, idempotency key `tax-setup:reg:US:<state>:state_sales_tax`; `--dry-run`. Active and scheduled registrations count as present.
- `stripe:tax-probe` (`src/scripts/tax-probe.ts`): steps 1–14 as in TX-T1, with public test addresses (city halls), line amounts as line totals (Stripe takes the whole line amount), shipping with Stripe's shipping code `txcd_92010001`, reversal amounts negative (Stripe's rule). Stops with exit 2 when Stripe Tax is not active or has no registrations.
- Tests: `tax-setup.test.ts` (8), `tax-probe.test.ts` (4), `us-sales-tax-states.test.ts` (1); fake client, no network. Payments unit tests 162 / 162.

### TX1 as built (2026-12-08, built by Claude)

- Migration `20261222100000_tax_tx1` (expand only): `catalog.category.tax_code` and `catalog.product.tax_code` (check `^txcd_[0-9]{8}$`); `identity.account` exempt columns with a check that reason, set by and set at are all set or all null; `orders.order_line.tax_code`, `orders.sub_order.tax_calculation_ref` + `shipping_tax_minor` (default 0, ≥ 0), `orders.checkout_session.tax_quote` (jsonb); `payment.tax_transaction` (kind `sale | reversal`, sign check per kind, unique `stripe_ref` and `reference`, append-only and no-truncate triggers); permission `buyer:tax` for Admin and Super Admin. The order-side columns and the table stay empty until TX2 / TX3.
- `@shopnetic/contracts` `tax.ts`: `taxCodeSchema`, `GENERAL_GOODS_TAX_CODE`, `SHIPPING_TAX_CODE`, `resolveTaxCode` + `categoryChain` (TX-T3 rule, shared by API and admin), `effectiveTaxCodeSchema`, exempt input schemas and `isTaxExemptOn`. Category and product views carry `taxCode`; a single product read also carries `effectiveTaxCode` (code, source `product | category | default`, category id, Stripe's name). Error codes `TAX_CODE_UNKNOWN` (422), `TAX_CODES_UNAVAILABLE` (503), `TAX_EXEMPT_UNTIL_PAST` (422).
- API: `GET /admin/v1/tax-codes` (`product:manage`) — Stripe's list via `StripeClient.tax.codes.list`, cached 24 h in Redis (`tax:codes:v1`); without `STRIPE_SECRET_KEY` a two-code fallback list (general goods, clothing) is used. Category and product create/update check the code against the list; null clears it. A product's tax code change is saved at once even when other fields of a live product go to the review draft. `POST /admin/v1/buyers/:id/tax-exempt` and `/tax-exempt/remove` (`buyer:tax`, row lock, `expectedUpdatedAt` guard, end date not before today UTC, audit `buyer.tax_exempt_set` / `buyer.tax_exempt_removed`); the buyer detail carries `taxExempt` and `canManageTaxExempt`. Seller `GET /seller/v1/variants/:variantId/tax-code` (approved sellers, read only). GDPR anonymize (`43` BM3, also the self-serve sweeper) clears the exempt fields; audit rows stay.
- Admin: `TaxCodePicker` (search by name, code or description; first option shows what applies when empty: "Inherited from <category>: <name>" or "Default: <name>"; load error with Try again, distinct offline text) in the category modal and the product modal ("Tax code (overrides category)"). Buyer page "Sales tax" card: state (Tax exempt / Exemption ended), reason, end date, who and when; Mark / Edit dialog and Remove, only with `buyer:tax`.
- Seed (demo profile): the Fashion category has `txcd_30011000` (clothing and shoes inherit it), for the Group A / B tests.
- Seller: read-only "Sales tax category: <name> (set by Shopnetic)" line in the offer form (create and edit) and on proposal rows.
- Tests: contracts `tax.test.ts`; API `tax-codes.service.test.ts`, buyer HTTP test, integration tests (category/product codes and inheritance, exempt set/remove/audit/409/403, seller tax-code read) on a scratch DB; admin picker, category, product and buyer card tests; seller tax line and proposals tests.

### TX2 as built (2026-12-08, built by Claude)

- `TaxService.quote` is async with two providers (`apps/api/src/tax/tax-providers.ts`): `FakeTaxProvider` (the fixed rate as before; an exempt buyer pays 0) and `StripeTaxProvider`. `TAX_PROVIDER=stripe_tax` needs `STRIPE_SECRET_KEY` at boot, and `fake` is refused in production (`apps/api/src/config/env.ts`).
- One Stripe calculation per parcel, in parallel (TX-T7): lines at their amount after codes, deals, tiers and points, quantity, effective tax code, `tax_behavior: exclusive`, reference = checkout line id; shipping after shipping discounts with the shipping code; buyer address with `address_source: shipping`; `customer_exempt` for an exempt buyer. Ship-from = the seller's default live warehouse (else the oldest live one): the quote runs before stock is held, so the exact warehouse is not known yet. Tax codes per product come from one query (`TaxInputsService`, same rule as `resolveTaxCode`).
- Cache (TX-T8): `checkout_session.tax_quote` holds per parcel the input hash (provider, address, exemption, ship-from, shipping, lines), calculation id, expiry, tax, shipping tax and line tax. Same hash → no new call. Placement asks again only if the hash changed or the calculation ends within 1 day. Only Stripe results are cached.
- Errors (TX-T10): 5 s timeout, SDK retries off, one own retry on network / 5xx / rate limit with a new idempotency key (Stripe keeps a 5xx result for the old key); then 503 `TAX_UNAVAILABLE`. `customer_tax_location_invalid` → 422 `TAX_ADDRESS_INVALID`. Session views do not fail: they carry `taxStatus` (`no_address | ok | unavailable | address_invalid`) and keep the last stored totals while tax is unknown; placement throws (no order, no hold).
- Stored at placement (TX-T9): `sub_order.tax_calculation_ref`, `sub_order.shipping_tax_minor`, `order_line.tax_code`; `order_line.tax_minor` = Stripe's line tax + a share of shipping tax by gross line amount (last line takes the remainder); fake provider keeps the old split. `ParcelAmounts.shippingTaxMinor` is passed only when the parcel has a calculation id, so `splitTax` uses the real shipping tax for Stripe parcels and the pro-rata split for older ones (`providerShippingTax`).
- Storefront (TX-T11): cart "Tax: Calculated at checkout"; checkout "Tax:" with "Added after you choose an address", "We could not calculate tax." + Try again, the address message, and "Tax exempt (until <date>)"; Place order stays off unless `taxStatus` is `ok`; order pages "Tax".
- Tests: provider and cache unit tests, `parcelLineTaxes`, env rules, `splitTax` with a given shipping tax, Stripe error classes, storefront tax line states; integration `checkout-tax.integration.test.ts` (mocked Stripe client: params, cache reuse, placement storage, exempt, 503, 422). Full API integration suite (582) passes on a scratch DB with the fake provider.
- Not in TX2: the Stripe Tax fee, the admin order tax block and recording (TX3).

### TX3 as built (2026-12-08, built by Claude)

- Migration `20261223100000_tax_tx3` (expand only): `ReconciliationIssueKind` gets `tax_not_recorded` and `tax_calculation_expired`; `orders.sub_order.tax_exempt` (boolean, default false), set at placement when the buyer was exempt.
- Recorder `recordParcelTax` (`packages/payments/src/tax/tax-record.ts`), outside any money transaction (TX-T15). Due when the parcel has a calculation and the card was captured or the cash collected (TX-T13); a parcel cancelled before pickup never is. Sale: `create_from_calculation`, reference = parcel id, key `tax-sale:<parcel>`; the row stores Stripe's line tax + shipping tax. Reversals (TX-T14), reference = refund or chargeback id, key `tax-reversal:<id>`: full refund or lost chargeback → `mode: full`; refused at the door (`buyer_refused`) → partial with every line at its full amount and no shipping (the ledger keeps shipping tax the same way); a lost chargeback after that → partial with the shipping only. This phase has one refund per parcel, so no per-line partial refunds.
- Worker (`apps/workers/src/payments/tax-record-sweeper.ts`, only with `STRIPE_SECRET_KEY`): a sweep every minute lists parcels with a sale or reversal due and not in `payment.tax_transaction`, and queues one `tax-record` job per parcel (job id per parcel, 5 tries, backoff from 30 s; a failed job keeps its id; after 1 h the sweep removes it and queues the parcel fresh, so a broken parcel is tried again hourly — BullMQ's own age clean-up runs only when another job finishes, so it can't be relied on). Chosen over hooking the outbox events because a lost chargeback has no outbox event and a sweep also catches anything missed.
- Issues (TX-T15): due longer than 1 h → `tax_not_recorded` (no provider ref; retries go on). Stripe refuses for good ("already created …" after the idempotency window) → `tax_not_recorded` with the calculation id as provider ref; an expired calculation → `tax_calculation_expired`; such parcels are not retried again (also after resolve; the marker is the provider ref, since resolving overwrites the note). Every other error (network, 5xx, a bad key) is retried. One row per (kind, provider ref, parcel); a resolved issue is not reopened. Admin reconciliation page: kind labels, a hint per tax kind, "Parcel id" and the order link.
- Admin order page (TX-T19): per parcel "Sales tax" block — total, items and shipping tax, tax code and tax per line, "Tax exempt buyer", the calculation id with Copy, each sale / reversal with Copy and Open in Stripe (`https://dashboard.stripe.com/test/tax/transactions/<id>`), or "Not recorded in Stripe yet" ("Nothing to record" when the parcel was cancelled, which is only possible before payment). Parcels taxed at the fake rate show no block.
- Tests: recorder integration (not due, sale once with its key, COD, full refund → full reversal then nothing left, refused at the door → lines then shipping, refusal and expiry issues, retry on 5xx and bad key), sweep integration (job options, 1 h issue once, also after resolve), admin order detail integration, reconciliation link, admin tax block component.

## 5. Open risks (for launch, not this phase)

- Live registrations per state, filing and remitting (Stripe Tax filing partner or an accountant); legal review of the marketplace facilitator setup (`22` Q24).
- Platform-funded coupons and points lower the taxed amount (`34` T8). Some states tax the price before a third-party-funded discount; check with the tax adviser before live mode.
- Stripe Tax pricing in live mode (per transaction) is a platform cost (TX-D8).

## 6. UI Tests Specification

Use review's Stripe sandbox (TX0 setup run) and test data only. Buyers: buyer@ with a TX address, one OR address, one NY address. A clothing category with the clothing code.

### Group A — Admin tax codes and exempt buyers (TX1)

- A1 Category edit: pick a tax code by name; a child category shows "Inherited from <parent>"; clearing it falls back to the parent or general goods. A code not in Stripe's list cannot be saved.
- A2 Product edit: override the code; remove the override → the category's code is shown again. Seller product view shows the effective code read only.
- A3 Buyer page: Mark exempt with a reason (and an end date) → card shows it, audit row; Remove → gone. Without `buyer:tax` the buttons are hidden and the API says 403. Stale edit in a second tab → 409 with the newest state.

### Group B — Checkout (TX2)

- B1 Cart shows "Tax: calculated at checkout". Checkout with a TX address shows the tax from Stripe; switching to the OR address shows $0.00; back to TX shows the first amount without a new Stripe calculation (cache).
- B2 Clothing in NY and PA vs a general goods item: tax differs as Stripe says (clothing code used).
- B3 Two sellers shipping from different states: one tax per parcel; totals and holds include it; order pages show "Tax".
- B4 Exempt buyer: $0.00 tax with "Tax exempt until <date>"; after Remove the next checkout is taxed.
- B5 Coupon and points: tax is on the discounted amounts.

### Group C — After the order (TX3)

- C1 Pickup → within about a minute a tax transaction in Stripe with the parcel's tax; admin order page "Sales tax" block shows items / shipping tax, the line codes, the calculation and transaction ids with Copy and Open in Stripe. Before that it says "Not recorded in Stripe yet".
- C2 Cancel before pickup → no tax transaction. COD parcel → tax transaction after delivery (cash collected).
- C3 Refund: full (failed delivery) → full reversal; refused at the door → reversal of the lines only, shipping tax kept. Lost chargeback → full reversal (only the shipping if the lines were reversed before).
- C4 Recording fails (Stripe down or a bad key at capture) → retried (5 tries, then hourly); still missing after 1 h → reconciliation issue "Tax not recorded" with a link to the order; when Stripe is back the next run records it and the issue can be resolved. Exempt buyer: the block says "Tax exempt buyer".

### Group D — Loading, Error & Network Resiliency

- D1 Slow tax call → checkout shows a spinner on the tax line and Place order stays off until tax is known; double click on Place order sends once.
- D2 Stripe Tax 500 / timeout → "We could not calculate tax. Try again." and no order, no hold; Try again works when Stripe is back.
- D3 Address Stripe cannot place → "Check the shipping address…"; offline → "You are offline. Reconnect and try again."
- D4 390 px: checkout tax line, exempt note and admin tax block fit with no sideways scroll.

## 7. Feature index rows

`FEATURE-INDEX` section 33: the old rows (nexus rules / fallback matrix, Avalara/TaxJar, inclusive display) are replaced by this phase's rows; the old ones move to Deferred with this file's section 8.

## 8. Earlier draft (kept for later phases, not this phase)

Written before Stripe Tax was chosen. Worldwide VAT/GST, tax-inclusive prices by market, own rate tables and fallback matrix, seller VAT checks and landed cost are **not** in this phase (TX-D1, TX-D3). Kept as written for a later cross-border phase.

### 8.1 Problem & Scope

Operating a global multi-vendor marketplace requires handling jurisdictional tax compliance across diverse legal frameworks:
1. **Value-Added Tax (VAT / GST)**: Predominant in Europe, UK, Australia, and many Asian countries. Requires VAT-inclusive pricing on consumer storefronts (`tax_inclusive = true`), seller VAT registration validation, reverse-charge mechanisms for cross-border B2B transactions, and marketplace facilitator liabilities (e.g. EU OSS / IOSS).
2. **US State & Local Sales Tax**: Destination-based economic nexus rules (Wayfair decision). Tax is calculated dynamically at checkout based on the buyer's exact 9-digit ZIP code shipping destination, product taxability category (e.g. digital goods vs. apparel vs. groceries), and seller/marketplace nexus presence (`tax_inclusive = false`).
3. **Marketplace Facilitator Laws**: In most major jurisdictions, the platform (Shopnetic) is legally classified as the marketplace facilitator, responsible for calculating, collecting, and remitting sales tax/VAT on behalf of third-party sellers.

This document defines the data model, integration architecture with third-party calculation engines (Avalara AvaTax / TaxJar), local fallback calculation engines, and checkout state transitions.

---

### 8.2 Core Architectural Invariants

1. **Marketplace Facilitator Remittance**:
   - Unless a third-party seller has verified enterprise tax autonomy (`seller.tax_remittance = 'seller'`), Shopnetic acts as the facilitator (`seller.tax_remittance = 'marketplace'`).
   - For facilitator orders, tax collected from the buyer is credited to the platform tax liability ledger (`tax.liability` — lives under this doc's own `tax` schema, not `identity`, since it's a financial ledger, not an accounts/RBAC concern), not disbursed in the seller's payout balance.
2. **Display Rule Determinism (Inclusive vs. Exclusive)**:
   - Determined by the active **storefront market / buyer shipping territory**, not the seller's origin:
     - EU / UK / AU / NZ: **Tax-Inclusive** display (`tax_inclusive: true`). Product listings, cart items, and catalog prices display gross prices including standard VAT. Invoices display net + VAT breakdown.
     - US / CA: **Tax-Exclusive** display (`tax_inclusive: false`). Product listings display net base price; estimated tax is calculated upon entry of shipping destination at checkout.
3. **Immutable Tax Line Snapshot**:
   - Every `order_line` captures: `tax_category_code`, `tax_rate`, `tax_amount_minor`, `tax_inclusive`, `jurisdiction_code`, and `engine_transaction_id` (Avalara/TaxJar doc code). Post-order tax rate changes never affect placed orders.
4. **Resilient Dual-Tier Calculation Architecture**:
   - Primary: Live SaaS API integration (Avalara AvaTax / Stripe Tax / TaxJar).
   - Fallback: Local database-backed statutory rate matrix (`tax.rate` + `tax.nexus_rule`) cached in Redis (`TTL: 24h`) if upstream tax API exceeds 1500ms timeout or returns 5xx.

---

### 8.3 Data Model (`tax` Schema)

```sql
CREATE SCHEMA IF NOT EXISTS tax;

-- Product taxability categories (e.g., standard, apparel, digital_goods, exempt)
CREATE TABLE tax.tax_category (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                VARCHAR(64) UNIQUE NOT NULL, -- e.g., 'PC040100' (Avalara apparel)
  name                VARCHAR(128) NOT NULL,
  description         TEXT,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Territorial nexus rules governing where the platform/seller collects tax
CREATE TABLE tax.nexus_rule (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code        VARCHAR(2) NOT NULL,        -- ISO 3166-1 alpha-2
  subdivision_code    VARCHAR(8),                 -- State/Province (e.g., 'CA', 'NY', 'ON')
  tax_inclusive       BOOLEAN NOT NULL DEFAULT false,
  is_facilitator      BOOLEAN NOT NULL DEFAULT true,
  threshold_amount    BIGINT,                     -- Economic nexus GMV threshold (minor units)
  threshold_orders    INTEGER,                    -- Economic nexus transaction count threshold
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tax_nexus UNIQUE (country_code, subdivision_code)
);

-- Statutory fallback tax rates (used when live tax SaaS is offline/timed out)
CREATE TABLE tax.statutory_rate (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code        VARCHAR(2) NOT NULL,
  subdivision_code    VARCHAR(8),
  postal_code_pattern VARCHAR(32),                -- Optional regex/prefix pattern
  tax_category_id     UUID REFERENCES tax.tax_category(id) ON DELETE RESTRICT,
  rate_percentage     NUMERIC(7, 4) NOT NULL,     -- e.g., 20.0000 for 20% VAT, 8.8750 for NY NYC
  tax_name            VARCHAR(64) NOT NULL,       -- 'VAT', 'GST', 'State Sales Tax'
  effective_from      TIMESTAMPTZ NOT NULL,
  effective_to        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seller tax profiles & exemptions
CREATE TABLE tax.seller_tax_profile (
  seller_id           UUID PRIMARY KEY,           -- References seller.seller(id)
  vat_number          VARCHAR(64),                -- Verified via VIES / HMRC API
  vat_verified_at     TIMESTAMPTZ,
  us_ein              VARCHAR(32),
  tax_remittance      VARCHAR(32) NOT NULL DEFAULT 'marketplace', -- 'marketplace' | 'seller'
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Platform facilitator tax liability ledger (collected-but-not-yet-remitted tax)
CREATE TABLE tax.liability (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id            UUID NOT NULL,
  jurisdiction_code    VARCHAR(16) NOT NULL,       -- e.g. 'US-CA', 'GB'
  tax_amount_minor    BIGINT NOT NULL,
  currency            VARCHAR(3) NOT NULL,
  remitted            BOOLEAN NOT NULL DEFAULT false,
  remitted_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

### 8.4 Tax Calculation Flow (Checkout Integration)

> **C1a note (2026-11-27):** Per `34` section 7 (T8), tax is quoted on `(items - platform_discount - seller_discount) + shipping` per parcel. When Stripe Tax is wired in later, it must receive the discounted line amounts.

```mermaid
sequenceDiagram
    autonumber
    actor Buyer
    participant Checkout as Storefront Checkout
    participant API as Order & Tax Service
    participant TaxSaaS as Avalara / TaxJar API
    participant Cache as Redis (Statutory Matrix)
    participant DB as Postgres (tax schema)

    Buyer->>Checkout: Enter Shipping Address (Street, City, State, ZIP, Country)
    Checkout->>API: POST /api/checkout/v1/sessions/:id/estimate-tax
    API->>API: Resolve Jurisdiction & Nexus Rules (tax.nexus_rule)
    alt Live Calculation Enabled
        API->>TaxSaaS: Request Exact Tax Quote (timeout: 1500ms)
        alt Success
            TaxSaaS-->>API: Detailed Jurisdiction Lines & Tax Rates
        else Timeout / 5xx Error
            API->>Cache: Fetch Cached Statutory Rates
            Cache-->>API: Local Rates
        end
    else Local Calculation Mode
        API->>Cache: Fetch Cached Statutory Rates
        Cache-->>API: Local Rates
    end
    API->>API: Calculate Item-wise Tax, Rounding & Inclusive/Exclusive Breakdown
    API-->>Checkout: Return Subtotal, Estimated Tax, Shipping Tax, Total
    Checkout-->>Buyer: Render Updated Cart/Order Review with Tax Breakdown
```

---

### 8.5 Earlier UI test ideas (Tax & VAT Configuration)

#### Comprehensive Tax & VAT Test Suite (Sorted & Grouped)

All Back Office Tax Management tests are organized into functional feature groups in logical administrative order.

```
Group 1: Tax Nexus & Jurisdiction Rules Management
Group 2: Product Tax Category Mapping
Group 3: Checkout Tax Calculation & Inclusive/Exclusive Display
Group 4: Fallback Engine & Resiliency Tests
```

##### Group 1: Tax Nexus & Jurisdiction Rules Management

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **1.1** | List Active Tax Nexus Rules | `TaxRulesTable` (`/settings/tax/nexus`) | Navigate to Tax Settings in Back Office. | Displays table of registered countries, states, economic nexus status, and inclusive/exclusive flags. | `tmp/tax/01-nexus-rules-table.png` |
| **1.2** | Add Economic Nexus Rule | `NexusRuleModal` | Click "+ Add Nexus Rule"; select Country "United States", State "California", threshold $500,000; save. | Validates state code uniqueness; persists rule; updates active nexus list. | `tmp/tax/02-nexus-rule-created.png` |
| **1.3** | Toggle Tax-Inclusive Market | `NexusRuleModal` | Edit United Kingdom nexus; set `tax_inclusive = true`. | Saves rule; subsequent UK storefront PDP requests render tax-inclusive retail pricing. | `tmp/tax/03-tax-inclusive-toggle.png` |

##### Group 2: Product Tax Category Mapping

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **2.1** | Assign Tax Category to Category Node | `CategoryTaxModal` | Open Category edit; assign Tax Category "Apparel (PC040100)". | Category inherits tax category; child products automatically default to this tax code during checkout tax computation. | `tmp/tax/04-category-tax-mapping.png` |
| **2.2** | Product-Level Tax Code Override | `ProductFormModal` | In Advanced Settings, override category default with "Digital Download (D0000000)". | Overrides tax code on checkout quote; Avalara/TaxJar quotes exempt from physical shipping sales tax. | `tmp/tax/05-product-tax-override.png` |

##### Group 3: Checkout Tax Calculation & Inclusive/Exclusive Display

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **3.1** | US Destination Checkout (Exclusive) | Storefront Checkout | Enter shipping address in Los Angeles, CA (90001). | Displays separate "Estimated Tax" line item calculated at California state + LA county composite rate; subtotal excludes tax. | `tmp/tax/06-checkout-exclusive-tax.png` |
| **3.2** | UK Destination Checkout (Inclusive) | Storefront Checkout | Enter shipping address in London, UK. | Cart displays 20% VAT included in prices; checkout breakdown renders: "Includes £X.XX (20%) VAT". | `tmp/tax/07-checkout-inclusive-vat.png` |

##### Group 4: Fallback Engine & Resiliency Tests

| # | Test Scenario | Target Feature / Modal | Steps & User Interactions | Expected & Verified Outcome | Verification Artifact |
|---|---|---|---|---|---|
| **4.1** | SaaS Timeout Fallback to Statutory Matrix | Tax Service | Inject 2000ms delay or 500 fault on Avalara API endpoint. | System cleanly catches timeout; falls back to cached `tax.statutory_rate` table; checkout completes without user error or transaction abort. | `tmp/tax/08-tax-fallback-resilience.png` |

---

### 8.6 Master Architectural Blueprint & Future Commerce Differentiators Gap Analysis & Flagged Implementations

The following specifications from `plan/gemini/GEMINI_FUTURE_COMMERCE_DIFFERENTIATORS_2026_10_28.md` and `plan/38-future-commerce-differentiators.md` represent gaps in the current implementation of the Tax and Cross-Border Customs Engine:

1. **[FLAGGED - Missing Implementation] DDP Landed Cost Calculator, Cross-Border Harmonized System (HS) Codes & Customs Insurance (Plan 38, Section 3.2)**:
   - *Current State*: Sales tax and VAT engine computes domestic and regional consumption taxes based on destination ZIP/country and tax categories.
   - *Specification*: Cross-border landed cost calculation computing international freight, customs tariffs via 6-to-10 digit HS codes, import VAT/GST, and clearance brokerage fees upfront. Includes optional "Customs Clearance Guarantee" policy where the platform absorbs duty revisions or clearance demurrage variances.

---

## Changelog

- 2026-12-08 — TX3 Shipped (all of Group C passed on review); phase TX0–TX3 complete. FEATURE-INDEX recounted 108/236.
- 2026-12-08 — TX3 lost chargeback passed on review (Stripe CLI forwarding to review): SN-261208-3EQZ63 with the dispute test card → sale $1.21 at pickup, dispute opened, lost with Stripe's test losing evidence → `mode: full` reversal −$1.21 incl. the shipping line, reference = chargeback id; admin page shows "Chargeback (Fraudulent, $20.23): lost" and the reversal. All of Group C now passed on review.
- 2026-12-08 — TX3 C4 recovery passed on review: with the requeue fix and the real key, the sale `tax_…h2rG` ($1.21, reference = parcel) was recorded at 10:41 UTC; still one issue, resolved from the admin page with a note. TX3 Group C now all pass on review except the lost chargeback.
- 2026-12-08 — TX3 C4 on review (Claude): broken key in workers → 5 tries failed ("Invalid API Key"), one "Tax not recorded" issue at 1 h (SN-261208-QJ18E0, expected $1.21, hint, parcel id, order link) — pass. Recovery failed: with the real key back the sale was not recorded, because the failed job never left Redis (`removeOnFail.age` is only applied when another job in the queue finishes), so re-adding the same job id did nothing. Fixed: the sweep removes a failed job older than 1 h and queues the parcel fresh (worker integration test added). Recovery to be checked again on review.
- 2026-12-08 — TX2 review lows checked on review: deleted session address → checkout falls back to the default address and recalculates tax (session moved to the live address) — pass; admin buyer page "Saved addresses" 2 (2 live of 4 rows) — pass. Order total after a failed place on tax not run on review (needs the API key broken between loading and placing); covered by the `withTaxFailed` unit test.
- 2026-12-08 — TX2 review lows fixed (Claude, review pending): after Place order fails on tax, the summary drops the old tax from the order total and parcel totals (as the server does); checkout step 1 is not shown done when the session's address was deleted (falls back to the default, or stays open); admin buyer page "Saved addresses" counts only live addresses.
- 2026-12-08 — TX3 review check 2 (Claude): COD pass (SN-261208-3CVZYT: sale $1.21 in Stripe 40 s after cash delivery; pickup and delivery ran in the same second, so "not before delivery" rests on the integration test). Full refund pass (SN-261208-QRTPP1: admin Stop and send back → refund $20.23 → `mode: full` reversal −$1.21 incl. the shipping line, reference = refund id; shown on the admin page). Still not run: lost chargeback, C4 (Stripe down).
- 2026-12-08 — TX3 review: the cancelled-parcel fix passed on review (SN-261208-M4J85E: cancelled parcel says "Nothing to record", the pending one still says "Not recorded in Stripe yet").
- 2026-12-08 — TX3 review low fixed: a cancelled parcel's tax block says "Nothing to record in Stripe: the parcel was cancelled before payment." instead of "Not recorded in Stripe yet".
- 2026-12-08 — TX3 review check (Claude, review stack): C1 pass (SN-261208-ZFV1A4: pickup → sale `tax_…9wES` $1.21 in Stripe 40 s after capture, reference = parcel id; admin Sales tax block with ids, Copy, Open in Stripe link). C2 pass (cancel before pickup → nothing recorded after 2 sweeps). C3 refused at the door pass (lines-only reversal −$1.21, no shipping part, reference = refund id; shown on the admin page). Not run: COD, full refund, lost chargeback, C4 (needs a broken key in workers). Low: a cancelled parcel still says "Not recorded in Stripe yet … recorded after payment"; the Copy → "Copied" label could not be seen in the automated browser (clipboard calls hang there; the right id is written).
- 2026-12-08 — TX3 built by Claude ("TX3 as built" in section 4): recorder, minute sweep and `tax-record` job, reversals, tax issues, admin order tax block, migration `20261223100000_tax_tx3`. Group C refined. Review pending.
- 2026-12-08 — TX2 D2 run on review with a broken Stripe key: "We could not calculate tax." + Try again (spinner), place → 503 `TAX_UNAVAILABLE` with no order and no card hold, offline Try again → offline toast; after the real key was back the session got a new calculation. TX2 passed on review, Shipped.
- 2026-12-08 — TX2 checked on review by Claude (`TAX_PROVIDER=stripe_tax`): B1–B5, D3, D4 and the D1 double-submit pass; order SN-261208-M4J85E stored both calculation ids, shipping tax and line codes, card holds include tax. Not run: D2 (Stripe down; needs a broken key and restart). D1 tax-line spinner not built. Stays review pending.
- 2026-12-08 — TX2 built by Claude ("TX2 as built" in section 4). Not run on review yet; review needs `TAX_PROVIDER=stripe_tax` in its `apps/api/.env`.
- 2026-12-08 — TX1 passed on review: A1–A3 plus delay, 500, 409 and offline checks (evidence `tmp/tax/tx1/`). One small fix noted: when the code list fails to load, a saved code shows as "Unknown code".
- 2026-12-08 — TX1 built by Claude ("TX1 as built" in section 4). Not run on review yet.

- 2026-12-08 — TX0 run on review's Stripe sandbox: head office + 46 registrations; probe passed (results in section 3.1.1); TX-T15 gets the per-parcel idempotency key and the "one transaction per calculation" rule.
- 2026-12-08 — TX0 built by Claude ("TX0 as built" in section 4): Stripe Tax calls in the client, US sales tax states list, `stripe:tax-setup` and `stripe:tax-probe` with tests. Not run on review yet.
- 2026-12-08 — Rewritten for the Stripe Tax phase: owner decisions TX-D1–TX-D8, technical design TX-T1–TX-T21, batches TX0–TX3, UI Tests Specification; the earlier worldwide draft moved to section 8 unchanged. Backup: `tmp/_backups/33-tax-and-vat-engine.*.pre-rewrite.md`.
- 2026-11-19 — Phase 14a: Implemented `TaxService` with swappable `TAX_PROVIDER` (fake default in dev/test, configurable `TAX_FAKE_RATE_BPS=825` for 8.25% half-up tax calculation on items and shipping; Stripe Tax deferred to Phase 14d). Tax is quoted per sub-order and stored as an explicit line item.
