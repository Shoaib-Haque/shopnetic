-- SH5a (plan/50 SH-T66, SH-D7): cancel reason `carrier_lost` and journal type `carrier_loss`.
ALTER TYPE "orders"."CancelReason" ADD VALUE IF NOT EXISTS 'carrier_lost';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'carrier_loss';
