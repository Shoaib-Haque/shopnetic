-- RT0 Migration A (RT-T1, RT-T2, RT-T3, RT-T6): Return requests, lines, events, and buyer wallet.
-- Expand-only; no existing data modified.

CREATE TYPE "orders"."ReturnStatus" AS ENUM (
  'requested',
  'approved',
  'pickup_assigned',
  'in_transit',
  'received',
  'accepted',
  'rejected',
  'under_review',
  'sending_back',
  'refunded',
  'replacement_sent',
  'closed',
  'cancelled'
);

CREATE TYPE "orders"."ReturnResolution" AS ENUM ('refund', 'replace');
CREATE TYPE "orders"."ReturnReasonKind" AS ENUM ('seller_fault', 'changed_mind');
CREATE TYPE "orders"."ReturnReason" AS ENUM (
  'damaged',
  'defective',
  'wrong_item',
  'not_as_described',
  'missing_parts',
  'no_longer_needed',
  'ordered_by_mistake',
  'better_price'
);
CREATE TYPE "orders"."ReturnInspection" AS ENUM ('resellable', 'damaged', 'rejected');
CREATE TYPE "orders"."ReturnFeePayer" AS ENUM ('buyer', 'seller');

CREATE TABLE IF NOT EXISTS "orders"."return_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "return_number" VARCHAR(20) NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "buyer_account_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "status" "orders"."ReturnStatus" NOT NULL DEFAULT 'requested',
  "resolution" "orders"."ReturnResolution" NOT NULL,
  "reason_kind" "orders"."ReturnReasonKind" NOT NULL,
  "return_code_hash" VARCHAR(128),
  "pickup_fee_minor" BIGINT NOT NULL DEFAULT 0,
  "pickup_fee_payer" "orders"."ReturnFeePayer",
  "seller_deadline_at" TIMESTAMPTZ(6),
  "escalation_deadline_at" TIMESTAMPTZ(6),
  "dispute_id" UUID,
  "refund_id" UUID,
  "wallet_entry_id" UUID,
  "replacement_sub_order_id" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "picked_up_at" TIMESTAMPTZ(6),
  "received_at" TIMESTAMPTZ(6),
  "decided_at" TIMESTAMPTZ(6),
  "closed_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "return_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "return_request_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"."order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "return_request_sub_order_id_fkey"
    FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "return_request_return_number_key"
  ON "orders"."return_request"("return_number");
CREATE INDEX IF NOT EXISTS "return_request_order_id_idx"
  ON "orders"."return_request"("order_id");
CREATE INDEX IF NOT EXISTS "return_request_sub_order_id_idx"
  ON "orders"."return_request"("sub_order_id");
CREATE INDEX IF NOT EXISTS "return_request_buyer_created_idx"
  ON "orders"."return_request"("buyer_account_id", "created_at");
CREATE INDEX IF NOT EXISTS "return_request_seller_status_idx"
  ON "orders"."return_request"("seller_id", "status");
CREATE INDEX IF NOT EXISTS "return_request_status_deadline_idx"
  ON "orders"."return_request"("status", "seller_deadline_at");

CREATE TABLE IF NOT EXISTS "orders"."return_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "return_id" UUID NOT NULL,
  "order_line_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL,
  "reason" "orders"."ReturnReason" NOT NULL,
  "note" VARCHAR(500),
  "photos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "inspection" "orders"."ReturnInspection",
  "inspection_note" VARCHAR(500),
  "inspection_photos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "is_open" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "return_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "return_line_qty_positive" CHECK ("qty" > 0),
  CONSTRAINT "return_line_return_id_fkey"
    FOREIGN KEY ("return_id") REFERENCES "orders"."return_request"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "return_line_order_line_id_fkey"
    FOREIGN KEY ("order_line_id") REFERENCES "orders"."order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "return_line_return_id_idx"
  ON "orders"."return_line"("return_id");
CREATE INDEX IF NOT EXISTS "return_line_order_line_id_idx"
  ON "orders"."return_line"("order_line_id");
CREATE UNIQUE INDEX IF NOT EXISTS "return_line_one_open_per_order_line_idx"
  ON "orders"."return_line"("order_line_id")
  WHERE "is_open" = true;

CREATE TABLE IF NOT EXISTS "orders"."return_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "return_id" UUID NOT NULL,
  "type" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "actor_type" "orders"."ActorType",
  "actor_account_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "return_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "return_event_return_id_fkey"
    FOREIGN KEY ("return_id") REFERENCES "orders"."return_request"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "return_event_return_created_idx"
  ON "orders"."return_event"("return_id", "created_at");

CREATE TYPE "payment"."WalletEntryKind" AS ENUM (
  'credit_refund',
  'spend',
  'spend_reversal',
  'cashout'
);

CREATE TYPE "payment"."WalletCashoutStatus" AS ENUM (
  'requested',
  'paid',
  'cancelled'
);

CREATE TABLE IF NOT EXISTS "payment"."wallet_entry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "buyer_account_id" UUID NOT NULL,
  "kind" "payment"."WalletEntryKind" NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "ref_type" VARCHAR(32) NOT NULL,
  "ref_id" UUID NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_entry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wallet_entry_buyer_created_idx"
  ON "payment"."wallet_entry"("buyer_account_id", "created_at");
CREATE INDEX IF NOT EXISTS "wallet_entry_ref_idx"
  ON "payment"."wallet_entry"("ref_type", "ref_id");

CREATE TABLE IF NOT EXISTS "payment"."wallet_cashout_request" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "buyer_account_id" UUID NOT NULL,
  "amount_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "status" "payment"."WalletCashoutStatus" NOT NULL DEFAULT 'requested',
  "reference" VARCHAR(128),
  "paid_at" TIMESTAMPTZ(6),
  "admin_account_id" UUID,
  "wallet_entry_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "wallet_cashout_request_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "wallet_cashout_request_amount_positive" CHECK ("amount_minor" > 0)
);

CREATE INDEX IF NOT EXISTS "wallet_cashout_buyer_created_idx"
  ON "payment"."wallet_cashout_request"("buyer_account_id", "created_at");
CREATE INDEX IF NOT EXISTS "wallet_cashout_status_created_idx"
  ON "payment"."wallet_cashout_request"("status", "created_at");

ALTER TABLE "orders"."sub_order"
  ADD COLUMN IF NOT EXISTS "wallet_paid_minor" BIGINT NOT NULL DEFAULT 0;
