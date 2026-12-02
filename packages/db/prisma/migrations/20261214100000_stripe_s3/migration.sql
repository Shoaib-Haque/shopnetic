-- Migration: 20261214100000_stripe_s3
-- Stripe payments S3 (plan/44 SP-T20, SP-T23, SP-T24, S2-L2):
-- 1. Add attempts + last_attempt_at to payment.stripe_customer_cleanup
-- 2. Create payment.provider_event table
-- 3. Create payment.chargeback table
-- 4. Add chargeback_opened, chargeback_won, chargeback_lost to ledger.LedgerJournalType
-- 5. Insert platform ledger accounts chargeback_hold and dispute_fee_expense

ALTER TABLE "payment"."stripe_customer_cleanup"
  ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_attempt_at" TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS "stripe_customer_cleanup_retry_idx"
  ON "payment"."stripe_customer_cleanup"("done_at", "attempts", "last_attempt_at", "created_at");

CREATE TABLE IF NOT EXISTS "payment"."provider_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "event_ref" VARCHAR(128) NOT NULL,
  "type" VARCHAR(128) NOT NULL,
  "account_ref" VARCHAR(128),
  "livemode" BOOLEAN NOT NULL DEFAULT false,
  "payload" JSONB NOT NULL,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "processed_at" TIMESTAMPTZ(6),
  "error" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "provider_event_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "provider_event_event_ref_key"
  ON "payment"."provider_event"("event_ref");

CREATE INDEX IF NOT EXISTS "provider_event_processed_at_idx"
  ON "payment"."provider_event"("processed_at");

CREATE TABLE IF NOT EXISTS "payment"."chargeback" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "dispute_ref" VARCHAR(128) NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "capture_id" UUID NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "fee_minor" BIGINT NOT NULL DEFAULT 0,
  "reason" VARCHAR(64) NOT NULL,
  "status" VARCHAR(64) NOT NULL,
  "evidence_due_by" TIMESTAMPTZ(6),
  "opened_at" TIMESTAMPTZ(6) NOT NULL,
  "closed_at" TIMESTAMPTZ(6),
  "outcome" VARCHAR(16),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "chargeback_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "chargeback_dispute_ref_key"
  ON "payment"."chargeback"("dispute_ref");

CREATE INDEX IF NOT EXISTS "chargeback_sub_order_id_idx"
  ON "payment"."chargeback"("sub_order_id");

CREATE INDEX IF NOT EXISTS "chargeback_sub_order_closed_at_idx"
  ON "payment"."chargeback"("sub_order_id", "closed_at");

ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'chargeback_opened';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'chargeback_won';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'chargeback_lost';

INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES
  (gen_random_uuid(), 'chargeback_hold', 'asset', 'platform', 'USD', now()),
  (gen_random_uuid(), 'dispute_fee_expense', 'expense', 'platform', 'USD', now())
ON CONFLICT ("code") DO NOTHING;
