-- SH4a (plan/50 SH-T50): journal types for carrier labels, each ALTER TYPE in this migration only.
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'carrier_label';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'carrier_label_void';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'carrier_adjustment';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'carrier_bill_paid';
