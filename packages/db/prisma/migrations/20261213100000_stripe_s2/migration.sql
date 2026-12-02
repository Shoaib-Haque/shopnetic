-- Migration: 20261213100000_stripe_s2
-- Stripe payments S2 (plan/44 SP-T14, SP-T16):
-- 1. Create payment.saved_card table
-- 2. Create payment.stripe_customer_cleanup table

CREATE TABLE IF NOT EXISTS "payment"."saved_card" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "provider_pm_ref" VARCHAR(128) NOT NULL,
  "fingerprint" VARCHAR(128),
  "brand" VARCHAR(32) NOT NULL,
  "last4" VARCHAR(4) NOT NULL,
  "exp_month" INTEGER NOT NULL,
  "exp_year" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "saved_card_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "saved_card_provider_pm_ref_key"
  ON "payment"."saved_card"("provider_pm_ref");

CREATE INDEX IF NOT EXISTS "saved_card_account_id_idx"
  ON "payment"."saved_card"("account_id");

CREATE INDEX IF NOT EXISTS "saved_card_account_fingerprint_idx"
  ON "payment"."saved_card"("account_id", "fingerprint");

CREATE TABLE IF NOT EXISTS "payment"."stripe_customer_cleanup" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "customer_ref" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "done_at" TIMESTAMPTZ(6),

  CONSTRAINT "stripe_customer_cleanup_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "stripe_customer_cleanup_customer_ref_key"
  ON "payment"."stripe_customer_cleanup"("customer_ref");

CREATE INDEX IF NOT EXISTS "stripe_customer_cleanup_done_at_created_at_idx"
  ON "payment"."stripe_customer_cleanup"("done_at", "created_at");
