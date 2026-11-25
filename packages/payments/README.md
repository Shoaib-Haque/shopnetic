# @shopnetic/payments

Money code shared by `apps/api` and `apps/workers`, so both post to the ledger in the same way
(`plan/42-order-lifecycle.md` sections 4 and 5, `plan/13`).

- `postJournal` writes one balanced journal inside the caller's transaction. The same
  (type, refType, refId) again writes nothing; with other lines it throws.
- `saleJournal`, `commissionJournal`, `refundJournal`, ... build the lines.
- The ledger is append-only in the database. Correct a mistake with `postReversal`.

Tests: `pnpm --filter @shopnetic/payments test`, and `test:integration` (needs `DATABASE_URL`;
its ledger rows cannot be deleted).
