# 44 — Stripe payments (test mode first)

Status: PLANNED (decisions taken 2026-12-02, build by agy in batches S1–S5, Claude verifies each on review)
Related: `13-payments-and-payouts.md` (background), `42-order-lifecycle.md` (section 4 ledger, section 5 safety rules — still the rules), `12-cart-checkout-orders.md` (checkout), `43-buyer-and-seller-management.md` (anonymize), `31-background-jobs-and-queues.md`, `15-realtime-and-notifications.md`

Shorthand in this file: **SP-D** = owner decision, **SP-T** = technical decision taken by Claude, **S1…S5** = build batches, **PI** = Stripe PaymentIntent, **PM** = Stripe PaymentMethod, "hold" = an authorized, not yet captured PI, "parcel" = a sub-order.

## 0. Owner decisions (2026-12-02)

| # | Decision |
| --- | --- |
| SP-D1 | **One hold per parcel** (keeps the built design): the buyer enters the card once; the server places one Stripe hold (PI, manual capture) per parcel at placement; the parcel is charged at pickup; a cancelled parcel's hold is released. Fees are paid only on money actually taken. Worked example in section 2. |
| SP-D2 | **Hold expiry stays as built**: Stripe card holds last 7 days; staff get the reminder 48 h before; a parcel not picked up in time is cancelled and the buyer told (`42`, order-deadline sweeper). No re-hold. |
| SP-D3 | **Saved cards, opt-in**: a "Save this card" box at checkout; saved cards listed at checkout and on the account page with Remove. |
| SP-D4 | **Cards only** in the payment form (Stripe Payment Element limited to cards; no wallets, no Link). |
| SP-D5 | **Stripe Connect Express onboarding for sellers in this phase** (no transfers or payouts yet; those come with the payouts phase). **Decision N1 = option (a) (2026-12-03):** every Connect Express account requests both `card_payments` and `transfers` (one flow for US and non-US sellers, since Stripe refuses `transfers` alone without `recipient` ToS and refuses `recipient` for US platforms in GB/DE/FR/NL/JP/AU/CA/US). What this means for the payouts phase (not S5; S5 is reconciliation): non-US sellers need charges made on behalf of the seller (`on_behalf_of` + `transfer_data.destination`), settlement in the seller's country/currency, seller's statement descriptor, Stripe fees and FX by seller country, refunds/chargebacks on the seller account, and tax per seller country; the payouts phase must start with a test-mode probe of that charge flow per parcel (it changes the checkout holds built in S1). |
| SP-D6 | Seller onboarding is **needed before payouts only**: sellers keep selling; the seller portal shows the status and a "Set up payouts with Stripe" button; admin sees the status. |
| SP-D7 | **Card fee recorded per charge**: the real Stripe fee is posted when the money is taken; the platform pays it. |
| SP-D8 | **Chargebacks: record + alert + hold**: store the dispute, show it on the admin parcel page and in the bell, keep that parcel's money in escrow while open. Answering is done in the Stripe dashboard. |
| SP-D9 | **Lost chargeback paid by the seller if not yet paid out**: while the parcel's money is in escrow it comes from that seller's escrow like a refund (commission reversed); if the seller was already released, the platform pays now and the amount is recorded as owed by the seller, recovered in the payouts phase. |
| SP-D10 | **Dispute fee ($15) paid by the platform.** |
| SP-D11 | **Webhooks on review through the Stripe CLI** (`stripe listen … --forward-to …`); no public URL. |
| SP-D12 | **Daily reconciliation in this phase**: nightly job compares Stripe with our records; mismatches listed for admin. |
| SP-D13 | **Test mode only** in this phase: live keys are refused. The owner puts the keys into the `.env` files; agents never type or print keys. |

## 1. What exists (do not rebuild)

- `packages/payments`: `PaymentProvider` interface (`provider/provider.ts`: authorize, capture, refund, void), `FakePaymentProvider`, operations `capture.ts`, `void.ts`, `refund.ts`, `settle.ts`, `pickup.ts`, `cash.ts` with idempotency keys, retries and the ledger (`ledger/*`, schema `ledger`, double-entry, DB-enforced balance). Tables `payment.authorization`, `payment.capture`, `payment.refund` (column `provider` already exists, enum `fake | stripe`).
- Checkout (`apps/api/src/checkout/checkout.service.ts`, step 6): authorize per parcel before the placement transaction, void earlier holds on a decline, 402 `PAYMENT_DECLINED`.
- Capture at pickup (`requestPickup` → `requestCapture`), void on cancel, refund on failed delivery / refusal, escrow release 7 days after delivery (`apps/workers/src/orders/escrow-release-sweeper.ts`), hold-expiry reminder and cancel (`order-deadline-sweeper.ts`).
- `PAYMENT_PROVIDER` env (`fake | stripe`) in api and workers; production refuses `fake`. `createPaymentProvider('stripe')` throws today.
- Storefront payment step (`apps/storefront/src/features/checkout/components/step-payment.tsx`) offers fake test cards (`pm_card_visa`, `pm_card_chargeDeclined`, `pm_card_insufficientFunds`) and COD.

## 2. Worked example (SP-D1)

Order: Seller A tee $19.99 + $4.99 shipping + $2.06 tax = **$27.04**; Seller B shoes $129.99, free shipping, $10.72 tax = **$140.71**; total $167.75. A is picked up on day 2, B is cancelled on day 3.

| When | Stripe | Ledger |
| --- | --- | --- |
| Checkout | PI A $27.04 and PI B $140.71, both `requires_capture` (two pending holds on the card) | nothing |
| Day 2, A picked up | capture PI A $27.04; Stripe fee $1.08 (2.9% + 30¢ shown as an example; the real fee is read from Stripe) | sale + commission journals as today; **card fee** Dr `card_fee_expense` 1.08 / Cr `gateway_clearing` 1.08 |
| Day 3, B cancelled | cancel PI B (hold released, no fee) | nothing |

## 3. Technical design (SP-T, taken by Claude)

### 3.1 Packages, keys, env (SP-T1 – SP-T4)

- SP-T1 Packages, exact versions: `stripe@23.1.0` (server: `packages/payments`, api, workers), `@stripe/stripe-js@10.3.0` and `@stripe/react-stripe-js@7.1.0` (storefront). Pin the API version in code (`apiVersion` = the version bundled with 23.1.0) so a dashboard change does not change behaviour.
- SP-T2 Env (validated with Zod, documented in each `.env.example` with placeholders only):
  - api + workers: `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY` (must start with `sk_test_` or `rk_test_`; `sk_live_`/`rk_live_` → boot error "live keys are not allowed in this phase").
  - api: `STRIPE_WEBHOOK_SECRET` (`whsec_…`, printed by `stripe listen`), `STRIPE_CONNECT_WEBHOOK_SECRET` (same value when one `stripe listen` forwards both; see 3.7).
  - storefront: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (`pk_test_` only).
  - Required only when `PAYMENT_PROVIDER=stripe`; `fake` stays the default for dev, tests and CI.
- SP-T3 Never log keys, client secrets, full PM ids with card data, or webhook payload bodies; log PI/charge ids and event ids only (CODING-RULES O5).
- SP-T4 One thin wrapper `packages/payments/src/provider/stripe-client.ts` exposes only the Stripe calls we use (typed with the SDK types), so unit tests replace it with a fake object. No `any`, no casts.

### 3.2 Provider per authorization (SP-T5)

- Each `payment.authorization` row already stores `provider`. Capture, void and refund use **the provider that made the hold** (`providerFor(row.provider)`), not the env value. Old fake orders on dev/review keep working after switching to Stripe; production still refuses fake.
- `createPaymentProvider` returns a registry `{ fake?, stripe? }`; workers and api build the same registry.

### 3.3 Interface changes (SP-T6)

- `AuthorizeParams` gains `customerRef: string | null` (Stripe Customer, see 3.5) and keeps `paymentMethodRef` (a `pm_…` id from the browser or a saved card).
- `AuthorizeResult` gains `{ status: 'requires_action'; providerRef; clientSecret }` (3-D Secure).
- New `getAuthorization(providerRef): Promise<AuthorizeResult>` (re-reads a PI after the browser finished 3-D Secure).
- Capture `OperationResult` succeeded gains `feeMinor: bigint | null` (null when Stripe has not settled the balance transaction yet) and `chargeRef` (the `ch_…` id; refunds use it).
- Fake provider: `pm_card_authenticationRequired` → `requires_action` with a ref prefixed `fake_auth_3ds_`; `getAuthorization` of that ref → `authorized` (stateless, like today's prefixes). Fake fee = null.

### 3.4 Checkout with Stripe holds and 3-D Secure (SP-T7 – SP-T12)

- SP-T7 Browser: Stripe Payment Element in `paymentMethodCreation: 'manual'` mode, `paymentMethodTypes: ['card']`, `wallets: { applePay: 'never', googlePay: 'never' }`, Link off. On "Place order" the browser calls `stripe.createPaymentMethod({ elements })` (or uses a chosen saved card) and posts `paymentMethodRef = pm_…`, `saveCard: boolean` to the existing place route. Card data never reaches our servers (SAQ-A).
- SP-T8 A PM not attached to a Customer can be used for one PI only, so every card checkout uses a Stripe Customer (3.5): the server attaches the PM to the buyer's Customer before creating the holds. When `saveCard` is false the PM is detached again after the order is placed (holds stay valid; capture does not need the PM attached).
- SP-T9 New table `payment.checkout_authorization` (session_id, seller_id, provider, provider_ref, amount_minor, payment_method_ref, status `pending|requires_action|authorized|declined|cancelled|used`, created_at, updated_at; unique (session_id, seller_id)). Holds are created **before** the placement transaction (as today) and recorded here, so a retry after 3-D Secure finds them.
- SP-T10 Place flow per parcel: existing row with the same amount and PM → `getAuthorization`; else (none, or amount/PM changed → cancel the old PI first) create the PI: `amount`, `currency: 'usd'`, `capture_method: 'manual'`, `customer`, `payment_method`, `confirm: true`, `payment_method_types: ['card']`, `metadata: { checkoutSessionId, sellerId, accountId }`, Stripe idempotency key `${placeIdempotencyKey}:${sellerId}:${amount}`.
  - all `authorized` (`requires_capture`) → placement transaction as today; `payment.authorization` rows get `provider='stripe'`, `providerRef = pi_…`, `authExpiresAt` = the charge's `payment_method_details.card.capture_before` (fallback created + 7 days); checkout rows → `used`.
  - any `declined` (`requires_payment_method` / card error) → cancel every other hold of this session, release stock holds, 402 `PAYMENT_DECLINED` with the decline code (as today).
  - any `requires_action` (and none declined) → **402 `PAYMENT_ACTION_REQUIRED`** with `extra.actions: [{ sellerId, clientSecret }]`. Stock holds stay. The browser runs `stripe.handleNextAction({ clientSecret })` for each, one after the other, then posts place again with the **same** idempotency key. A failed or closed 3-D Secure → the browser shows the decline message and the buyer can try another card (the next place call cancels the old holds via SP-T10).
- SP-T11 Abandoned holds: when a checkout session's stock hold expires or the session is abandoned, the checkout-hold sweeper cancels its `checkout_authorization` rows not `used` (void with retry, as the void operation does).
- SP-T12 Storefront texts (next-intl): with more than one parcel, under the card form: "You'll see one pending hold per seller. Each is charged when that seller's parcel leaves." Errors: decline codes map to the existing decline messages; `PAYMENT_ACTION_REQUIRED` handled silently by the 3-D Secure loop; a 3-D Secure failure → "Your bank did not confirm the payment. Try again or use another card."; offline → existing offline copy. The fake test-card picker stays when the session says `paymentProvider: 'fake'` (new field on the checkout session view).

### 3.5 Stripe Customer and saved cards (SP-T13 – SP-T16)

- SP-T13 Table `payment.stripe_customer` (account_id PK, customer_ref unique, created_at). Created on the buyer's first card checkout (`customers.create` with `metadata.accountId` and the account email; idempotency key `customer:${accountId}`).
- SP-T14 Table `payment.saved_card` (id, account_id, provider_pm_ref unique, brand, last4, exp_month, exp_year, created_at). At most 5 per buyer (a 6th save → oldest is not removed; the box is hidden with "You can save up to 5 cards. Remove one on your account page."). Saving happens only after the order is placed.
- SP-T15 UI: checkout shows saved cards as radio options above "Use a new card"; an expired saved card is shown disabled with "Expired". Account page section "Payment methods": list with Remove (soft confirm in a dialog; `paymentMethods.detach` then delete the row; if Stripe says the PM is already gone, delete the row anyway). Endpoints under `payments/v1/me/cards` (list, delete) with the buyer guard (BUYER_BLOCKED rules from `43` apply to adding cards, not removing).
- SP-T16 Anonymize (`clearBuyerData`, `43` BM3a/BM3b): delete the buyer's `saved_card` rows and move the `stripe_customer` row to `payment.stripe_customer_cleanup` (customer_ref, created_at, done_at). A worker job (S2, every 15 min) deletes those Customers at Stripe (`customers.del`, 404 = done) and sets `done_at`. No Stripe call inside the anonymize transaction.

### 3.6 Capture, void, refund with Stripe (SP-T17 – SP-T19)

- SP-T17 capture: `paymentIntents.capture(pi, { amount_to_capture }, { idempotencyKey })` with `expand: ['latest_charge.balance_transaction']`. Result `chargeRef = latest_charge.id`, `feeMinor = balance_transaction.fee` when present. void: `paymentIntents.cancel`. refund: `refunds.create({ charge: chargeRef, amount }, { idempotencyKey })`; a refund that later fails at Stripe arrives by webhook (3.7) and becomes a reconciliation issue.
- SP-T18 Error mapping: `StripeCardError` and `StripeInvalidRequestError` with a final meaning (e.g. PI already canceled, amount too large) → `failed` with Stripe's `code`/`decline_code`; connection errors, `StripeAPIError` 5xx, rate limits, timeouts → **throw** (the operation retries with the same key, as the interface requires). A capture after Stripe already auto-cancelled the hold → `failed` `authorization_expired`.
- SP-T19 Card fee journal (SP-D7): new expense account `card_fee_expense`; journal type `card_fee` (ref = capture id): Dr `card_fee_expense` / Cr `gateway_clearing`, posted in the same transaction as the sale journals when `feeMinor` is known; when null, the webhook (`charge.updated` / balance transaction available) or reconciliation posts it later (same journal identity, so never twice). Refunds do not return Stripe's fee: no fee journal on refund. Write the account and the journal row into `42` section 4.

### 3.7 Webhooks (SP-T20 – SP-T22)

- SP-T20 Endpoint `POST /payments/v1/stripe/webhook` (api, no auth guard, no rate limit, raw body for the signature): verify with `stripe.webhooks.constructEvent`; bad signature → 400 and a warn log; store the event in `payment.provider_event` (event_ref unique, type, account_ref (Connect), livemode, received_at, processed_at, error, attempts) — a duplicate id answers 200 and does nothing; enqueue BullMQ `stripe-events` (job id = event id); answer 200 at once. `livemode: true` events are refused (SP-D13).
- SP-T21 Workers process `stripe-events` idempotently and out-of-order safe (re-read the object from Stripe when the state matters): `charge.updated` / `charge.captured` (fee backfill, SP-T19), `charge.refunded` and `refund.updated` / `refund.failed` (failed refund → reconciliation issue + admin bell), `payment_intent.canceled` (hold cancelled at Stripe: if our authorization is still `authorized` mark it `expired` and let the deadline sweeper cancel the parcel as for an expired hold), `charge.dispute.*` (3.8), `account.updated` (Connect, 3.9). Unknown types: stored and marked processed (no error).
- SP-T22 Review stack: the owner runs `stripe listen --forward-to localhost:4010/payments/v1/stripe/webhook --forward-connect-to localhost:4010/payments/v1/stripe/webhook` and copies the printed `whsec_…` into `apps/api/.env` as both webhook secrets. Write this in `apps/api/README.md` and `.env.example`.

### 3.8 Chargebacks (SP-D8 – SP-D10; SP-T23 – SP-T26)

- SP-T23 Table `payment.chargeback` (id, dispute_ref unique, sub_order_id, capture_id, amount_minor, fee_minor, reason, status (Stripe's dispute status), evidence_due_by, opened_at, closed_at, outcome `won|lost|null`, created_at, updated_at). Name is "chargeback" everywhere so it is not confused with buyer–seller disputes (`35`).
- SP-T24 Ledger (new accounts `chargeback_hold` (asset: money Stripe holds for the dispute), `dispute_fee_expense` (expense), `seller_receivable:{seller}` (asset: owed by the seller)):
  - opened (Stripe withdraws amount + fee): Dr `chargeback_hold` amount, Dr `dispute_fee_expense` fee / Cr `gateway_clearing` amount + fee.
  - won: Dr `gateway_clearing` (amount Stripe returned, from the dispute's balance transactions) / Cr `chargeback_hold` amount; if Stripe returned the fee too: Dr `gateway_clearing` / Cr `dispute_fee_expense`.
  - lost, parcel money still in escrow (SP-D9): the same lines as a full refund of the parcel (`refundJournal` shape incl. commission reversal, coupons and points as for "failed delivery"), with `chargeback_hold` credited instead of `gateway_clearing`.
  - lost, already released: Dr `seller_receivable:{seller}` (what the seller got for this parcel) and the platform's own parts as in the refund shape / Cr `chargeback_hold`. Recovery from the next payout is the payouts phase.
  - A partial dispute amount (≠ captured amount) is not auto-posted: reconciliation issue for admin.
- SP-T25 While a chargeback is open the escrow-release sweeper skips that parcel (money stays in escrow; SP-D8).
- SP-T26 Admin: parcel/order page banner "Chargeback: <reason>, $X, respond in Stripe by <date>" with the outcome when closed; admin bell event `payment.chargeback_opened` (Admin + Super Admin); no buyer or seller notification in this phase.

### 3.9 Connect Express onboarding (SP-D5, SP-D6; SP-T27 – SP-T30)

- SP-T27 Columns on `seller.seller` (expand-only): `stripe_account_ref`, `stripe_details_submitted` bool, `stripe_payouts_enabled` bool (stores `payouts_enabled && capabilities.card_payments === 'active' && capabilities.transfers === 'active'` — N1 option (a), no migration), `stripe_requirements_due` text[] default `{}`, `stripe_disabled_reason` text null, `stripe_updated_at`. Written by raw SQL like the seller rating (BM4) so `updated_at` (the edit guard) does not move.
- SP-T28 Seller API (seller guard, approved sellers only): `POST seller/v1/payouts/stripe/link` → creates the Express account if missing (`accounts.create({ type: 'express', country: seller.country, email: account email, business_type: individual|company from seller.type, capabilities: { transfers: { requested: true } }, metadata: { sellerId } })`, idempotency `connect:${sellerId}`) then an Account Link (`account_onboarding`, return `…/en/balance?stripe=return`, refresh `…/en/balance?stripe=refresh`) and returns its URL; when details are already submitted it returns an Express dashboard login link instead (`accounts.createLoginLink`). Stripe refusing the country → 422 `STRIPE_COUNTRY_UNSUPPORTED` "Stripe payouts are not available for <country> yet." `GET seller/v1/payouts/stripe` returns the status from our columns. On `?stripe=return` the page re-reads the account once (`accounts.retrieve`) so the status is fresh without waiting for the webhook.
- SP-T29 Seller portal (`/balance`): card "Payouts" with status — Not set up / Setup not finished (with the due items in plain words) / Ready for payouts / Restricted (disabled reason) — and the button "Set up payouts with Stripe" / "Continue setup" / "Open Stripe dashboard". Dashboard banner until ready: "Set up payouts with Stripe to get paid when payouts start." Selling is not blocked (SP-D6).
- SP-T30 Admin seller window (`seller-inspect-modal`): line "Stripe payouts: <status>" plus the Stripe account id (copyable). `account.updated` webhook keeps the columns fresh.

### 3.10 Reconciliation (SP-D12; SP-T31 – SP-T33)

- SP-T31 Nightly job `stripe-reconcile` (02:30 UTC): lists Stripe balance transactions of the previous UTC day (auto-paging) and matches by source id: charges ↔ `payment.capture` (amount, fee vs `card_fee` journal), refunds ↔ `payment.refund`, disputes ↔ `payment.chargeback` (amount, fee). Also checks the other way: every succeeded capture/refund of that day has a Stripe transaction. Fee journals still missing are posted here (SP-T19).
- SP-T32 Table `payment.reconciliation_issue` (id, kind `missing_at_stripe|missing_here|amount_mismatch|fee_mismatch|refund_failed|partial_dispute|other`, provider_ref, our_ref, expected_minor, actual_minor, day, detected_at, resolved_at, resolved_by, note; unique (kind, provider_ref, our_ref)). Re-running a day never duplicates.
- SP-T33 Admin page `Payments → Reconciliation` (Admin + Super Admin, new permission `payment:reconcile` in `packages/auth`): open issues first, filter by kind and day, "Mark resolved" with a required note (audit `payment.reconciliation_resolved`). Bell event when a run finds new issues.

### 3.11 Testing rules (SP-T34 – SP-T36)

- SP-T34 No test calls Stripe over the network in `pnpm test` or the integration suites: the Stripe client wrapper (SP-T4) is replaced by a fake in unit tests; integration tests use the fake provider (including `pm_card_authenticationRequired`). Webhook tests sign payloads with `stripe.webhooks.generateTestHeaderString`.
- SP-T35 Live smoke script (opt-in, run by the owner or Claude on review with test keys): `pnpm --filter @shopnetic/payments stripe:smoke` → creates a Customer, a manual-capture PI with `pm_card_visa`, captures it, refunds part, creates and cancels a second PI, prints the ids and the fee; refuses to run without an `sk_test_` key.
- SP-T36 Mutation proofs per batch for the money rules: hold amount = parcel total, capture uses the parcel's own provider, fee journal balances, lost chargeback uses escrow only while not released, reconciliation does not duplicate issues.

## 4. Batches

Each batch is built by agy, stopped, committed by the owner, refreshed on review and verified by Claude before the next one is sent.

| Batch | Content |
| --- | --- |
| **S1** | Stripe provider + checkout holds: SP-T1–SP-T12, SP-T17–SP-T19 (provider, client wrapper, env, provider per authorization, Payment Element, Customer + attach/detach (no saved-card UI yet), checkout_authorization, 3-D Secure loop, capture/void/refund, card fee journal when known, abandoned-hold cancel, smoke script). Migration: `checkout_authorization`, `stripe_customer`, `capture.fee_minor` + `capture.charge_ref`, ledger account `card_fee_expense`. |
| **S2** | Saved cards: SP-T13–SP-T16 (save box, saved cards at checkout, account page Payment methods, anonymize cleanup + worker). |
| **S3** | Webhooks + chargebacks: SP-T20–SP-T26 (endpoint, event table, `stripe-events` worker, fee backfill, refund failure, PI canceled, chargeback table, ledger accounts and journals, escrow hold, admin banner + bell). |
| **S4** | Connect Express onboarding: SP-T27–SP-T30. |
| **S5** | Reconciliation: SP-T31–SP-T33. |

### S1 as built (2026-12-02)

- **Packages & env:** Pinned `stripe@23.1.0` (`STRIPE_API_VERSION = 2026-10-28.endive`), `@stripe/stripe-js@10.3.0`, `@stripe/react-stripe-js@7.1.0`. Env schemas in `apps/api` and `apps/workers` validate `STRIPE_SECRET_KEY` (must be `sk_test_`/`rk_test_`; `sk_live_`/`rk_live_` refused at boot). Placeholders added to `.env.example` in `api`, `workers`, `storefront`.
- **Provider & routing (`@shopnetic/payments`):** `StripeClient` (`stripe-client.ts`), `StripePaymentProvider` (`stripe-provider.ts`), `createPaymentProvider` returning `PaymentProviderRegistry` (`{ primary, fake?, stripe?, defaultProvider(), for(name) }`). `capture`, `void`, and `refund` route via `authorization.provider` (`fake` stays registered in non-production for pre-switch orders).
- **Migration (`20261212100000_stripe_s1`):** `ledger.LedgerJournalType` adds `card_fee`, `ledger.account` inserts `card_fee_expense`, `payment.capture` adds `fee_minor` + `charge_ref`, new `payment.stripe_customer` and `payment.checkout_authorization` tables.
- **Checkout & workers:** `CheckoutSessionView.paymentProvider`, `placeOrder` Customer creation + PM attach/detach (`saveCard: false`), `payment.checkout_authorization` hold creation/reuse/cancel-on-change, `402 PAYMENT_ACTION_REQUIRED` (`actions: [{ sellerId, clientSecret }]`), `checkout-hold-sweeper` cancels abandoned/expired checkout holds.
- **Ledger:** `cardFeeJournal` (`Dr card_fee_expense / Cr gateway_clearing`, `refType = 'capture'`) posted on capture when `feeMinor > 0`.
- **Storefront:** `StripeCardForm` (cards-only `PaymentElement`, `paymentMethodCreation: 'manual'`, Apple/Google Pay off, skeleton + load-error retry), multi-seller hold note, sequential 3-D Secure `handleNextAction` loop retrying with the same idempotency key.
- **Smoke script:** `pnpm --filter @shopnetic/payments stripe:smoke` (`src/scripts/stripe-smoke.ts`, refuses non-`sk_test_` keys).

### S1-fix as built (2026-12-02)

- **Cards-only Payment Element (H1):** `wallets: { applePay: 'never', googlePay: 'never', link: 'never' }`, `allowedPaymentMethodTypes: ['card']`, and optional `NEXT_PUBLIC_STRIPE_PAYMENT_METHOD_CONFIGURATION` (`pmc_...`) in `apps/storefront/.env.example`.
- **PI Idempotency & Replay Safety (H2):** Stripe PI idempotency key includes `pmRef` (`${idempotencyKey}:${sellerId}:${amount}:${pmRef}`); `StripeIdempotencyError` maps to `StripeIdempotencyConflictError` (409 `IDEMPOTENCY_CONFLICT`). Browser resets `idempotencyKey` whenever `createPaymentMethod` mints a new `pm_` on a new Place click (reusing the same key only across that click's 3-D Secure loop and `IDEMPOTENCY_IN_PROGRESS` retries).
- **Smoke Script Runner (H3):** `tsx@4.19.2` added to `packages/payments` so `pnpm --filter @shopnetic/payments stripe:smoke` runs directly without pre-building and still refuses missing or live keys.
- **Decline Code & Hold Cleanup (M1, M2, M4, L2):** `attachPaymentMethod` preserves Stripe decline codes via `mapStripeDeclineError` and rethrows transient errors without releasing stock; `placeOrder` serializes Step 6+7 per session under `checkout:place-session:${sessionId}` and only voids PIs created by the current attempt on `SessionAlreadyPlacedError` / `P2002`; any decline voids all open `checkout_authorization` rows for the session (`releaseHoldsInternal`); failed step 7 transactions mark voided `authorized` rows `cancelled`.
- **Sweeper Starvation Fix (M3):** `checkout-hold-sweeper` selects stale holds via SQL join against `orders.checkout_session` (`expired`, `abandoned`, or `placed` orphans with `is_order_auth = false`), and marks `placed` winner holds (`is_order_auth = true`) as `used`.
- **Element Mount & Theme (M5, L1):** `StepPayment` mounts `StripeCardForm` only after Step 3 opens (`everOpened`) and hides it with `h-0 overflow-hidden opacity-0 pointer-events-none` when collapsed later so Elements never mounts inside `display: none`; `initialAmountRef` keeps `Elements` options stable with post-ready `elements.update`; `<Elements>` `appearance` is derived from `packages/ui/src/tokens.css` (light + dark).

### S2 as built (2026-12-02)

- **Migration (`20261213100000_stripe_s2`):** `payment.saved_card` (`id`, `account_id`, `provider_pm_ref` unique, `fingerprint`, `brand`, `last4`, `exp_month`, `exp_year`, `created_at`) and `payment.stripe_customer_cleanup` (`id`, `customer_ref` unique, `created_at`, `done_at`).
- **Contracts (`@shopnetic/contracts`):** `savedCardViewSchema`, `savedCardListResponseSchema`, `deleteSavedCardResponseSchema`, `SAVED_CARD_LIMIT = 5`, `SAVED_CARD_EXPIRED` & `PAYMENT_PROVIDER_ERROR` error codes, and `placeOrderSchema` accepting either `paymentMethodRef` or `savedCardId` for card orders.
- **API & Checkout:**
  - `GET /payments/v1/me/cards` & `DELETE /payments/v1/me/cards/:id` (`SavedCardsController` / `SavedCardsService`, buyer guard; blocked buyers may still remove cards; detaches at Stripe treating `resource_missing` / 404 as already gone, returning 502 on other Stripe errors while keeping the DB row).
  - `placeOrder`: saves card inside the placement transaction only after the order commits using Stripe's attached PM metadata (brand/last4/exp/fingerprint), deduplicates by fingerprint, enforces limit 5 and `buyerStatus !== 'blocked'`, and detaches on any failure/decline/duplicate/limit path. Paying with `savedCardId` enforces `account_id` ownership (404 otherwise), rejects expired cards (422 `SAVED_CARD_EXPIRED`), skips attach/detach, and runs the 3-D Secure 402 loop.
  - S1-fix follow-ups L1 & L2: `placeOrder` per-session lock wait extended to the 60 s lock TTL (`300 × 200 ms`) and both Redis locks (`lockKey` and `sessionLockKey`) use random owner tokens released via Lua compare-and-delete.
- **Anonymize & Worker:** `clearBuyerData` deletes `saved_card` rows and moves `stripe_customer` to `stripe_customer_cleanup` inside the anonymize transaction; new repeatable BullMQ job `stripe-customer-cleanup` (`*/15 * * * *`, batch 50 oldest-first, 404 = done, no-op on fake provider).
- **Storefront:** Checkout Step 3 shows saved-card radios (newest active selected by default, expired disabled with "Expired") above "Use a new card", mounts `StripeCardForm` only when "Use a new card" is chosen, shows the "Save this card" checkbox (or the 5-card limit note; hidden for fake provider), mints a fresh idempotency key per Place click (both saved and new cards), and handles `409 IDEMPOTENCY_CONFLICT` (`errors.idempotencyConflict`), `422 SAVED_CARD_EXPIRED`, and `422 SAVED_CARD_UNAVAILABLE` (deletes stale `saved_card`, shows `"This saved card is no longer available. Please choose another card."`, refreshes saved cards list). New `/[locale]/account/payment-methods` page + `/api/account/cards` BFF routes with `@shopnetic/ui` confirm `Dialog`, spinner, local state removal (no full-list reload), and error/offline states.

### S3 as built (webhooks and chargebacks)

- **Schema & env (migration `20261214100000_stripe_s3`):** `payment.provider_event` (`event_ref` unique), `payment.chargeback` (`dispute_ref` unique, `sub_order_id`, `capture_id`, `amount_minor`, `fee_minor`, `reason`, `evidence_due_by`, `opened_at`, `closed_at`, `outcome`), `stripe_customer_cleanup` (`attempts`, `last_attempt_at`), `LedgerJournalType` (`chargeback_opened`, `chargeback_won`, `chargeback_lost`), and platform accounts (`chargeback_hold`, `dispute_fee_expense`, `seller_receivable:{seller}`). `apps/api` env requires `STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET` (`whsec_` prefix only) when `PAYMENT_PROVIDER=stripe`.
- **Webhook receiver (`POST /payments/v1/stripe/webhook`):** `StripeWebhookController` (no auth guard, no rate limit, Nest `rawBody: true`), verifies `stripe-signature` against either `STRIPE_WEBHOOK_SECRET` or `STRIPE_CONNECT_WEBHOOK_SECRET`, rejects missing/invalid signatures and `livemode: true` events with `400` without storing, deduplicates `event_ref` (`P2002` -> `200 { received: true, duplicate: true }`), inserts into `payment.provider_event`, and enqueues `QueueName.STRIPE_EVENTS` (`stripe-events`) with `jobId = event.id`.
- **Worker (`stripe-events`):** `processStripeEventJob` (`apps/workers/src/payments/stripe-events-processor.ts`) runs idempotently, re-reads live Stripe objects when configured (`charge.updated`/`charge.captured` fee backfill via `cardFeeJournal`, `payment_intent.canceled` expiring `authorized` holds only, `refund.failed` logging `RECON_REFUND_FAILED` + admin bell, `account.updated` and unknown types marked processed). For `charge.dispute.*`: matches charge -> `payment.capture` -> `sub_order` (unmatched -> `RECON_DISPUTE_UNMATCHED`), records partial-amount disputes without posting ledger journals (`RECON_DISPUTE_PARTIAL` + admin bell), and for full disputes posts `chargeback_opened` (`chargeback_hold` + `dispute_fee_expense` vs `gateway_clearing`), freezes escrow release in `escrow-release-sweeper` while `closed_at IS NULL`, emits `payment.chargeback_opened` on the admin `/admin` `queue:disputes` bell, and on close posts `chargeback_won` or `chargeback_lost` (`chargebackLostEscrowJournal` if still in escrow, `chargebackLostReleasedJournal` debiting `seller_receivable:{seller}` if already released).
- **Admin order detail & S2 fixes:** `GET /admin/v1/orders/:id` attaches the latest `chargeback` per parcel, and `OrderDetailView` (`ParcelCard`) renders the chargeback banner (`"Chargeback: <reason>, $X, respond in Stripe by <date>"` while open; outcome when closed). Also applies S2 follow-ups: `attachedCardDetails.pmRef` saved at `attach` (S2-L1), `stripe-customer-cleanup` orders by `last_attempt_at ASC NULLS FIRST, created_at ASC` and caps retries at `MAX_CLEANUP_ATTEMPTS = 10` (S2-L2), and stale saved PMs at checkout return `422 SAVED_CARD_UNAVAILABLE` and refresh cards (S2-L3).

### S3-fix as built (2026-12-02)

- **Escrow freeze & lost-journal guard (H1, L5):** `escrow-release-sweeper` skips any parcel with a chargeback where `closed_at IS NULL` OR `outcome = 'lost'` (both SQL and in-transaction re-check) so a lost chargeback in escrow is never released again after closing; `stripe-events-processor` guards `chargeback_lost` via `tx.ledgerJournal.findUnique` (matching `opened`/`won`) and preserves `chargeback.closed_at` once set (L5).
- **Webhook redelivery & redrive (H2):** On `P2002` duplicate delivery, `StripeWebhookController` re-enqueues to `stripe-events` (`jobId = event.id`) when the stored row still has `processed_at IS NULL`; new repeatable job `stripe-events-redrive` (`*/5 * * * *`, `apps/workers/src/payments/stripe-events-redrive.ts`) re-enqueues unprocessed rows older than 5 min (batch 50 oldest-first, removing failed BullMQ jobs before re-add, capping at `MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS = 10`).
- **Stripe-cancelled hold cancellation (M1):** `order-deadline-sweeper` section 4a selects `status = 'expired'` authorizations alongside holds within 12 h of expiry and cancels pre-pickup parcels via `autoCancelSubOrder(..., 'hold_expired')` without calling Stripe `void` (`prepare` in `void.ts` returns succeeded for `expired`); `prepareCapture` refuses non-`authorized` holds.
- **Detached saved card detection (M2):** `isStripeResourceMissing` (`packages/payments/src/provider/stripe-provider.ts`) matches Stripe's 400 detached-PM message (`detached from a customer` / `may not be used again`, no `code`) so `authorize` maps it to `payment_method_unavailable` -> `422 SAVED_CARD_UNAVAILABLE` + row deletion + hold release.
- **Reconciliation alert deduplication, translated banner reasons & docs (M3, M5, L1, L3):** `stripe-events-processor` emits `payment.reconciliation_alert` only when no prior `provider_event` row carries the same `RECON_...` note; `OrderDetailView` translates Stripe reason codes via `orders.chargeback.reasons.*` (fallback `Other dispute`); `apps/api/README.md` uses `--all-snapshot` + `STRIPE_API_KEY`; `plan/42` section 4 matches `chargebackLostEscrowJournal`.

### S4 as built (2026-12-03)

- **Schema (`20261215100000_stripe_s4`):** `seller.seller` adds `stripe_account_ref` (partial unique index `WHERE stripe_account_ref IS NOT NULL`), `stripe_details_submitted`, `stripe_payouts_enabled`, `stripe_requirements_due` (`text[]`), `stripe_disabled_reason`, `stripe_updated_at`.
- **Contracts (`@shopnetic/contracts`):** `STRIPE_COUNTRY_UNSUPPORTED` & `STRIPE_NOT_ENABLED`, `stripePayoutStatusEnumSchema` (`not_set_up`, `setup_not_finished`, `ready`, `restricted`), `sellerStripePayoutsSchema`, `sellerPayoutLinkResponseSchema`, `deriveStripePayoutStatus`, and `stripePayouts` on `sellerSchema`.
- **API (`apps/api`):** `GET /seller/v1/payouts/stripe` (`?refresh=1` calls `accounts.retrieve`) and `POST /seller/v1/payouts/stripe/link` (`SellerPayoutsController` / `SellerPayoutsService`, approved sellers only, `403 SELLER_NOT_APPROVED` otherwise, `409 STRIPE_NOT_ENABLED` on `fake` provider); uses `SELECT ... FOR UPDATE` + `WHERE stripe_account_ref IS NULL` and raw SQL updates so `seller.updated_at` is never bumped; `SELLER_APP_URL` added to `apps/api` env.
- **Webhook (`apps/workers`):** `stripe-events` handles `account.updated` by re-reading `accounts.retrieve(accountRef)`, deduplicating `currently_due` + `past_due`, and updating `seller.seller` via raw SQL (ignoring unknown account refs cleanly).
- **Seller & Admin UI:** Seller `/balance` renders `StripePayoutsCard` (status badge, plain-word due list, onboarding / Express dashboard link); `/dashboard` shows a setup banner until `ready`; Admin `SellerInspectModal` shows `Stripe payouts` status + copyable `accountRef`.
- **S3-fix leftovers:** `stripe-events-redrive` filters `attempts < 10` in the query + logs one warn count (M1); `order-deadline-sweeper` section 4a uses a bounded join (L1); `StripeWebhookController` calls `removeFailed` before duplicate re-enqueue (L2); `apps/admin` `hold_expired` / `capture_failed` labels added (L3); `order-sweepers.integration.test.ts` global count flake fixed.

### S4-fix as built (2026-12-03)

- **Param-hashed Connect idempotency key + retry (M1):** `StripePaymentProvider.createExpressAccount` hashes `{ country, email, business_type, capabilities }` into `connect:${sellerId}:${sha256.slice(0, 16)}` and retries once on `StripeIdempotencyError` with `:r<epoch-minute>`; `SellerPayoutsService` logs Stripe error `type`/`code`/`statusCode` at `warn` without message/PII.
- **Real country error match & localized UI message (M2):** `isStripeUnsupportedCountryError` matches `/cannot be created by platforms in/i` (Stripe's 400 response with no `code` or `param`); `AppError('STRIPE_COUNTRY_UNSUPPORTED', 422, { extra: { country } })` exposes `country` in `apiErrorSchema`; `StripePayoutsCard` ignores `detail` and formats `Intl.DisplayNames([locale], { type: 'region' })` into `"Stripe payouts are not available for {country} yet."` (falling back to `countryUnsupported` when missing).
- **Status derivation & pre-submit disabled reason (M3):** `deriveStripePayoutStatus` checks: no `accountRef` -> `not_set_up`; `disabledReason?.startsWith('rejected.')` -> `restricted`; `!detailsSubmitted` -> `setup_not_finished` (even when Stripe sets `requirements.past_due`); `payoutsEnabled` -> `ready`; else -> `restricted`. `StripePayoutsCard` hides `disabledReasonText` in `setup_not_finished` while keeping the due list.
- **Locale-aware links, timeouts, fake-mode banner, ref guard, Zod parsing (L2–L6):** `POST /seller/v1/payouts/stripe/link` accepts `sellerPayoutLinkRequestSchema` (`{ locale }`, default `'en'`) and builds `${SELLER_APP_URL}/${locale}/balance?stripe=...`; `SellerPayoutsService` sets `maxWait: 5_000, timeout: 20_000` on the account-create transaction while `createStripeClient` sets `timeout: 15_000`; `SellerService` omits `stripePayouts` when `PAYMENT_PROVIDER !== 'stripe'` and `DashboardView` hides the banner when `stripePayouts` is absent; `StripePayoutsCard` uses a `submittingRef` synchronous double-submit guard and Zod `.safeParse()` with zero `as` casts.
- **Open decision M4 (Accounts v1 vs Accounts v2):** New Stripe platforms block v1 `accounts.create` (`type: 'express'`) unless Settings -> Developers -> API policies -> "Accounts v1 support" is enabled (enabled on the test sandbox). Owner decision needed before live launch: either (a) stay on Accounts v1 and enable "Accounts v1 support" on the live Stripe account as well, or (b) migrate to Accounts v2 (`/v2/core/accounts`) in a later batch. No code in S4-fix.

### S4-fix2 as built (2026-12-03)

- **N1 option (a) — `card_payments` + `transfers`:** `StripePaymentProvider.createExpressAccount` requests `capabilities: { card_payments: { requested: true }, transfers: { requested: true } }` for all sellers (US and non-US). Shared helper `extractStripeAccountColumns` in `@shopnetic/payments` (used by both `SellerPayoutsService` and `stripe-events` `account.updated`) sets `stripe_payouts_enabled = true` only when `payouts_enabled && capabilities.card_payments === 'active' && capabilities.transfers === 'active'`.
- **Country refusal matching & pre-check (N1.3, L1):** `isStripeUnsupportedCountryError` also matches `"When requesting the transfers capability for accounts in ..."` and `"The recipient ToS agreement is not supported for platforms in ..."` (no `code`/`param`, status `400`). `@shopnetic/contracts` exports `STRIPE_CONNECT_UNSUPPORTED_COUNTRIES = ['IN']` and `isStripeConnectUnsupportedCountry`; `SellerPayoutsService.createLink` returns `422 STRIPE_COUNTRY_UNSUPPORTED` without calling Stripe for listed countries, and `DashboardView` hides the setup banner for them.
- **Replayed-400 retry (M1):** `createExpressAccount` retries once with `${key}:r<epoch-minute>` when `accounts.create` throws `StripeIdempotencyError`, a `StripeError` with `headers['idempotent-replayed'] === 'true'`, or any non-country-refusal 4xx `StripeInvalidRequestError`; country refusals are never retried.

## 5. Owner setup on review (before S1 is verified)

1. Stripe dashboard in **test mode**: Developers → API keys → copy the publishable key (`pk_test_…`) and the secret key (`sk_test_…`). For S4 also: Connect → Get started (platform profile, Express).
2. `apps/api/.env` and `apps/workers/.env` (review repo): `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY=sk_test_…`. `apps/storefront/.env`: `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_…`.
3. From S3: install the Stripe CLI, `stripe login`, run the `stripe listen` line in SP-T22 and put the printed `whsec_…` into `apps/api/.env` (`STRIPE_WEBHOOK_SECRET` and `STRIPE_CONNECT_WEBHOOK_SECRET`).
4. Restart api, workers, storefront (and seller for S4) after env changes.

## 6. UI Tests Specification

Stripe test cards (published by Stripe, any future date, any CVC, any ZIP): 4242 4242 4242 4242 (success), 4000 0025 0000 3155 (3-D Secure required), 4000 0000 0000 9995 (insufficient funds), 4000 0000 0000 0002 (declined), 4000 0000 0000 0259 (succeeds, then a dispute opens).

### Group A — Checkout with Stripe (S1)

- A1 Card form shows cards only (Apple Pay, Google Pay, and Link hidden; theme matches light/dark); one-parcel order with 4242 → placed; Stripe dashboard shows one uncaptured payment of the parcel total.
- A2 Two-seller order → two uncaptured payments with the two parcel totals; the note about one hold per seller is shown.
- A3 4000 0025 0000 3155 → bank confirmation window (once per parcel); Complete → order placed; Fail → "Your bank did not confirm the payment…", nothing placed, holds cancelled, the buyer can retry with 4242.
- A4 Declines (…9995, …0002) → the decline message, no order, stock holds released, earlier holds of that checkout cancelled.
- A5 Pickup → payment captured in Stripe; the ledger shows sale, commission and card fee journals; the fee equals Stripe's.
- A6 Cancel a parcel before pickup → its hold is cancelled in Stripe; the other parcel's hold stays.
- A7 Failed delivery / refusal → refund in Stripe with the amount of the existing rule.
- A8 An order placed with the fake provider before the switch still picks up and refunds (fake), new ones use Stripe.

### Group B — Saved cards (S2)

- B1 "Save this card" ticked → after placement the card appears as a radio option at checkout (newest non-expired selected by default) and on `/account/payment-methods`; unticked or declined → not saved and PM detached; same card fingerprint twice → one row only.
- B2 Pay with a saved card (card form stays unmounted until "Use a new card" is chosen); 3-D Secure still runs `handleNextAction` via `runStripeNextAction` when the card needs it; expired saved card is shown disabled with "Expired" at checkout and returns 422 `SAVED_CARD_EXPIRED` if submitted.
- B3 Remove a saved card on `/account/payment-methods` (confirm dialog, spinner, row removed from local state without full-list reload) → gone at checkout too; at 5 saved cards the save checkbox is replaced by "You can save up to 5 cards. Remove one on your account page." (and hidden for the fake provider).
- B4 Anonymize / self-serve delete (`clearBuyerData`) clears `saved_card` rows and moves `stripe_customer` to `stripe_customer_cleanup` in the same transaction; the `stripe-customer-cleanup` worker job deletes the Stripe Customer (`customers.del`, treating 404 as done).

### Group C — Webhooks and chargebacks (S3)

- C1 `stripe listen` (`--all-snapshot` with matching `STRIPE_API_KEY`) running: events appear in `payment.provider_event` once each; a re-sent event does nothing (200 `{ received: true, duplicate: true }`, single row + single queue job). If initial queue enqueue fails (500), the retry re-enqueues the `processed_at IS NULL` row and returns 200; `stripe-events-redrive` catches unprocessed rows older than 5 min (up to 10 attempts).
- C2 Card 4000 0000 0000 0259 → after pickup a dispute opens: admin bell (`payment.chargeback_opened` on `queue:disputes`), parcel banner with translated reason (`Fraudulent`, etc.), amount, and respond-by date; escrow is not released while open; ledger shows `chargeback_opened` (`chargeback_hold` + `dispute_fee_expense` $15 vs `gateway_clearing`).
- C3 Win / lose the dispute in the Stripe dashboard (test-mode evidence) → banner shows the translated reason and outcome (`won` / `lost`); won returns amount (+ returned fee if present); lost clears `chargeback_hold` against `escrow:{seller}` (or `seller_receivable:{seller}` when already released), and a lost chargeback in escrow is NEVER released to the seller later even after 7 days delivered. Partial dispute amount records row + `RECON_DISPUTE_PARTIAL` without posting journals.
- C4 Bad signature, missing signature, re-serialised body, or `livemode: true` → `400`, nothing stored or enqueued.
- C5 `charge.updated` backfills `card_fee_expense` once; `payment_intent.canceled` expires `authorized` holds and `order-deadline-sweeper` cancels the parcel (`hold_expired`) without calling Stripe `void`; `refund.failed` records `RECON_REFUND_FAILED` + one admin bell; repeated events for one unmatched/partial dispute emit only one reconciliation alert; `account.updated` / unknown event types mark processed cleanly.

### Group D — Seller payouts setup (S4)

- D1 Seller `/balance` -> `"Set up with Stripe"` -> Stripe Express test onboarding -> back on `/balance?stripe=return` (`?refresh=1`) with `"Ready"` (requires `payouts_enabled` AND `capabilities.card_payments === 'active'` AND `capabilities.transfers === 'active'`) + `"Open Stripe dashboard"` (or what is still due). Unsupported country (`422 STRIPE_COUNTRY_UNSUPPORTED`, including pre-checked `STRIPE_CONNECT_UNSUPPORTED_COUNTRIES` such as `IN` without calling Stripe) shows `"Stripe payouts are not available for {country} yet."` using `Intl.DisplayNames` (never raw API `detail`), falling back to `"Stripe Express payouts are not available in your registered country."` when missing, and hides the `/dashboard` banner; `PAYMENT_PROVIDER=fake` (`409 STRIPE_NOT_ENABLED`) shows `"Stripe payouts are turned off in this environment."` and hides the `/dashboard` banner.
- D2 Leave half-way -> `"Setup not finished"` (`!detailsSubmitted` even when Stripe sets `disabled_reason = requirements.past_due`, hiding the disabled-reason line while keeping the plain-word due list) + `"Finish setup"` resumes; `rejected.*` before submission or `!payoutsEnabled` after submission -> `"Restricted"` + `"Update details on Stripe"` (with disabled-reason line). State rule: no `accountRef` -> `not_set_up`; `disabledReason` starts with `rejected.` -> `restricted`; `!detailsSubmitted` -> `setup_not_finished`; `payoutsEnabled` -> `ready`; else -> `restricted`.
- D3 Admin seller window shows the Stripe status and copyable account id (`Copied`); the dashboard banner disappears once `ready` (or when `PAYMENT_PROVIDER=fake`).

### Group E — Reconciliation (S5)

- E1 Nightly run (or run once by hand) with everything matching → no issues.
- E2 A refund made only in the Stripe dashboard → issue "missing here"; resolve with a note → gone from the open list, audit row written.

### Group F — Loading, Error & Network Resiliency

- F1 Payment step: Step 3 stays unmounted while collapsed (no hidden-iframe load error), mounts on first open with skeleton while Stripe.js loads, Place order disabled until ready; Stripe.js blocked → message "The payment form could not load. Check your connection or try again."; offline on Place order → offline copy, nothing placed.
- F2 Double click on Place order → one set of holds (idempotency key), one order.
- F3 API 500 or 409 `IDEMPOTENCY_CONFLICT` during placement → error copy ("Something changed while placing your order. Please try again." for 409), retrying Place order mints a fresh idempotency key (both saved and new cards), holds of any abandoned attempt cancelled by the next attempt or the sweeper.
- F4 Seller "Set up payouts" and admin reconciliation actions: spinner, no double submit, 500/offline copy.
- F6 Stale/detached saved card at checkout (`422 SAVED_CARD_UNAVAILABLE`, including Stripe's 400 detached-PM error without `code`): deletes row, shows `"This saved card is no longer available. Please choose another card."`, and refreshes saved cards list.
- F7 Admin order detail (`/orders/[id]`) and `AdminNotificationBell`: chargeback banner wraps cleanly at `390px`/`768px`/`1440px`, shows translated reason + open/won/lost copy (`orders.chargeback.*`), and bell displays `payment.chargeback_opened` / `payment.reconciliation_alert` without missing i18n keys (at most once per `(code, objectId)`).

## Changelog

- 2026-12-03 — S4, S4-fix and S4-fix2 passed on review (GB seller onboarded end to end to Ready; IN seller gets the country message; legacy transfers-only test accounts show Restricted, a known LOW leftover). SP-D5 wording fixed: the `on_behalf_of` work belongs to the payouts phase, not S5.
- 2026-12-03 — S4-fix2 built: N1 option (a) (`card_payments` + `transfers` requested for all Express accounts; shared `extractStripeAccountColumns` requires both active + `payouts_enabled`; payouts-phase `on_behalf_of` + `transfer_data.destination` note recorded), M1 replayed-400 / 4xx retry (excluding country refusals), L1 `STRIPE_CONNECT_UNSUPPORTED_COUNTRIES` (`['IN']`) pre-check + hidden dashboard banner.
- 2026-12-03 — S4-fix built: M1 (param-hashed Connect idempotency key + `idempotency_error` `:r<epoch-minute>` retry + PII-free warn log), M2 (real Stripe platform-country 400 match + `error.country` + `Intl.DisplayNames` card copy), M3 (`deriveStripePayoutStatus` `!detailsSubmitted -> setup_not_finished` & hide `disabledReason` before submit), L1 docs + M4 open decision, L2 locale in return/refresh URLs, L3 20s tx / 15s Stripe client timeouts, L4 hide dashboard banner on fake provider, L5 `useRef` double-submit guard, L6 Zod envelope parsing without `as`.
- 2026-12-03 — S4 built: Stripe Connect Express onboarding (`20261215100000_stripe_s4`), `GET/POST seller/v1/payouts/stripe(/link)`, `account.updated` webhook handler, Seller `/balance` card + `/dashboard` banner, Admin `SellerInspectModal` payout status, plus S3-fix leftovers (M1 redrive filter, L1 sweeper join, L2 `removeFailed`, L3 admin hold/capture labels, flaky sweeper test).
- 2026-12-02 — Created: owner decisions SP-D1–SP-D13, technical design SP-T1–SP-T36, batches S1–S5, UI Tests Specification.
- 2026-12-02 — S1 built: Stripe client/provider, provider-per-authorization registry, S1 migration (`checkout_authorization`, `stripe_customer`, `capture.fee_minor` + `charge_ref`, `card_fee_expense`), checkout 3-D Secure + hold reuse, storefront Payment Element, `stripe:smoke`.
- 2026-12-02 — S1-fix built: cards-only + `link: 'never'` Payment Element, `pmRef` in PI idempotency key + browser key reset, `tsx` for `stripe:smoke`, `attachPaymentMethod` decline code mapping, per-session place lock, sweeper SQL join, open-hold void on decline, Step 3 mount + `tokens.css` theme.
- 2026-12-02 — S3-fix built: H1 (`outcome = 'lost'` escrow freeze + `chargeback_lost` exists guard), H2 (re-enqueue `processed_at IS NULL` on duplicate + `stripe-events-redrive` 5m job), M1 (`order-deadline-sweeper` cancels `expired` holds without void), M2 (Stripe 400 detached-PM message match), M3 (one recon bell per `(code, objectId)`), M5 (`stripe listen --all-snapshot`), L1 (translated banner reasons), L3 (`plan/42` row), L5 (`closed_at` preserved).
- 2026-12-02 — S3 built: `provider_event` & `chargeback` tables (`20261214100000_stripe_s3`), webhook secret env validation (`whsec_`), `POST /payments/v1/stripe/webhook` (`rawBody`, sig + `livemode` check, dedupe), `stripe-events` BullMQ worker (fee backfill, canceled PI, chargeback open/won/lost journals, escrow freeze, admin bell, recon alerts), Admin parcel chargeback banner, and S2-L1/L2/L3 fixes.
- 2026-12-02 — S2 built: `saved_card` + `stripe_customer_cleanup` tables, `GET/DELETE /payments/v1/me/cards`, save-after-commit + fingerprint dedupe + limit 5 + blocked buyer guard, pay with saved card + 3DS + expired 422, checkout saved-card radios + `/account/payment-methods` UI, `clearBuyerData` + `stripe-customer-cleanup` worker, L1 60s lock wait & L2 Lua owner-checked lock release.
