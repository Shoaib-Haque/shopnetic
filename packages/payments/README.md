# @shopnetic/payments

Money code shared by `apps/api` and `apps/workers`, so both post to the ledger in the same way
(`plan/42-order-lifecycle.md` sections 4 and 5, `plan/13`).

- `postJournal` writes one balanced journal inside the caller's transaction. The same
  (type, refType, refId) again writes nothing; with other lines it throws.
- `saleJournal`, `commissionJournal`, `refundJournal`, ... build the lines.
- The ledger is append-only in the database. Correct a mistake with `postReversal`.

Payment operations: `requestCapture`, `requestVoid`, `requestRefund` (each: lock + write `pending`,
call the provider outside any transaction, write the result) and `settlePending`, which the workers
run every minute to finish what a crash or timeout left open, with the same idempotency key.

Tests: `pnpm --filter @shopnetic/payments test`. `test:integration` runs only in CI or on a database
whose name contains `scratch`: its ledger rows cannot be deleted and it settles every pending payment.

    CREATE DATABASE shopnetic_scratch;
    DATABASE_URL=postgresql://.../shopnetic_scratch pnpm --filter @shopnetic/db db:migrate:deploy
    DATABASE_URL=postgresql://.../shopnetic_scratch pnpm --filter @shopnetic/payments test:integration

## Opt-in Stripe scripts (test mode only)

These call Stripe over the network, so no test or CI job runs them. Only the owner or Claude runs them,
on review, with review's test key in `STRIPE_SECRET_KEY` (from the environment or `packages/payments/.env`).
Both refuse a missing key and any live key (`sk_live_` / `rk_live_`), and never print the key.

- `pnpm --filter @shopnetic/payments stripe:smoke`: customer, hold, capture, partial refund, void
  (`plan/44` SP-T35).
- `pnpm --filter @shopnetic/payments stripe:payout-probe --us-account=acct_… [--non-us-account=acct_…] [--amount=5000]`:
  the payouts probe (`plan/45` PO-T1). It moves TEST money: a charge with funds available at once
  (`pm_card_bypassPending`), a transfer of 40 % to the US account, the same request again (must return the
  same transfer), a 25 % reversal, a 100-cent transfer to the non-US account, and a transfer larger than the
  platform balance (expected refusal). Needs a US Express account with `transfers` active (a seller who
  finished Stripe setup on `/balance`). Amount in cents, 100 to 100000. Exit 0 done, 1 bad input / key /
  error, 2 the US account cannot take transfers (nothing moved).
- `pnpm --filter @shopnetic/payments stripe:tax-setup [--dry-run] [--line1=… --city=… --state=TX --postal-code=78701]`:
  Stripe Tax setup (`plan/33` TX-T2). Sets the head office address (needed once; a test address) and adds a
  `state_sales_tax` registration for every US state with sales tax plus DC (`src/tax/us-sales-tax-states.ts`).
  Existing registrations are skipped, so it is safe to run again. Exit 0 done, 1 bad input / key / error.
- `pnpm --filter @shopnetic/payments stripe:tax-probe [--clothing-code=txcd_30011000]`: the tax probe
  (`plan/33` TX-T1). Makes calculations (TX full address and ZIP only, OR, an exempt buyer, clothing vs general
  goods in NY and PA, another ship-from state), records one as a tax transaction, tries the same reference
  again, makes a partial and a full reversal, and prints call times. Creates TEST tax records only. Exit 0
  done, 1 bad input / key / error, 2 Stripe Tax not set up (run `stripe:tax-setup`).
- `pnpm --filter @shopnetic/payments stripe:digital-probe`: the digital goods probe (`plan/51` DG0). Makes
  TEST card holds with and without the extra bank check (every one is charged or cancelled), charges one right
  after the hold, lists Stripe's digital tax codes and calculates them in TX, NY and PA. Exit 0 done, 1 bad
  key / Stripe error / no digital code.

## Carrier labels (`plan/50` section 4.5a)

`src/carrier`: the `CarrierProvider` interface with a Shippo provider (plain `fetch`, test keys only)
and a fake one, `chooseRate` (the one rule for the label choice, SH-T42), `moneyTextToMinor` and
`carrierConfigFromEnv` (`CARRIER_PROVIDER` = `none` / `fake` / `shippo`). Calls return `ok`,
`refused` or `unknown` and never throw. No test calls Shippo.

The fake is steered by `fake:<scenario>` in the buyer's address line 2 (list in `fake-carrier.ts`).

Opt-in probe (calls Shippo's test API, buys and voids test labels): put a `shippo_test_` key in
`SHIPPO_API_KEY` (environment or `packages/payments/.env`) and run
`pnpm --filter @shopnetic/payments carrier:probe`. It refuses a missing or live key and never prints
the key, an address or a phone. Results are in `plan/50` section 4.5a, "Probe results".
