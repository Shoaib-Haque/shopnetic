# 45 — Seller payouts (Stripe Connect, test mode first)

Status: SHIPPED 2026-12-08 — P0–P5 built and verified on review (test mode; live mode is launch work) (owner decisions 2026-12-07; batches P0–P5)
Related: `44-stripe-payments.md` (Stripe provider, Connect Express onboarding, reconciliation; SP-D5, SP-D9, SP-D13), `42-order-lifecycle.md` (section 4 ledger, section 5 safety rules, escrow release), `13-payments-and-payouts.md` (background; where it differs, this file wins), `05-features-seller.md` (section 6 seller finance), `31-background-jobs-and-queues.md` (jobs), `43-buyer-and-seller-management.md` (seller status).

Shorthand in this file: **PO-D** = owner decision, **PO-T** = technical decision taken by Claude, **P0…P5** = build batches, **run** = the weekly payout run, **transfer** = a Stripe Transfer from the platform's Stripe balance to a seller's connected account, **payable** = what a seller can be paid now (section 3.3), **owed** = money the seller owes the platform (`seller_receivable`).

## 0. Owner decisions (2026-12-07)

| # | Decision |
| --- | --- |
| PO-D1 | **Transfer on release** (Stripe "separate charges and transfers"). Checkout stays as built in `44` S1: the platform takes each parcel's card payment. The seller's share moves from the platform's Stripe balance to the seller's Stripe Express account in the weekly run. Card and COD money are handled the same way. The phase starts with a test-mode probe (P0), as `44` SP-D5 asks. |
| PO-D2 | **Every seller whose Stripe account is Ready gets transfers, whatever the country** (changed 2026-12-07 after the P0 probe; first decision was "non-US sellers wait"). Transfers are in USD; Stripe converts when it pays a non-USD bank. Risk kept open: live mode may refuse cross-border transfers until Stripe approves the platform; check before switching on live keys (launch work). A Stripe refusal for one seller fails only that seller's payout (PO-T14) and is shown with the reason. |
| PO-D3 | **Weekly run.** Once a week the run moves every seller's payable amount. Stripe then pays the seller's bank on the connected account's own schedule. |
| PO-D4 | **Minimum $10.00.** A payable amount below $10.00 waits for the next run. |
| PO-D5 | **Rolling reserve set by admin per seller.** Default 0 %. An admin can set a percent and a number of days with a reason; that share of each later escrow release is held, then released after the days pass. Shown on the seller's `/balance` and in the ledger. |
| PO-D6 | **Owed money comes out of the next payouts.** A refund or lost chargeback after release (`44` SP-D9) is subtracted from the next runs. If anything is still owed after 30 days, the seller's payouts stop and admin gets a bell alert. |
| PO-D7 | **COD money: Stripe transfer in the weekly run, plus admin "paid outside Stripe".** COD shares go in the same run (the platform keeps its Stripe balance topped up). If the platform's Stripe balance is too low the run pays what it can, the rest waits, and admin gets an alert. An admin can also record a payment made outside Stripe (bank transfer) with a reference. |
| PO-D8 | **Holds: Admin + Super Admin by hand, plus automatic.** Admin and Super Admin can hold or release a seller's payouts with a reason (audited). Payouts hold automatically while the seller is suspended, owes money for more than 30 days, or the seller's Stripe account is not Ready. |
| PO-D9 | **Automatic run with a pause switch.** The run sends money by itself. Admin sees every run. Super Admin has one "Pause all payouts" switch. |
| PO-D10 | **Monthly statements as PDF and CSV in this phase.** |
| PO-D11 | **Versioned payout terms, accepted before payouts.** The seller accepts the current version once on `/balance` before the first payout; a new version must be accepted before the next payout. Acceptance is stored with version and time. |
| PO-D12 | **Test mode only** (same as `44` SP-D13): live keys are refused; agents never type or print keys. |

## 1. Where we start (built before this phase)

- Ledger (`42` section 4): `escrow:{seller}` → `seller_available:{seller}` 7 days after delivery (`apps/workers/src/orders/escrow-release-sweeper.ts`, COD only after hand-in). `seller_receivable:{seller}` holds what a seller owes after a lost chargeback on released money (`44` SP-T24). `seller_available` can already go below 0 (seller-paid free shipping on a refused parcel, `42` changelog 2026-11-27).
- Seller `/balance` shows pending (escrow) and available plus the entries list (`GET seller/v1/balance`, `/balance/entries`); the Stripe payouts card shows the Connect status (`44` S4).
- `seller.seller.stripe_account_ref` and `stripe_payouts_enabled` (true only when `payouts_enabled` and both `card_payments` and `transfers` are active).
- Nightly `stripe-reconcile` (02:30 UTC) matches charges, refunds and disputes; it does not know transfers or top-ups yet.

## 2. Worked example

Seller A (US, Stripe Ready, terms accepted). Admin set a reserve of 10 % for 30 days. A parcel's escrow of $17.99 (items − commission, `42` section 4) is released on Tuesday. A owes $5.00 from a lost chargeback on an older parcel. A also has $20.00 available from earlier.

| When | Stripe | Ledger |
| --- | --- | --- |
| Tue, escrow release | nothing | Dr `escrow:A` 17.99 / Cr `seller_available:A` 16.20, Cr `seller_reserve:A` 1.79 (reserve rounded down, section 3.2) |
| Mon 03:00 UTC, run | Transfer $31.20 to A's account | Dr `seller_available:A` 5.00 / Cr `seller_receivable:A` 5.00 (owed settled); Dr `seller_available:A` 31.20 / Cr `gateway_clearing` 31.20 (payable 20.00 + 16.20 − 5.00) |
| 30 days later | nothing | Dr `seller_reserve:A` 1.79 / Cr `seller_available:A` 1.79 (paid in the next run if the total payable is ≥ $10.00) |
| A day or two after the run | Stripe pays A's bank from A's Stripe balance | nothing (Stripe's payout on A's account; a failure is shown to A, section 3.6) |

## 3. Technical design (PO-T, taken by Claude)

### 3.1 Probe first (PO-T1, batch P0)

- PO-T1 Opt-in script `pnpm --filter @shopnetic/payments stripe:payout-probe` (same rules as `44` SP-T35: refuses without an `sk_test_`/`rk_test_` key, never prints keys). It prints the platform account's country and default currency; makes a test charge with Stripe's "available immediately" test card (4000 0000 0000 0077) so the platform has available balance; creates a transfer of part of it to one Ready US Express test account (account id given as an argument); reads the transfer's balance transaction; reverses part of the transfer; tries a transfer to a non-US Express account (expected refusal, error code recorded); reads `balance.retrieve()`. P0 writes the results into section 3.1 "Probe results". If the US transfer fails, STOP: the owner decides again on PO-D1 before P1.

#### Probe results

Filled by Claude after the review run (`tmp/payouts/p0/`).

| # | Item | Result |
| --- | --- | --- |
| 1 | Platform account country / default currency | US / usd (review sandbox platform `acct_1Uh5i9…`; the Stripe CLI is logged into a different account, `acct_1UhLzo…`) |
| 2 | Platform balance before (available / pending, USD) | −18.63 / 37.52 (negative from earlier test refunds and dispute fees; the first run with $50 failed at step 6 with `balance_insufficient`) |
| 3 | Test charge: balance transaction type and fee | `charge`, fee $6.10 on $200.00 (`pm_card_bypassPending`; the balance transaction appears a moment after the payment, so the probe polls) |
| 4 | Platform balance after | 175.27 / 37.52 |
| 5 | US account: country, payouts_enabled, transfers, card_payments | seller@ `acct_1UiSQU…`: US, true, active, active |
| 6 | Transfer to the US account: balance transaction type, amount, fee | `transfer`, −80.00, fee 0 |
| 7 | Same request again returns the same transfer | yes (same `tr_` id) |
| 8 | Reversal: balance transaction type | `transfer_refund` (PO-T23 corrected) |
| 9 | US account balance after (available / pending) | 60.00 / 0.00 |
| 10 | Transfer to a non-US account | fx-seller-113 `acct_1UiTlE…` (GB, transfers active): **transfer ok** in test mode → PO-D2 changed |
| 11 | Transfer larger than the platform balance: error code | `balance_insufficient` (invalid_request_error) |
| 12 | Decision: PO-D1 holds (yes / no) | **yes** (run 2026-12-07, output `tmp/payouts/p0/probe-run-2026-12-07-b.txt`) |

### 3.2 Ledger (PO-T2 – PO-T8)

- PO-T2 New per-seller account `seller_reserve:{seller}` (liability, owner seller). New journal types: `reserve_hold`, `reserve_release`, `owed_offset`, `payout_transfer`, `payout_transfer_reversal`, `payout_outside`, `stripe_topup`. Journals balance, never change; corrections are reversals (`42` section 4 rules and DB triggers apply).
- PO-T3 Reserve at escrow release: the release journal stays as it is (escrow → `seller_available`). When the seller has a reserve setting at release time, a separate `reserve_hold` journal in the same transaction moves `floor(released × percent / 100)` in minor units (rounded down, in the seller's favour) from `seller_available` to `seller_reserve`; nothing when that is 0. One `payment.reserve_hold` row per parcel (unique sub-order), journal ref `reserve_hold:{row id}`: `release_at` = release time + days. Changing the setting does not touch slices already held.
- PO-T4 Reserve release: an hourly job (`reserve-release`) posts Dr `seller_reserve` / Cr `seller_available` for every slice past `release_at`, once (row marked `released_at` in the same transaction).
- PO-T5 Owed offset at the run: owed = balance of `seller_receivable`; settled = min(owed, available) when available > 0 → Dr `seller_available` / Cr `seller_receivable`. Negative `seller_available` is not a journal: it just lowers payable.
- PO-T6 Transfer: Dr `seller_available` / Cr `gateway_clearing`, posted only after Stripe returns the transfer (section 3.4). A `transfer.reversed` webhook (reversal made in the Stripe dashboard) posts Dr `gateway_clearing` / Cr `seller_available` for the reversed amount, once per reversal id.
- PO-T7 Paid outside Stripe (PO-D7): Dr `seller_available` / Cr `cash_office`, amount ≤ payable at that moment.
- PO-T8 Stripe top-up: when reconciliation (section 3.7) finds a `topup` balance transaction it posts Dr `gateway_clearing` / Cr `cash_office` once (the platform moved bank money into Stripe, e.g. to cover COD shares).

### 3.3 Payable amount and eligibility (PO-T9 – PO-T11)

- PO-T9 `payable = balance(seller_available) − balance(seller_receivable)` after the owed offset; `seller_reserve` and `escrow` are never payable.
- PO-T10 One pure function `payoutEligibility(seller, balances, controls, now)` returns `{ payableMinor, eligible, reasons[] }`. Reasons, checked in this order and all returned: `payouts_paused` (global switch), `seller_held` (manual hold), `seller_suspended` (seller status `suspended`), `owed_overdue` (owed > 0 for more than 30 days), `stripe_not_ready` (`stripe_payouts_enabled` false), `terms_not_accepted` (current terms version not accepted), `bank_changed_recently` (PO-T21), `below_minimum` (payable < 1000 minor), `nothing_to_pay` (payable ≤ 0). Sellers in `offboarding` or `closed` are still paid what they are owed (final payout after escrow; `05` section 8).
- PO-T11 `owed_since`: set when `seller_receivable` goes above 0, cleared when it is back to 0 (stored on the seller's payout settings row, written in the same transaction as the journal).

### 3.4 Weekly run (PO-T12 – PO-T17)

- PO-T12 Job `payout-run`, Monday 03:00 UTC (after the 02:30 reconciliation), only when `PAYMENT_PROVIDER=stripe`. One `payment.payout_run` row per week (key = the Monday's date, claimed with `INSERT … ON CONFLICT` like `payment.reconciliation_run`; a `running` row older than 1 hour counts as failed). At worker start, if this week's run is missing and it is past Monday 03:00 UTC, it runs (catch-up). The global pause skips the run and stores status `paused`.
- PO-T13 Order: sellers with payable ≥ $10, the one paid longest ago (or never) first (as built: by the time of the last sent payout, a simpler stand-in for "oldest unpaid release"). Before transfers the run reads the platform's available USD balance (`balance.retrieve`); a seller whose amount does not fit the remaining balance gets a `failed` row with `platform_balance_low` (no Stripe call), so "Retry failed" can pay it after a top-up (PO-D7). Admin bells: one when the balance was too low, one when anything else failed or was skipped.
- PO-T14 Per seller: in one transaction, owed offset (PO-T5) and a `payment.seller_payout` row `pending` (amount, idempotency key `payout:{payoutId}`). Then `transfers.create({ amount, currency: 'usd', destination: stripe_account_ref, transfer_group: payoutId, metadata: { sellerPayoutId } }, { idempotencyKey })`. On success: row `sent` with the transfer id and the PO-T6 journal in one transaction. On a Stripe error: row `failed` with the Stripe error type/code only; the owed offset stays (it is real). A crash between Stripe and the journal is repaired by the next run: `pending` rows are retried with the same idempotency key, so Stripe returns the same transfer.
- PO-T15 No `source_transaction`: card funds are available at Stripe well before the 7-day escrow ends; COD money needs the platform's balance anyway.
- PO-T16 Failed rows are retried in the next run, or at once with admin "Retry failed" on the run page (same code path, same idempotency key).
- PO-T17 `transaction timeout 30 s, maxWait 5 s` per seller transaction (as `44` S5-fix L4). Logs: run id, seller id, amount, transfer id, error code; never keys or bank data.

### 3.5 Data (PO-T18 – PO-T20)

- PO-T18 Expand-only migration, schema `payment`:
  - `payout_control` (single row, `id = 1`): `paused` bool, `paused_reason`, `paused_by`, `paused_at`, `updated_at`.
  - `seller_payout_setting` (seller_id PK): `hold` bool, `hold_reason`, `held_by`, `held_at`, `reserve_percent` smallint 0–50, `reserve_days` smallint 1–180 null, `reserve_reason`, `owed_since` timestamptz null, `bank_changed_at` timestamptz null, `updated_at` (edit guard, ms precision).
  - `reserve_hold`: id, seller_id, sub_order_id (unique: one slice per parcel), amount_minor > 0, release_at, released_at null, created_at. Its journals are found by ref (`reserve_hold`, id), so no journal_id column.
  - `payout_run`: week date PK, status `running|done|failed|paused`, started_at, finished_at, sellers_paid, total_minor, skipped, failed, error_code.
  - `seller_payout`: id, run_week null, seller_id, method `stripe_transfer|outside_stripe`, amount_minor, currency, status `pending|sent|failed|reversed`, stripe_transfer_ref unique null, idempotency_key unique, failure_code, reference (outside only), created_by (staff, outside only), created_at, updated_at. No journal_id: journals are found by ref (`seller_payout`, id). Checks: amount > 0; outside Stripe needs reference and created_by. Partial unique index: one `stripe_transfer` row per (run_week, seller) (PO-T34).
  - `payout_terms`: version int PK, effective_at, body (Markdown, English), created_at. Seed version 1 with draft text marked "Draft — replace with the real terms before live mode".
  - `payout_terms_acceptance`: (seller_id, version) PK, accepted_by (account id), accepted_at.
- PO-T19 New terms versions are added by a seed file change for now (no admin editor in this phase).
- PO-T20 Permissions (`packages/auth`): `payout:read` (Admin, Super Admin), `payout:manage` (hold/release, reserve, paid outside Stripe, retry; Admin, Super Admin), `payout:pause` (Super Admin; the key format allows no `_`, so not `pause_all`). Seed upsert.

### 3.6 Webhooks and Stripe events (PO-T21 – PO-T22)

- PO-T21 `account.external_account.created` / `.updated` on a connected account sets `bank_changed_at`; payouts hold for 72 h after a bank change (`13` section 6). The seller sees why.
- PO-T22 Platform: `transfer.reversed` → PO-T6 reversal journal, row `reversed` when fully reversed. Connected account `payout.failed` (Stripe could not pay the seller's bank) → seller bell + email "Stripe could not send money to your bank. Update your bank details in Stripe." with the Express dashboard link; `payout.paid` → nothing stored (the seller sees it in Stripe). Same `stripe-events` worker and dedupe as `44` S3.

### 3.7 Reconciliation (PO-T23)

- PO-T23 Extend `stripe-reconcile`: balance transactions of type `transfer` ↔ `seller_payout` (amount, sent that day; kinds `missing_at_stripe`, `missing_here`, `amount_mismatch` reused), `transfer_refund` (Stripe's type for a transfer reversal, seen in the P0 probe) ↔ reversal journals, `topup` → PO-T8 journal (once). Old days stay as they are.

### 3.8 Notifications (PO-T24)

- PO-T24 Seller (bell + email, preference-aware, `15`): payout sent (amount, date), Stripe could not pay the bank (`payout.failed`), payouts held / released (with the reason in plain words), new terms to accept, reserve set or changed. Admin bell: run finished with skips or failures, platform balance low, a seller owes money for more than 30 days. As built in P2: `seller.payout_sent` and `seller.bank_payout_failed`; held / released / reserve / terms come with the screens that change them (P3, P4). Admin bells use kind `payment.payout_alert`; since P3 they go to the `queue:payouts` room (`payout:read`) and open `/payments/payouts`. P3 adds held, hold released, reserve changed and payment outside Stripe; new terms come with P4.

### 3.9 Admin UI (PO-T25 – PO-T27)

- PO-T25 `Payments → Payouts` (`payout:read`): Runs tab (week, status, sellers paid, total, skipped, failed; open a run → its rows with seller name, amount, status, Stripe transfer id copyable, reason for skips/failures; "Retry failed" with `payout:manage`). Payouts tab (all `seller_payout` rows, filter by seller, status, method, date). Banner and switch "Pause all payouts" / "Resume payouts" with a required reason (`payout:pause_all`, audited).
- PO-T26 Seller window (`seller-inspect-modal`) "Payouts" section: payable, available, reserve, owed (with since date), eligibility reasons in plain words, terms version accepted, last payouts; actions: Hold / Release (reason 3–500), Reserve (percent 0–50, days 1–180, reason; 0 % turns it off), "Record payment outside Stripe" (amount ≤ payable, reference 3–100, note). Every action uses `expectedUpdatedAt` (409 shows the newest state) and is audited (`payout.hold_set`, `payout.hold_released`, `payout.reserve_set`, `payout.outside_recorded`, `payout.paused`, `payout.resumed`).
- PO-T27 Admin `/ledger` labels for the new accounts and journal types (no raw ids).

### 3.10 Seller UI (PO-T28 – PO-T29)

- PO-T28 `/balance`: cards Pending (escrow), Available, Reserve (with next release date), Owed (if any); "Next payout: Monday <date>, about $X" or the reasons it will not happen (plain words, each with what to do: finish Stripe setup, accept terms, below $10, held by Shopnetic, Stripe refused the last transfer). Tab "Payouts" (date, amount, method, status, Stripe transfer id). Entries list shows the new journal types in words.
- PO-T29 Terms: when the current version is not accepted, a banner on `/balance` and the dashboard: "Accept the payout terms to get paid." → dialog with the terms text, a checkbox "I have read and accept the payout terms (version N)" and Accept (spinner, double-click guard). Stored per PO-T18.

### 3.11 Statements (PO-T30 – PO-T32)

- PO-T30 Job `seller-statements`, 1st of each month 04:00 UTC: one statement per seller with any ledger activity in the previous month (UTC). Content: shop name and legal name, period, opening and closing balances of pending, available, reserve and owed; every entry (date, order and parcel number, type in words, amount); payouts in the month; totals. Money in USD, dates in UTC (stated on the statement).
- PO-T31 Files: PDF (library `pdfkit`, exact version pinned at build) and CSV, stored in the private storage bucket at `statements/{sellerId}/{YYYY-MM}.pdf|.csv`; a row `payment.seller_statement` (seller_id, month, pdf_key, csv_key, created_at; unique seller+month). Re-running a month replaces the files and keeps one row. Downloads only through the API (short signed URL), seller sees own only, admin with `payout:read`.
- PO-T32 Seller `/balance` tab "Statements" (month list, PDF and CSV buttons); admin seller window lists the same. Text from messages (no hard-coded strings); the PDF uses the same message keys. As built: the statement wording lives in `@shopnetic/i18n` (`statementMessages`), used by the workers for the PDF and CSV and merged into the seller app's messages as `statements` and `balance.types` (one source for the journal types in words).

### 3.12 Testing rules (PO-T33 – PO-T34)

- PO-T33 Same as `44` SP-T34: no test calls Stripe over the network; the Stripe client wrapper gets `transfers.create`, `transfers.createReversal`, `balance.retrieve` and a fake for tests. Only the P0 probe script calls Stripe.
- PO-T34 Mutation proofs per batch for the money rules: reserve rounding, payable never includes reserve or escrow, owed offset before transfer, minimum $10, a second run in the same week sends nothing new, a `pending` row retried uses the same idempotency key, global pause stops transfers, outside payment cannot exceed payable.

## 4. Batches

Each batch is built by agy, stopped, committed by the owner, refreshed on review and verified by Claude before the next one is sent. Briefs in `tmp/agy-payouts/`.

| Batch | Scope | Depends on |
| --- | --- | --- |
| P0 | Probe script (PO-T1) and probe results in section 3.1. No app code. | — |
| P1 | Data and ledger: migration (PO-T18), accounts and journals (PO-T2 – PO-T8), reserve at escrow release + `reserve-release` job, `payoutEligibility`, owed_since, permissions + seed, contracts, terms seed v1. No Stripe calls, no UI. | P0 passed |
| P2 | Weekly run + catch-up + transfers (PO-T12 – PO-T17), webhooks (PO-T21, PO-T22), reconciliation (PO-T23), notifications (PO-T24). | P1 |
| P3 | Admin UI (PO-T25 – PO-T27), pause switch, audit. | P2 |
| P4 | Seller UI (PO-T28, PO-T29): balance cards, next payout, reasons, payouts tab, terms accept. | P2 |
| P5 | Statements (PO-T30 – PO-T32): monthly job, PDF + CSV, storage, seller and admin downloads. | P4 |

### P5 as built (2026-12-07, built by Claude)

- Migration `20261221100000_payouts_p5` (expand only): `payment.seller_statement` (id, seller_id, month = first day, pdf_key, csv_key, created_at, updated_at; unique seller + month; month must be a 1st).
- `packages/payments/src/payouts/statement.ts`: `buildSellerStatement(tx, sellerId, monthStart)` reads the four balances (pending = `escrow`, available, reserve, owed = `seller_receivable`) at the month start and end and every entry in between; each entry's amount is what it adds to that balance (owed grows with debits), so opening + entries = closing for each balance. Order and parcel number from the sub-order (directly, or through the reserve hold or chargeback); payout lines carry the transfer id or bank reference. Also the month's payouts. `sellersWithStatementActivity` = sellers with any entry on those accounts in the month.
- Workers: job `seller-statements` (`0 4 1 * *` UTC, 3 attempts) builds last month for every active seller: one RepeatableRead transaction per seller, PDF (`pdfkit` 0.21.0 pinned, US Letter, Helvetica, page numbers, table header repeated per page, long values cut with "…") and CSV (UTF-8 with BOM, CRLF; opening rows, entries, closing rows; amounts as plain decimals; text cells starting with = + - @ get a leading `'`). Files saved with the existing storage driver at `statements/{sellerId}/{YYYY-MM}.pdf|.csv`, then the row is upserted (a re-run replaces files and sets `updated_at`). One seller failing does not stop the rest. CLI `pnpm --filter @shopnetic/workers seller:statements [--month=YYYY-MM]` (default last month; refuses a month that is not over).
- API: seller `GET seller/v1/payouts/statements` and `GET seller/v1/payouts/statements/:id/download?format=pdf|csv` (another seller's statement → 403, D2); admin `GET admin/v1/payments/payouts/sellers/:sellerId/statements` and `.../statements/:id/download?format=` (`payout:read`; a statement of another seller → 404). Downloads return a 60 s signed link (`createViewUrl` now takes a download file name `shopnetic-statement-YYYY-MM.pdf|csv`, sent as `Content-Disposition`; only letters, digits, `.`, `_`, `-`).
- Seller `/balance` tab "Statements" (months newest first, "Made again on" when rebuilt, PDF and CSV buttons with spinner; one download at a time; offline and failure messages). Admin seller window: "Monthly statements" under the last payouts, same buttons.
- Local storage note: in development the API serves `apps/api/public` statically, so local files (statements, like KYC documents) can be read by path; with S3 the bucket stays private and only signed links work.
- Not in P5: statements in other languages or for non-Latin shop names (Helvetica prints Latin-1 only); a notice when a statement is ready.
- Tests: payments integration `statement.integration.test.ts` (2: opening + entries = closing for all four balances with backdated journals, order / parcel / payout references, activity by month; empty seller and unknown seller); workers `statements.test.ts` (6: CSV rows, injection guard, PDF text, same input same bytes, page flow and numbers, CLI arguments) and `seller-statements.integration.test.ts` (3: files + one row, re-run keeps one row, save failure counted and others continue, month not over refused); API HTTP (seller and admin routes, format 422, bad id 404, `payout:read`), API integration `seller-statements.integration.test.ts` (list order, own link with file name, 403 / 404), storage download-name test; seller `statement-list.test.tsx` (3) and admin `seller-statements.test.tsx` (2); admin section tests now answer the statements request on the side.

### P4 as built (2026-12-07, built by Claude)

- API `seller/v1/payouts` (`SellerOwnPayoutsController`, `SellerOwnPayoutsService`, marketplace session; Stripe setup stays in `seller/v1/payouts/stripe`): `GET overview` (balances, open amount, eligible, reasons, next run, hold reason only while held, reserve only when above 0 %, next reserve release, owed since, end of the 72 h bank wait while it runs, terms version and accepted, failure code of the newest open payout; no staff names), `GET list` (own payouts, newest first, cursor; a cursor from another seller returns nothing), `GET terms` (current text, accepted, accepted at), `POST terms/accept` `{ version }` (only the current version, else 409 `PAYOUT_TERMS_OUTDATED`; accepting again keeps the first acceptance).
- The admin seller window and the seller overview read the same data through `readSellerPayout` (`apps/api/src/payment/seller-payout-read.ts`, one transaction).
- Seller `/balance`: cards Pending, Available, Reserve (when set or above 0, with percent, days and next release) and You owe (when above 0, with the date); "Next payout" box (Monday date and about how much, or every reason in words with what to do; money not sent yet; last failure in words); terms banner and dialog (text, tick box with the version, Accept disabled until ticked, spinner, one request on double click; 409 shows the new text and unticks); tab "Payouts" (amount, status, method, week or "Paid outside Stripe", bank reference, copyable transfer id, failure and reversal in words; Load more). The Total card is gone. Dashboard: terms banner linking to `/balance?terms=open`, which opens the dialog.
- Not in P4: a "new terms to accept" notification (PO-T24): new versions only come by migration (PO-T19), so it comes with a terms editor. `GET seller/v1/balance` (old summary) is no longer used by the seller app and is left in place.
- Tests: API HTTP `seller-own-payouts.controller.http.test.ts` (3: marketplace session only, cursor and limit checks, accept body); API integration `seller-own-payouts.integration.test.ts` (4, scratch DB: reasons, reserve and hold shown only when active, bank wait end, terms version check and idempotent accept, own list only with cursor isolation, open failure, 403 without a seller); seller `payout-views.test.tsx` (6: cards and next payout, every reason, terms banner → dialog with one request on double click, 409 new version, Payouts tab with Load more, offline and recovery) and the updated `balance-view.test.tsx`.

### P3 as built (2026-12-07, built by Claude)

- Migration `20261220100000_payouts_p3` (expand-only): `payout_run.skipped_detail` JSONB. `finishRun` stores `[{ sellerId, payableMinor, reasons }]` for sellers skipped with a reason (below $10 is not a skip and is not listed); `skipped` is its length. Runs from before P3 have `null` and the run page says the reasons were not saved.
- API `admin/v1/payments/payouts` (`PayoutsAdminController`, `PayoutsAdminService`; class-level `payout:read`): `GET overview` (pause state, next run time, `can: { manage, pause }` for the page, since the admin session carries roles only), `GET runs` (cursor = week), `GET runs/:week` (rows + skipped sellers with names), `POST runs/:week/retry` (202, `payout:manage`: 409 `PAYOUT_NOTHING_TO_RETRY` when the week has no open row; else enqueues `payout-run` job `{ week, retryOnly: true }` with job id `retry_{week}`, audited `payout.retry_requested`), `GET list` (seller, status, method, from, to; cursor), `POST pause` / `POST resume` (`payout:pause`), `GET sellers/:id`, `POST sellers/:id/hold` and `release-hold`, `PUT sellers/:id/reserve`, `POST sellers/:id/outside` (201; 422 `PAYOUT_AMOUNT_TOO_HIGH` with the current payable).
- Edit guard: `expectedUpdatedAt` = `seller_payout_setting.updated_at` (`null` when there is no row) or `payout_control.updated_at`; stale → 409. Seller actions run in one transaction under the seller's payout advisory lock, write the audit row and a seller outbox event `seller.payout_changed` (`kind` held / hold_released / reserve_changed / outside_recorded). Doing the same thing twice (hold when held, pause when paused) is a 409, not a second event. An outside payment is a `seller_payout` row (method `outside_stripe`, status `sent`, no week, key `outside:{id}`) plus `payoutOutsideJournal`, and moves the setting's `updated_at` so a second tab is stopped.
- Workers: the domain-events worker turns `seller.payout_changed` into `notification-dispatch` jobs (`buildSellerPayoutDispatchJobs`): `seller.payout_held` and `seller.payout_reserve_changed` (bell + locked email), `seller.payout_hold_released` and `seller.payout_outside_recorded` (bell + email). The `payout-run` worker reads `{ week, retryOnly }` from the job (retry = `retryFailedPayouts` for that week). Payout admin bells moved to `queue:payouts`.
- Admin UI: `Payments → Payouts` (`features/payouts/`, nav for Admin and Super Admin; the page returns 404 for other roles). Runs tab (status, paid, total, skipped, failed; Load more) → run dialog (rows with copyable transfer id and Stripe link, failure in words, skipped sellers with every reason in words, Refresh, "Retry failed" when the run has failed rows and the user may manage). Payouts tab: status, method, from/to filters, `?seller=` chip with "Show all sellers", Load more. Super Admin: "Pause all payouts" / "Resume payouts" with a required reason; a banner shows who paused, when and why. Seller window: "Payouts" section (hidden on 403) with payable, available, reserve, owed (since), open payouts, next reserve release, terms, reasons, last 5 payouts, link to all payouts, and the Hold / Release, Set reserve, Record payment outside Stripe dialog (browser checks match the API; 409 reloads and says so; 422 reloads and shows the new limit).
- PO-T27: admin `/ledger` names a payout journal by its transfer (`Payout tr_…`) or `Paid outside Stripe (<reference>)`.
- Seller bell: the four new items, opening `/balance`; preference labels for the new events.
- Tests: API HTTP `payouts-admin.controller.http.test.ts` (5: roles per route, 422 bodies, bad week / seller id 404); API integration `payouts-admin.integration.test.ts` (5, scratch DB: hold / release with audit, outbox and 409s, reserve on and off, outside payment limit and journal once, pause / resume, run detail names + retry); realtime ticket test (Admin gets `payouts`, Service Admin does not); payments `run.integration.test.ts` checks `skipped_detail`; workers `seller-payout-dispatch.test.ts` (5) and bell room/link in `payout-run.test.ts`; admin `payouts-view.test.tsx` (4) and `seller-payouts-section.test.tsx` (5).

### P2 as built (2026-12-07, built by Claude)

- `packages/payments/src/payouts/run.ts`: `runPayoutWeek` (claim the week, pause check, read the platform USD balance once, retry open rows, then every seller with a `seller_available` account) and `retryFailedPayouts` (one week's open rows only). Per seller, one transaction under `pg_advisory_xact_lock(hashtext('payout:' || seller))`: re-check eligibility, write the `pending` row (key `payout:{id}`), post the owed offset and refresh `owed_since`; then `transfers.create` with `transfer_group` = row id and metadata `sellerPayoutId`; then the transfer journal + `sent` in one transaction. Stripe error → `failed` with the error code only. A `pending` or `failed` row is first looked up at Stripe by `transfer_group`, so a crash after Stripe never pays twice even after Stripe's 24 h idempotency window. Money in open rows is taken off available in `loadSellerPayoutState`, so it is never promised twice. Transactions 30 s / 5 s.
- `PayoutGateway` (balance, create transfer, find by group) is implemented by `StripePaymentProvider` (`platformAvailableMinor`, `createTransfer`, `findTransferByGroup`, `retrieveTransfer`); `StripeClient.transfers.list` added. Tests use a fake gateway (PO-T33).
- Webhooks (`stripe-events` worker): `transfer.reversed` → one `payout_transfer_reversal` journal per Stripe reversal id (ref = `stripeRefUuid(trr_…)`, the Stripe id in the description), row `reversed` when all of it is; a transfer that is not a payout is marked processed with a note. `account.external_account.created|updated` → `bank_changed_at`. `payout.failed` → `seller.bank_payout_failed`.
- Reconciliation: pure `reconcilePayoutDay` (`transfer` ↔ rows, `transfer_refund` ↔ reversal journals, `topup` → `stripe_topup` journal once) inside `stripe-reconcile`; our transfers missing at Stripe are looked up once (midnight edge) before becoming an issue.
- Job `payout-run` (Monday 03:00 UTC + start-up catch-up) and CLI `payout:run [--week=YYYY-MM-DD] [--retry-failed]` (refuses non-test keys, non-Mondays, future weeks).
- Notifications: `seller.payout_sent`, `seller.bank_payout_failed` (contracts catalog + templates; bell items open `/balance`); `notificationPayloadSchema` order fields optional. Admin bell kind `payment.payout_alert` with its label.
- Tests: payments unit 149 (week math, `stripeRefUuid`, payout matcher, provider calls); payments integration `run.integration.test.ts` (10, fake gateway: pays once per week, owed offset first, owed > 30 days, below minimum / terms / not ready, pause and resume, low balance then retry with the same key, Stripe error then retry next week, crash repair by transfer group, reversals, bank change and top-up); workers `payout-run.test.ts` (notifications, bells, CLI arguments), `payout-events.integration.test.ts` (4), `payout-reconcile.integration.test.ts` (1); seller bell test for payout items. Mutation proofs in `tmp/payouts/p2/mutations.txt`: done week claimed again, new idempotency key on retry, pause ignored, no owed offset, open rows not taken off, no transfer-group lookup, balance not checked, unstable reversal ref: each caught.
- Not in P2: a "payout failed" notice to the seller for our own transfer failures (shown on `/balance` in P4); admin screens (P3).

### P1 as built (2026-12-07, built by Claude)

- Migration `20261219100000_payouts_p1` (expand-only): 7 `LedgerJournalType` values; tables `payout_control` (row 1 inserted, check `id = 1`), `seller_payout_setting` (checks: percent 0–50, days 1–180, days needed when percent > 0), `reserve_hold`, `payout_run`, `seller_payout`, `payout_terms` (version 1 draft inserted by the migration, so every database has it; PO-T19 later versions by new migration) and `payout_terms_acceptance`. Prisma models of the same names.
- `packages/payments`: account `ledgerAccounts.sellerReserve`; builders `reserveHoldJournal`, `reserveReleaseJournal`, `owedOffsetJournal`, `payoutTransferJournal`, `payoutTransferReversalJournal` (ref `payout_reversal`, the Stripe reversal), `payoutOutsideJournal`, `stripeTopupJournal` (all refuse amounts ≤ 0); `payouts/eligibility.ts` (`payoutEligibility`, pure), `payouts/balances.ts` (`sellerPayoutBalances`: escrow, available, reserve, owed, payable), `payouts/reserve.ts` (`reserveAmount`, `holdReserveOnRelease`, `releaseReserveHold` with a row lock), `payouts/owed.ts` (`refreshOwedSince`: raw SQL so the admin edit guard `updated_at` does not move; oldest date kept).
- `packages/contracts/src/payouts.ts`: limits (`PAYOUT_MINIMUM_MINOR` 1000, `PAYOUT_OWED_OVERDUE_DAYS` 30, `PAYOUT_BANK_CHANGE_HOLD_HOURS` 72, reserve 0–50 % / 1–180 days), `PAYOUT_INELIGIBLE_REASONS`, method/status enums, `payoutReserveInputSchema` (for P3), `sellerPayoutBalancesSchema`, `payoutTermsSchema`. `LEDGER_JOURNAL_TYPES` has the 7 new types.
- Workers: escrow release calls `holdReserveOnRelease` in the release transaction, only when the release journal was created now; lost chargeback on released money calls `refreshOwedSince`; new hourly job `payout-reserve-release` (minute 15, `sweepReserveRelease`, one transaction per slice).
- Permissions `payout:read`, `payout:manage` (Admin, Super Admin), `payout:pause` (Super Admin). Labels: 7 journal types in admin `ledger.json` and seller `common.json`; admin ledger shows `Reserve: <seller>` and ref labels for `reserve_hold`, `seller_payout`, `payout_reversal`, `stripe_topup`.
- Not in P1: the seller balance API and page still show pending and available only (reserve and owed come with P4).
- Tests: `payouts.test.ts` (28 unit: each journal's accounts and balance, rounding, every eligibility reason alone, boundaries, order), `payouts.integration.test.ts` (8, scratch DB: hold and release, parallel release posts once, no hold without a setting / at 0 % / rounding to 0, DB checks, owed_since kept and cleared, idempotent payout journal, one transfer per seller per week, terms and control rows), escrow release unit test checks the reserve hook. Mutation proofs (evidence `tmp/payouts/p1/mutations.txt`): rounding up, no row lock, owed_since overwritten, owed not subtracted, `<=` minimum: each caught by a test.

### P0 as built (2026-12-07, built by Claude)

- `StripeClient` (`packages/payments/src/provider/stripe-client.ts`) gained optional `transfers.create / retrieve / createReversal`, `balance.retrieve(options?)` (platform, or a connected account with `{ stripeAccount }`), `balanceTransactions.retrieve`, `accounts.retrievePlatform`. Unit test `stripe-client.test.ts` checks each call reaches the SDK with the same params and options.
- Probe logic `src/scripts/payout-probe.ts` (`runPayoutProbe`, arguments parsed with Zod; `zod@3.24.1` added to `@shopnetic/payments`), entry `src/scripts/stripe-payout-probe.ts`, script `stripe:payout-probe` (README section "Opt-in Stripe scripts"). The charge uses `allowed_payment_method_types: ['card']` like the S1 provider. Stripe errors are printed as the API error type (`rawType`) and code only.
- Tests `payout-probe.test.ts` (16, fake client, no network): input and key refusals before any call, step order with amounts and idempotency keys, US-account guard (exit 2, no transfer), non-US and over-balance refusals reported, unexpected over-balance success fully reversed, key never printed. Mutation proofs: no US guard → the two guard tests fail (`expected +0 to be 2`); a new idempotency key on the replay → the step-order test fails and the output says `same_transfer=no`. Payments unit tests 109 / 109.
- Probe run on review 2026-12-07 (results in section 3.1). After the first run, the probe waits up to 15 s for the charge's balance transaction and explains a platform balance below the transfer (two more tests, 18 in the file). seller@ was set up to Ready for it (company details, test values).

## 5. UI Tests Specification

Use review's Stripe sandbox and Stripe test data only. Sellers: one US seller Stripe Ready (Express test onboarding), one GB seller Ready, one US seller not set up.

### Group A — Seller balance and terms (P1, P4)

- A1 Seller `/balance` shows Pending, Available, Reserve (only when set) and Owed (only when > 0); numbers match admin `/ledger` for that seller.
- A2 Terms not accepted → banner on `/balance` and dashboard; dialog with the text and version; Accept with the box unticked is disabled; Accept → banner gone, the reason `terms_not_accepted` gone; double click sends one request.
- A3 "Next payout" line: US Ready seller with ≥ $10 → date and amount; below $10 → "Less than $10.00 — it waits for the next payout"; not set up → "Finish Stripe setup to get paid"; GB Ready seller → date and amount like a US seller; held → "Payouts are on hold: <reason>".
- A4 Tab "Payouts" on `/balance`: the seller's own payouts only, newest first, with status, method, week or "Paid outside Stripe", bank reference, copyable transfer id; a failed one says it is sent with the next payout; Load more past 20.
- A5 Terms changed while the dialog is open (new version added on review) → Accept shows "The terms changed while you were reading" with the new text and the box unticked. Dashboard banner "Read the terms" opens `/balance` with the dialog open.

### Group B — Weekly run (P2)

- B1 Manual run on review (`pnpm --filter @shopnetic/workers payout:run --week=<monday>` or the job): the US Ready seller gets one transfer in Stripe (amount = payable), the row is `sent`, `/ledger` shows the transfer journal, seller bell + email "payout sent".
- B2 Running the same week again → nothing new in Stripe or the ledger.
- B3 Owed $5 → transfer is payable − 5 and an owed offset journal; owed > 30 days → no transfer, reason `owed_overdue`, admin bell.
- B4 Platform Stripe balance too low → sellers that do not fit are skipped with "Platform balance low", admin bell; after a top-up "Retry failed" pays them and reconciliation posts the top-up journal once.
- B5 Reserve 10 % / 30 days → the next escrow release puts 10 % (rounded down) into Reserve with a release date; after the date the reserve-release job moves it to Available.
- B6 Bank changed in the seller's Express dashboard → reason "Bank details changed recently" for 72 h.
- B7 Transfer reversed in the Stripe dashboard → reversal journal, row `reversed`, Available back up.

### Group C — Admin (P3)

- C1 `Payments → Payouts` Runs and Payouts tabs, run detail with copyable transfer ids and reasons in words, filters, Load more.
- C2 Seller window: Hold with a reason → reason shown to the seller and in the audit log; Release; reserve set and turned off with 0 %; "Record payment outside Stripe" with amount above payable → "Amount is more than the seller can be paid ($X)"; valid → row method "Outside Stripe" with the reference, ledger journal, seller bell.
- C3 Super Admin "Pause all payouts" with a reason → banner on the page, the run stores `paused` and sends nothing; Resume. Admin (not Super Admin) does not see the switch. Service Admin does not see Payouts.
- C4 Two tabs: change the reserve in tab 1, then in tab 2 → "This seller was changed by someone else…" and the newest values.

### Group D — Statements (P5)

- D1 After the monthly job (or `seller:statements --month=YYYY-MM` on review), `/balance` → Statements lists the month; PDF and CSV download; opening + entries = closing for each balance; dates say UTC.
- D2 A seller cannot open another seller's statement (403); admin can from the seller window.

### Group E — Loading, Error & Network Resiliency

- E1 Slow API → skeletons on `/balance`, Payouts tabs and the seller window; actions show a spinner and send once.
- E2 500 → localized error with Try again; 409 on hold/reserve/outside payment → newest state shown; 403 → "You may not manage payouts."
- E3 Offline → "You are offline. Reconnect and try again." on every new screen and action; statement download offline shows the same.
- E4 390 px: balance cards, reasons, payout rows and the terms dialog fit with no sideways scroll.

## Changelog

- 2026-12-08 — Manual tests for payouts added to `Manual_UI_tests.txt` section 15 (T330–T343); `07` Payouts context now lists the built tables; `05` statements row and AGENTS.md roadmap line updated.
- 2026-12-08 — P5 on review (seller@, fx-seller-001 and admin@, seed test accounts): migration applied by the refresh; `seller:statements --month=2026-11` wrote 1 statement (seller@, 34 entries; the other sellers had no November activity). D1 pass (Statements tab lists November 2026 with PDF and CSV; links last 60 s and are named `shopnetic-statement-2026-11.pdf|csv`; files served as attachments, PDF 2 pages with page numbers; opening + change = closing for all four balances and the $250.10 escrow closing matches the ledger; dates say UTC). D2 pass (fx-seller-001 → 403 and an empty list; a changed or expired link → 403; admin window "Monthly statements" lists the month and both links work; wrong seller id or unknown statement → 404). E-tests: admin with `x-debug-*` headers added in the page (skeleton under delay, list 500 → message + Try again, offline message, recovery, download 500 → "Could not open the file", double click sent 1 request); seller simulated in the page (same results). Small: the seller Statements tab shows "Could not load your balance." when the list fails (shared balance message). Links use the API's public URL from review's env (LAN address), same as KYC. Evidence `tmp/payouts/p5/review/`.
- 2026-12-07 — P5 built by Claude ("P5 as built" in section 4); PO-T32 note: wording shared through `@shopnetic/i18n`.
- 2026-12-07 — P4 on review (seller@ and fx-seller-001, a seed test seller): A1 pass (cards; Reserve and You owe hidden when not set), A2 pass (dashboard banner → `/balance?terms=open` opens the dialog, Accept disabled until ticked, double click sent 1 request, one acceptance row, banners and reason gone), A3 pass (bank wait date and below-$10 reasons; Stripe not set up and nothing to pay), A4 pass (3 payouts incl. paid outside Stripe with bank reference, copyable transfer ids; Load more not seen, too few rows), A5 pass (fx-seller-002 ticked version 1, terms version 2 added on review, Accept → "The terms changed while you were reading", version 2 text, box unticked, no acceptance saved; version 2 deleted from review afterwards). E1–E4 pass, simulated in the page because the seller BFF does not forward `x-debug-*` headers (skeletons under delay, 500 → "Could not load your balance" + Try again, offline message and recovery, no sideways scroll at 390 px). Found: "Monday Monday" in the next payout line (fixed after review, not committed yet); the terms text is Markdown shown raw (fixed after review: small Markdown subset rendered as React elements, `apps/seller/src/features/balance/terms-text.tsx`, not committed yet). Evidence `tmp/payouts/p4/review/`.
- 2026-12-07 — P4 built by Claude ("P4 as built" in section 4). PO-T24: the "new terms to accept" notification waits for a terms editor.
- 2026-12-07 — P3 on review (admin@ = Admin): C1 (runs, run detail with copyable transfer id + Stripe link, pre-P3 runs say reasons not saved; Payouts tab seller and method filters), C2 (hold with reason, release, reserve set, turned off with 0 %, outside payment above payable blocked with the limit, $1.00 valid → one row, one `payout_outside` journal, ledger label; 4 audit rows, 4 outbox events, 4 seller bells + 4 emails; double clicks sent once) and C4 (stale reserve save → 409, newest values shown, only one `reserve_set`) pass. C3 passed: Admin sees no pause switch; Service Admin gets 404 page / 403 API / no nav item; with a temporary Super Admin grant on admin@ (owner-approved, removed after) Pause with a reason shows the banner (who, when, why), Resume clears it, one `payout.paused` + one `payout.resumed` audit row (double click sent once). A run while paused is covered by the P2 integration test (no unclaimed past week on review). E1–E3 with `x-debug-*` headers added in the page: skeleton, localized 500 with Try again, offline message, recovery; E4 Payouts page at 390 px has no sideways scroll (iframe, the window could not be resized). Fix: the seller-window dialog now clears its error when a field is edited. Open (small): seller chip shows the raw id when the list fails to load; Payouts tab filters reset on a tab switch; Load more not seen (too few rows). Evidence `tmp/payouts/p3/review/`.
- 2026-12-07 — P3 built by Claude ("P3 as built" in section 4). PO-T25: the run page shows skip reasons saved by the run (`payout_run.skipped_detail`); permission is `payout:pause` (P1 name). PO-T24: payout admin bells moved to `queue:payouts`. Added audit `payout.retry_requested`.
- 2026-12-07 — P2 on review: B4 (balance too low → failed row, retry after funding pays it with the same key), B1 (one $188.94 transfer to seller@, journal, bell + email, bell opens `/balance`) and B2 (re-runs send nothing) pass; the start-up catch-up ran this week's run on restart (nobody eligible). Fix: `payout:run` CLI now exits (it left the queue's Redis connection open). Later the same day B3 (owed $3.00 offset first, then $12.29 sent; owed > 30 days skipped with two admin bells), B5 (10 % reserve held at release, released when due; sweepers run with a shifted clock), B6 (bank change → skipped `bank_changed_recently`; `payout.failed` → seller bell + email) and B7 (real $5.00 Stripe reversal → one journal back to available, replay writes nothing, row stays `sent`) passed. Stripe events reached review by forwarding them signed with review's webhook secret (B6 events were made by hand: Stripe sends them only for real bank details).
- 2026-12-07 — P2 built by Claude ("P2 as built" in section 4). PO-T13: balance-low sellers get a `failed` row (retryable), ordering by last payout. PO-T24: P2 sends payout sent + bank payout failed; admin bells in the existing room.
- 2026-12-07 — P1 built by Claude ("P1 as built" in section 4). PO-T3: the reserve is a separate `reserve_hold` journal after the release journal. PO-T18: `reserve_hold` keys on sub_order_id; no journal_id columns (journals found by ref). PO-T20: `payout:pause` instead of `payout:pause_all`.
- 2026-12-07 — P0 probe run on review: PO-D1 holds; transfer to a GB account worked in test mode, so the owner changed PO-D2 to pay every Ready seller (live-mode cross-border check moved to launch work); PO-T10 drops `country_not_supported`; PO-T23 uses `transfer_refund`.
- 2026-12-07 — P0 built by Claude (payout probe script, StripeClient transfer/balance members, tests); "Probe results" table added to section 3.1, to be filled after the review run.
- 2026-12-07 — Created: owner decisions PO-D1–PO-D12, technical design PO-T1–PO-T34, batches P0–P5, UI Tests Specification.
