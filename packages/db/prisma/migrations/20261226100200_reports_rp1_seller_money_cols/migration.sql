-- RP1: Seller money ledger columns for commission reversals and lost chargebacks posted on seller accounts.
ALTER TABLE "report"."daily_seller_money"
  ADD COLUMN IF NOT EXISTS "commission_reversal_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "chargeback_lost_minor" BIGINT NOT NULL DEFAULT 0;
