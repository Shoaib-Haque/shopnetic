-- C6b journal types (plan/34 CI1, EX1). Own migration: a new enum value cannot be used in the
-- transaction that adds it.
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'points_checkin';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'points_expire';
