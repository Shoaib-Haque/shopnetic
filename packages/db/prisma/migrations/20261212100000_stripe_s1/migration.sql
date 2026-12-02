-- Migration: 20261212100000_stripe_s1
-- Stripe payments S1 (plan/44 SP-T9, SP-T13, SP-T17, SP-T19):
-- 1. Add card_fee to LedgerJournalType enum and card_fee_expense platform account
-- 2. Add fee_minor and charge_ref to payment.capture
-- 3. Create payment.stripe_customer table
-- 4. Create payment.CheckoutAuthorizationStatus enum and payment.checkout_authorization table

-- 1. Ledger: card_fee journal type and card_fee_expense account
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'card_fee';

INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES (
  gen_random_uuid(),
  'card_fee_expense',
  'expense',
  'platform',
  'USD',
  now()
)
ON CONFLICT ("code") DO NOTHING;

-- 2. payment.capture: fee_minor and charge_ref
ALTER TABLE "payment"."capture"
  ADD COLUMN IF NOT EXISTS "fee_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "charge_ref" VARCHAR(128);

-- 3. payment.stripe_customer
CREATE TABLE IF NOT EXISTS "payment"."stripe_customer" (
  "account_id" UUID NOT NULL,
  "customer_ref" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "stripe_customer_pkey" PRIMARY KEY ("account_id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "stripe_customer_customer_ref_key"
  ON "payment"."stripe_customer"("customer_ref");

-- 4. payment.checkout_authorization
DO $$ BEGIN
  CREATE TYPE "payment"."CheckoutAuthorizationStatus" AS ENUM (
    'pending',
    'requires_action',
    'authorized',
    'declined',
    'cancelled',
    'used'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "payment"."checkout_authorization" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "session_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "provider" "payment"."PaymentProviderType" NOT NULL,
  "provider_ref" VARCHAR(128) NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "payment_method_ref" VARCHAR(128),
  "status" "payment"."CheckoutAuthorizationStatus" NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "checkout_authorization_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "checkout_auth_session_seller_key"
  ON "payment"."checkout_authorization"("session_id", "seller_id");

CREATE INDEX IF NOT EXISTS "checkout_auth_session_status_idx"
  ON "payment"."checkout_authorization"("session_id", "status");
