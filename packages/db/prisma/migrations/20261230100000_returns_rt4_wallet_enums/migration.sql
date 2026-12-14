-- plan/47 RT4: enum values for the buyer wallet, each ALTER TYPE in this migration only.
ALTER TYPE "ledger"."LedgerOwnerType" ADD VALUE IF NOT EXISTS 'buyer';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'wallet_spend';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'wallet_spend_reversal';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'wallet_cashout';
