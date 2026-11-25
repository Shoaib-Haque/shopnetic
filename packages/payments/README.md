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
