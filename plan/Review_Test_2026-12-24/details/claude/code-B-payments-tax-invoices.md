# B — Money: payments, payouts, tax, invoices (code sweep 2026-12-23)

Target: `/var/www/html/idea/shopnetic-review` @ 1c2a0d99 (dev-shb). Read-only: no DB, no network, no tests run.
Paths below are relative to that repo.

## Coverage

- Stripe webhook receiver (`apps/api/src/payment/stripe-webhook.controller.ts`): signature on both secrets, livemode refusal, unique `event_ref`, re-enqueue of unprocessed duplicates. Checked, clean.
- Stripe event processor (`apps/workers/src/payments/stripe-events-processor.ts`): fee backfill, refund.failed, PI canceled, disputes, transfer.reversed, external_account, payout.failed, account.updated. Checked, findings: PAY-03, PAY-04. Confirms F-006.
- Ledger journals (`packages/payments/src/ledger/journals.ts`): sale / release / chargeback / reserve / payout / owed / cash hand-in. Checked, findings: F-006 confirmed (no new id).
- Capture / wallet-only paid moment / pickup / carrier label (`operations/capture.ts`, `part-payment.ts`, `pickup.ts`, `carrier/labels.ts`, `digital/charge.ts`). Checked, clean (card wallet-only gets a capture of 0, which is why F-007 and F-008 are mostly refuted).
- COD cash (`operations/cash.ts`: `collectCash`, `receiveCash`) and admin cash view. Checked, findings: PAY-01, PAY-02.
- Escrow release sweeper (`apps/workers/src/orders/escrow-release-sweeper.ts`) and reserve hold/release (`payouts/reserve.ts`). Checked, findings: PAY-02. Confirms F-029.
- Settle sweeper (`operations/settle.ts`): claim with SKIP LOCKED and backoff, same idempotency key. Checked, clean.
- Wallet core and API (`packages/payments/src/wallet/wallet.ts`, `apps/api/src/payment/wallet.*`): advisory lock, re-check under lock at placement, one open cash-out, FOR UPDATE + `expectedUpdatedAt`, audit + outbox, `wallet:manage`. Checked, clean. Raw ids in the admin cash-out view are Gemini F-012 and not repeated here.
- Saved cards (`saved-cards.*`): owner-scoped lookup (404 on another buyer's card), Stripe detach, audit. Checked, findings: F-030 confirmed (no new id).
- Checkout payment part (`apps/api/src/checkout/checkout.service.ts` ~2480–3230): wallet allocation, 409 `WALLET_CHANGED`, card-needed rule, hold reuse/cancel, authorization rows. Checked, findings: F-030 confirmed.
- Payouts run / retry / eligibility / state (`packages/payments/src/payouts/*.ts`), admin payouts service and controller (permissions per route, audit, outside payment capped at payable less open rows). Checked, findings: F-028 confirmed (no new id).
- Seller own payouts and statements: own-seller scope. Another seller's statement gives 403 on purpose (plan/45 D2, owner decision), so it is not flagged.
- Tax recording (`packages/payments/src/tax/tax-record.ts`): sale, reversals, candidates. Checked, findings: PAY-01, PAY-04.
- Invoices / credit notes (`packages/payments/src/documents/issue.ts`, `snapshot.ts`, `apps/api/src/orders/order-documents.service.ts`). Checked, findings: PAY-01. F-030 also hits the invoice card line.
- Reports paid-moment rule (`reports/rollup.ts`, `reports/paid-parts.ts`). Checked: these handle wallet-paid COD through the `cod_sale` journal, so they are correct and show the rule that invoices and tax lack (PAY-01).
- Reconciliation resolve (`reconciliation.service.ts`): FOR UPDATE, audit. Checked, clean (light read).
- Admin UI for wallet / cash / payouts / reconciliation: mutation handlers. Checked, findings: PAY-05 (the cash hand-in reload is already Gemini F-010 #4).
- NOT reached in depth: `operations/refund.ts`, `void.ts`, `box-refund.ts`, `partial-refund.ts`, `return-refund.ts` (read only the post-release seller-side split), `reconciliation/matcher.ts`, `stripe-reconcile.ts`, `statement.ts` PDF/CSV, `payouts/stripe-events.ts` (`applyTransferReversals`), Connect onboarding API, seller/storefront payment screens, Prisma migrations for the money schemas.

## Gemini findings

- **F-006 — CONFIRMED.** `stripe-events-processor.ts:353` sends a dispute down the full path when `amountMinor === capture.amountMinor`. The capture is only the card part: `capture.ts:76,90` gives `cardMinor = total − walletPaid`. `chargebackOpenedJournal` debits `chargeback_hold` for that card amount (`journals.ts:339`). `buildChargebackLostJournal` credits `chargeback_hold` for `amounts.totalMinor` (`journals.ts:399`) and reverses the whole sale. For a card + wallet parcel, `chargeback_hold` ends `walletPaidMinor` in credit for good. The seller, tax and shipping accounts are also reversed for the wallet part, which the bank never took back. Fix: give `buildChargebackLostJournal` the disputed card amount, credit `chargeback_hold` with exactly that, and reverse the sale pro rata for the card share (floored like `walletShareUpTo` in refunds). Add an integration test for a lost dispute on a card + wallet parcel, released and not released. Live check: lost full-card dispute on a card + wallet parcel, then the `chargeback_hold` net for that chargeback = −walletPaid.
- **F-007 — PARTLY (wrong path).** A card parcel paid fully by the wallet does get a succeeded capture of 0 (`part-payment.ts:46-75`, called from `pickup.ts:71`, `labels.ts:441`, `digital/charge.ts:33`), so `tax-record.ts:146,347` sees it. The real gap is a **COD** parcel paid fully by the wallet: `collectCash` writes no `cash_collection` row when nothing is due (`cash.ts:36`). See PAY-01.
- **F-008 — PARTLY (wrong path).** Same reason as F-007. Card wallet-only parcels are covered by the capture of 0. COD wallet-only parcels never get an invoice or credit note (`issue.ts:187,343`, `order-documents.service.ts:99`). See PAY-01.
- **F-028 — CONFIRMED.** `run.ts:305-311` drops the amount reasons and sends the fixed `row.amountMinor`. `return-refund.ts:713-722` takes a post-release return refund from the raw `seller_available` balance without subtracting open (pending or failed) payout rows. So a failed $100 row, then a $60 return refund, then a retry sends $100 and leaves `seller_available` at −$60. That −$60 is not tracked as owed (`seller_receivable`) and never becomes `owed_overdue`. A lost chargeback goes to `seller_receivable` (`journals.ts:436`) and does not cause this.
- **F-029 — CONFIRMED.** The bell payload uses `items − sellerDiscount − commission` (`escrow-release-sweeper.ts:207-208`). The amount actually released (`releasedMinor`, computed after `releaseJournalAfterReturns` with `taken` and the seller shipping discount) can differ. Reserve holds are also left out of the bell amount. LOW.
- **F-030 — CONFIRMED.** `checkout.service.ts:3145` writes `paymentMethodRef: input.paymentMethodRef ?? null`. With `savedCardId`, that is null, even though `pmRef = savedCard.providerPmRef` (`:2570`). Effect: the invoice snapshot looks up the card by `auth.paymentMethodRef` (`documents/snapshot.ts:242-249`), so invoices for saved-card orders print no brand or last 4.

## Findings

### PAY-01 — COD parcel paid fully from the wallet never gets an invoice, credit note or Stripe Tax record
- Severity: HIGH
- Where: `packages/payments/src/operations/cash.ts:36` (no `cash_collection` row when cash due is 0). The paid gates that only know capture or cash: `packages/payments/src/documents/issue.ts:187` and `:343`, `packages/payments/src/tax/tax-record.ts:146` and `:347`, `apps/api/src/orders/order-documents.service.ts:99`. Reports already use the `cod_sale` journal (`reports/rollup.ts:270-303`, `reports/paid-parts.ts:4-22`), so the rule exists but these paths miss it.
- What is wrong: plan/47 line 248 says this parcel's "sale is still posted at delivery by `collectCash` (no cash row)". The invoice and tax gates need a succeeded capture or a cash row, and this parcel has neither.
- Failure scenario: a buyer with a $30 wallet balance places a $27 COD order with "Use wallet balance". Delivery with the code posts `cod_sale`. No invoice is ever issued, the document sweeper never lists it, and the order page shows no invoice. If the buyer returns it later, the credit note is `not_due` too (`issue.ts:177`). Stripe Tax never records the sale, so tax collected is missing from the tax filing.
- Suggested fix: use one paid-moment rule everywhere (`PAID_PARTS_CTE` or a TS helper): a succeeded capture, OR a cash row, OR a `cod_sale` journal. Apply it in `issueDocument`, `findDocumentCandidates`, `recordParcelTax`, `findTaxRecordCandidates` and `loadForParcels`. Alternatively, write a 0 "paid moment" row like the card wallet-only capture. Small extra: `rollup.ts:925` `firstReportActivityDay` also ignores `cod_sale`.
- Confidence: sure
- Live check idea: on review, place a COD order fully paid from the wallet and deliver it with the code. Then query `SELECT * FROM orders.document WHERE sub_order_id=<id>` (expect 0 rows), and check that `payment.tax_transaction` has no `sale` row after the sweepers run.

### PAY-02 — Escrow is never released for a COD parcel paid fully from the wallet
- Severity: HIGH
- Where: `apps/workers/src/orders/escrow-release-sweeper.ts:68-74` (the candidate SQL needs `payment_method_type='card'` OR a handed-in `cash_collection`) and `:135-140` (the COD branch returns null without a `cash_collection.handin_id`). This combines with `cash.ts:36`, which writes no cash row.
- What is wrong: the parcel was paid at placement from the wallet. No cash exists to hand in, so the release condition can never be true.
- Failure scenario: the same order as PAY-01. Seven days after delivery the seller's money stays in `escrow:<seller>` for good. It never reaches `seller_available` or a payout, and the seller gets no "released" bell. Nothing alerts anyone.
- Suggested fix: a COD part with `cashDueMinor(...) === 0` (wallet paid all) counts as handed in. In SQL: `OR (s.total_minor - s.wallet_paid_minor) <= 0`, or check for a `cod_sale` journal. Apply the same rule in the in-transaction re-check. Add an integration test.
- Confidence: sure
- Live check idea: after delivering the PAY-01 order, backdate `delivered_at` by 8 days on review, run the escrow sweeper, then run `SELECT * FROM ledger.journal WHERE type='release' AND ref_id=<sub_order_id>` (expect none).

### PAY-03 — Stripe inquiries (`warning_*`) post a withdrawal and block escrow for good
- Severity: MED
- Where: `apps/workers/src/payments/stripe-events-processor.ts:339-341` (only `won` or `lost` close a dispute) and `:446-463` (`chargeback_opened` is posted for every full-amount dispute, whatever its status). Blocking side: `escrow-release-sweeper.ts:86-90` and `:149-158` (`closed_at IS NULL` blocks release). No code mentions `warning_needs_response`, `warning_under_review`, `warning_closed`, `charge_refunded` or `prevented` (grep).
- What is wrong: for an inquiry (early fraud warning), Stripe takes no money. The code still books "Stripe withdrew amount" (Dr `chargeback_hold` / Cr `gateway_clearing`). When the inquiry ends as `warning_closed`, outcome stays null, `closed_at` is never set, and the opened journal is never reversed. `syncDigitalAccessForChargeback(..., null)` also keeps digital access blocked.
- Failure scenario: a test inquiry card (or a real issuer inquiry) on a delivered parcel. `gateway_clearing` drifts from Stripe by the parcel amount, so reconciliation shows a false gap. The seller's escrow is never released and digital downloads stay blocked after Stripe has closed the inquiry.
- Suggested fix: treat `warning_*` as visibility-only. Write the row, post no `chargeback_opened`, and do not block escrow. Map `warning_closed`, `charge_refunded` and `prevented` to a closed outcome that sets `closed_at`. If an opened journal was posted, reverse it with a won-style journal.
- Confidence: likely (based on Stripe's dispute status model; no inquiry fixture found in the tests)
- Live check idea: on the review sandbox, pay with Stripe's inquiry test card, then close the inquiry. Check `payment.chargeback` (`closed_at` null, outcome null), the `ledger.journal` `chargeback_opened` row, and that the escrow sweeper skips the parcel.

### PAY-04 — A lost partial dispute still triggers a full Stripe Tax reversal
- Severity: LOW
- Where: `stripe-events-processor.ts:353-379` (a partial dispute upserts the chargeback with `outcome: 'lost'` and posts no ledger) and `tax-record.ts:136-139` and `:208-210` (every `outcome='lost'` chargeback becomes a scope `'all'` source and reverses with `mode: 'full'` at `:262-264`).
- What is wrong: the ledger leaves a partial dispute to admin, but the tax recorder reverses the parcel's whole sale tax. If an earlier line refund was reversed, the "else" branch (`:279-293`) reverses only the shipping instead.
- Failure scenario: a buyer disputes $10 of a $100 parcel and loses the dispute to the platform. Stripe Tax shows all $100 reversed, while the books keep $90 of sales. Tax under-reported.
- Suggested fix: skip chargebacks whose `amount_minor` differs from the capture (or that have no `chargeback_lost` journal) when building reversal sources. Raise a `tax_not_recorded` issue for admin instead.
- Confidence: likely
- Live check idea: on the review sandbox, create a partial dispute and set it lost. Then `SELECT kind, amount_tax_minor FROM payment.tax_transaction WHERE sub_order_id=<id>` should show a reversal equal to the minus of the full sale tax.

### PAY-05 — Payout run retry reloads the whole runs list to a skeleton
- Severity: LOW
- Where: `apps/admin/src/features/payouts/payout-runs-tab.tsx:225` → `:175` `onChanged={() => void load()}` → `load()` sets `loading` (`:59`) → `ScrollLoadSkeleton` (`:88`). This also drops pages fetched with "Load more". Not in Gemini F-010.
- What is wrong: VERIFY_RULES section 3 (no full-list reload on mutation). The retry answer gives `{ open }`. Only the one run row needs a patch, for example a status "retry queued" or a quiet re-fetch of that row.
- Failure scenario: an admin on page 3 of the runs clicks "Retry failed" in a run dialog. The list behind it flashes to a skeleton and jumps back to page 1.
- Suggested fix: patch the single run (re-fetch `GET runs/:week` and replace that row), or reload quietly without `setLoading`.
- Confidence: sure
- Live check idea: open the admin Payouts page, click Load more, open a run with failed rows, click "Retry failed", and watch the list reset.

## Deferred, not flagged

- Live mode for Stripe payments, Connect, Tax and carriers is not switched on (plan/44, plan/45, plan/33). The receiver refuses `livemode` events by design.
- Seller statement of another seller returns 403, not 404: owner decision plan/45 D2.
- Partial disputes are not auto-posted to the ledger: a design choice (reconciliation issue + bell). Only its tax side is flagged (PAY-04).
- Reconciliation bell live check while the Stripe CLI is back on the review sandbox: open in plan/44 as a by-hand item.
- Raw ids in admin wallet cash-outs (Gemini F-012) and the cash hand-in reload (Gemini F-010 #4): owned by those Gemini items.
