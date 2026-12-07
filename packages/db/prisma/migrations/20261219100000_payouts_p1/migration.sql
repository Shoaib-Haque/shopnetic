-- Migration: 20261219100000_payouts_p1
-- Seller payouts P1 (plan/45 PO-T2, PO-T18 – PO-T19). Expand-only.
-- 1. New ledger journal types for reserves, owed offsets, payouts and Stripe top-ups.
-- 2. payment.payout_control (single row: the global pause switch).
-- 3. payment.seller_payout_setting (hold, reserve, owed_since, bank_changed_at per seller).
-- 4. payment.reserve_hold (one held slice per escrow release).
-- 5. payment.payout_run and payment.seller_payout (filled by the weekly run in P2).
-- 6. payment.payout_terms (+ version 1, draft text) and payment.payout_terms_acceptance.

ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'reserve_hold';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'reserve_release';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'owed_offset';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'payout_transfer';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'payout_transfer_reversal';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'payout_outside';
ALTER TYPE "ledger"."LedgerJournalType" ADD VALUE IF NOT EXISTS 'stripe_topup';

CREATE TABLE IF NOT EXISTS "payment"."payout_control" (
  "id" SMALLINT NOT NULL DEFAULT 1,
  "paused" BOOLEAN NOT NULL DEFAULT false,
  "paused_reason" VARCHAR(500),
  "paused_by" UUID,
  "paused_at" TIMESTAMPTZ(6),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),

  CONSTRAINT "payout_control_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payout_control_single_row" CHECK ("id" = 1)
);

INSERT INTO "payment"."payout_control" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "payment"."seller_payout_setting" (
  "seller_id" UUID NOT NULL,
  "hold" BOOLEAN NOT NULL DEFAULT false,
  "hold_reason" VARCHAR(500),
  "held_by" UUID,
  "held_at" TIMESTAMPTZ(6),
  "reserve_percent" SMALLINT NOT NULL DEFAULT 0,
  "reserve_days" SMALLINT,
  "reserve_reason" VARCHAR(500),
  "owed_since" TIMESTAMPTZ(6),
  "bank_changed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),

  CONSTRAINT "seller_payout_setting_pkey" PRIMARY KEY ("seller_id"),
  CONSTRAINT "seller_payout_setting_reserve_percent_range" CHECK ("reserve_percent" BETWEEN 0 AND 50),
  CONSTRAINT "seller_payout_setting_reserve_days_range" CHECK ("reserve_days" IS NULL OR "reserve_days" BETWEEN 1 AND 180),
  CONSTRAINT "seller_payout_setting_reserve_days_needed" CHECK ("reserve_percent" = 0 OR "reserve_days" IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS "payment"."reserve_hold" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "seller_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "release_at" TIMESTAMPTZ(6) NOT NULL,
  "released_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "reserve_hold_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reserve_hold_amount_positive" CHECK ("amount_minor" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "reserve_hold_sub_order_id_key" ON "payment"."reserve_hold"("sub_order_id");
CREATE INDEX IF NOT EXISTS "reserve_hold_due_idx" ON "payment"."reserve_hold"("released_at", "release_at");
CREATE INDEX IF NOT EXISTS "reserve_hold_seller_id_idx" ON "payment"."reserve_hold"("seller_id");

CREATE TYPE "payment"."PayoutRunStatus" AS ENUM ('running', 'done', 'failed', 'paused');
CREATE TYPE "payment"."PayoutMethod" AS ENUM ('stripe_transfer', 'outside_stripe');
CREATE TYPE "payment"."SellerPayoutStatus" AS ENUM ('pending', 'sent', 'failed', 'reversed');

CREATE TABLE IF NOT EXISTS "payment"."payout_run" (
  "week" DATE NOT NULL,
  "status" "payment"."PayoutRunStatus" NOT NULL,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(6),
  "sellers_paid" INTEGER NOT NULL DEFAULT 0,
  "total_minor" BIGINT NOT NULL DEFAULT 0,
  "skipped" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "error_code" VARCHAR(64),

  CONSTRAINT "payout_run_pkey" PRIMARY KEY ("week")
);

CREATE TABLE IF NOT EXISTS "payment"."seller_payout" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "run_week" DATE,
  "seller_id" UUID NOT NULL,
  "method" "payment"."PayoutMethod" NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "status" "payment"."SellerPayoutStatus" NOT NULL,
  "stripe_transfer_ref" VARCHAR(128),
  "idempotency_key" VARCHAR(128) NOT NULL,
  "failure_code" VARCHAR(64),
  "reference" VARCHAR(100),
  "note" VARCHAR(500),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),

  CONSTRAINT "seller_payout_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "seller_payout_amount_positive" CHECK ("amount_minor" > 0),
  CONSTRAINT "seller_payout_outside_needs_reference" CHECK ("method" <> 'outside_stripe' OR ("reference" IS NOT NULL AND "created_by" IS NOT NULL)),
  CONSTRAINT "seller_payout_run_week_fkey" FOREIGN KEY ("run_week") REFERENCES "payment"."payout_run"("week") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "seller_payout_stripe_transfer_ref_key" ON "payment"."seller_payout"("stripe_transfer_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "seller_payout_idempotency_key_key" ON "payment"."seller_payout"("idempotency_key");
-- One Stripe transfer per seller per weekly run (plan/45 PO-T34: a second run in the same week sends nothing new).
CREATE UNIQUE INDEX IF NOT EXISTS "seller_payout_one_transfer_per_run" ON "payment"."seller_payout"("run_week", "seller_id") WHERE "method" = 'stripe_transfer' AND "run_week" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "seller_payout_seller_created_idx" ON "payment"."seller_payout"("seller_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "seller_payout_status_idx" ON "payment"."seller_payout"("status");

CREATE TABLE IF NOT EXISTS "payment"."payout_terms" (
  "version" INTEGER NOT NULL,
  "effective_at" TIMESTAMPTZ(6) NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "payout_terms_pkey" PRIMARY KEY ("version"),
  CONSTRAINT "payout_terms_version_positive" CHECK ("version" > 0)
);

CREATE TABLE IF NOT EXISTS "payment"."payout_terms_acceptance" (
  "seller_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "accepted_by" UUID NOT NULL,
  "accepted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT date_trunc('milliseconds', now()),

  CONSTRAINT "payout_terms_acceptance_pkey" PRIMARY KEY ("seller_id", "version"),
  CONSTRAINT "payout_terms_acceptance_version_fkey" FOREIGN KEY ("version") REFERENCES "payment"."payout_terms"("version") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Version 1 is a DRAFT: replace it with the real terms (a new version in a new migration) before live mode.
INSERT INTO "payment"."payout_terms" ("version", "effective_at", "body") VALUES (
  1,
  '2026-12-07T00:00:00Z',
  E'# Shopnetic payout terms (version 1, draft)\n\n'
    || E'**Draft — replace with the real terms before live mode.**\n\n'
    || E'1. Shopnetic pays you your share of each delivered order 7 days after delivery (for cash on delivery, after the cash is handed in), less the commission and any discounts you fund.\n'
    || E'2. Payouts are sent once a week to your Stripe account when the amount you can be paid is at least $10.00. Stripe then pays your bank on its own schedule.\n'
    || E'3. Shopnetic may hold back part of your earnings as a reserve for a set number of days, or hold your payouts, and will tell you why.\n'
    || E'4. If you owe Shopnetic money (for example after a lost chargeback on an order you were already paid for), it is taken from your next payouts.\n'
    || E'5. You need a Stripe account that is ready for payouts. Stripe\'s own terms also apply.\n'
) ON CONFLICT ("version") DO NOTHING;
