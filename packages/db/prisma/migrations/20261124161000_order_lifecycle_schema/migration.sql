-- Migration M2: 20261124161000_order_lifecycle_schema
-- New enums, tables, columns, indexes, constraints and data backfill for Order Lifecycle (plan/42 §3)

-- 1. Create new Enums
CREATE TYPE "orders"."PaymentMethodType" AS ENUM ('card', 'cod');
CREATE TYPE "orders"."ActorType" AS ENUM ('buyer', 'seller', 'staff', 'system');
CREATE TYPE "orders"."CancelReason" AS ENUM ('out_of_stock', 'damaged', 'wrong_price', 'cannot_fulfil', 'buyer_request', 'changed_mind', 'late', 'hold_expired', 'capture_failed', 'other');
CREATE TYPE "orders"."DeliveryProofType" AS ENUM ('code', 'override', 'cod_cash');
CREATE TYPE "orders"."DeliveryAttemptOutcome" AS ENUM ('delivered', 'failed', 'refused');
CREATE TYPE "orders"."DeliveryAttemptReason" AS ENUM ('nobody_home', 'wrong_address', 'refused', 'unsafe', 'damaged', 'other');
CREATE TYPE "payment"."PaymentOperationStatus" AS ENUM ('pending', 'succeeded', 'failed');

-- 2. Alter seller.shop
ALTER TABLE "seller"."shop" ADD COLUMN "auto_accept_orders" BOOLEAN NOT NULL DEFAULT false;

-- 3. Alter orders.order
ALTER TABLE "orders"."order" ADD COLUMN "payment_method_type" "orders"."PaymentMethodType" NOT NULL DEFAULT 'card';

-- 4. Alter orders.sub_order
ALTER TABLE "orders"."sub_order"
  ADD COLUMN "ship_by" TIMESTAMPTZ(6),
  ADD COLUMN "confirmed_at" TIMESTAMPTZ(6),
  ADD COLUMN "packed_at" TIMESTAMPTZ(6),
  ADD COLUMN "picked_up_at" TIMESTAMPTZ(6),
  ADD COLUMN "delivered_at" TIMESTAMPTZ(6),
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6),
  ADD COLUMN "returned_at" TIMESTAMPTZ(6),
  ADD COLUMN "late_at" TIMESTAMPTZ(6),
  ADD COLUMN "cancelled_by" "orders"."ActorType",
  ADD COLUMN "cancel_reason" "orders"."CancelReason",
  ADD COLUMN "cancel_note" VARCHAR(500),
  ADD COLUMN "commission_bps" INTEGER,
  ADD COLUMN "commission_minor" BIGINT;

ALTER TABLE "orders"."sub_order"
  ADD CONSTRAINT "sub_order_commission_bps_check" CHECK ("commission_bps" IS NULL OR ("commission_bps" >= 0 AND "commission_bps" <= 10000)),
  ADD CONSTRAINT "sub_order_commission_minor_check" CHECK ("commission_minor" IS NULL OR "commission_minor" >= 0);

CREATE INDEX "sub_order_seller_status_ship_by_idx" ON "orders"."sub_order"("seller_id", "status", "ship_by");
CREATE INDEX "sub_order_status_picked_up_idx" ON "orders"."sub_order"("status", "picked_up_at");

-- 5. Alter orders.order_event
ALTER TABLE "orders"."order_event"
  ADD COLUMN "actor_type" "orders"."ActorType",
  ADD COLUMN "actor_account_id" UUID;

-- 6. Alter payment.authorization
ALTER TABLE "payment"."authorization"
  ADD COLUMN "payment_method_ref" VARCHAR(128),
  ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- 7. Create orders.parcel
CREATE TABLE "orders"."parcel" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "parcel_code" VARCHAR(16),
    "assigned_to" UUID,
    "assigned_at" TIMESTAMPTZ(6),
    "code_hash" VARCHAR(255),
    "code_encrypted" TEXT,
    "code_tries" INTEGER NOT NULL DEFAULT 0,
    "received_by" VARCHAR(100),
    "without_code_reason" VARCHAR(500),
    "flagged_at" TIMESTAMPTZ(6),
    "proof_type" "orders"."DeliveryProofType",
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "parcel_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "parcel_code_tries_check" CHECK ("code_tries" >= 0)
);

CREATE UNIQUE INDEX "parcel_sub_order_id_key" ON "orders"."parcel"("sub_order_id");
CREATE UNIQUE INDEX "parcel_parcel_code_key" ON "orders"."parcel"("parcel_code");
CREATE INDEX "parcel_assigned_to_idx" ON "orders"."parcel"("assigned_to");

ALTER TABLE "orders"."parcel" ADD CONSTRAINT "parcel_sub_order_id_fkey" FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. Create orders.delivery_attempt
CREATE TABLE "orders"."delivery_attempt" (
    "id" UUID NOT NULL,
    "parcel_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "staff_account_id" UUID NOT NULL,
    "outcome" "orders"."DeliveryAttemptOutcome" NOT NULL,
    "reason" "orders"."DeliveryAttemptReason",
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_attempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "delivery_attempt_parcel_attempt_no_key" ON "orders"."delivery_attempt"("parcel_id", "attempt_no");

ALTER TABLE "orders"."delivery_attempt" ADD CONSTRAINT "delivery_attempt_parcel_id_fkey" FOREIGN KEY ("parcel_id") REFERENCES "orders"."parcel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 9. Create payment.capture
CREATE TABLE "payment"."capture" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "authorization_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "status" "payment"."PaymentOperationStatus" NOT NULL DEFAULT 'pending',
    "provider_ref" VARCHAR(128),
    "failure_code" VARCHAR(64),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "capture_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "capture_amount_minor_check" CHECK ("amount_minor" > 0),
    CONSTRAINT "capture_attempts_check" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "capture_sub_order_id_key" ON "payment"."capture"("sub_order_id");
CREATE UNIQUE INDEX "capture_idempotency_key_key" ON "payment"."capture"("idempotency_key");
CREATE INDEX "payment_capture_status_updated_idx" ON "payment"."capture"("status", "updated_at");

ALTER TABLE "payment"."capture" ADD CONSTRAINT "capture_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "payment"."authorization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 10. Create payment.refund
CREATE TABLE "payment"."refund" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "authorization_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "status" "payment"."PaymentOperationStatus" NOT NULL DEFAULT 'pending',
    "reason" VARCHAR(64),
    "provider_ref" VARCHAR(128),
    "failure_code" VARCHAR(64),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refund_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "refund_amount_minor_check" CHECK ("amount_minor" > 0),
    CONSTRAINT "refund_attempts_check" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "refund_idempotency_key_key" ON "payment"."refund"("idempotency_key");
CREATE INDEX "payment_refund_status_updated_idx" ON "payment"."refund"("status", "updated_at");
CREATE INDEX "payment_refund_sub_order_idx" ON "payment"."refund"("sub_order_id");

ALTER TABLE "payment"."refund" ADD CONSTRAINT "refund_authorization_id_fkey" FOREIGN KEY ("authorization_id") REFERENCES "payment"."authorization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 11. Data backfill
UPDATE "orders"."sub_order"
SET "ship_by" = "created_at" + ("handling_days" * interval '1 day')
WHERE "ship_by" IS NULL;

UPDATE "inventory"."offer"
SET "handling_days" = 5
WHERE "handling_days" > 5;
