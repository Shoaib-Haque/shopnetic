-- Loyalty points journal types (plan/34 C6a LP6). In its own migration: a new enum value cannot
-- be used in the transaction that adds it.
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'points_earn';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'points_earn_reversal';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'points_adjust';
