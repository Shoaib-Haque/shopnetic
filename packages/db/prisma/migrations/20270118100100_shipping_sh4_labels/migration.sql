-- SH4a (plan/50 SH-T35, SH-T36, SH-T41, SH-T43, SH-T50): carrier labels. Expand-only.

CREATE TYPE "shipping"."LabelKind" AS ENUM ('outbound', 'return', 'send_back');
CREATE TYPE "shipping"."LabelStatus" AS ENUM (
  'pending',
  'buying',
  'bought',
  'failed',
  'void_pending',
  'voided',
  'void_refused'
);

-- One label bought (or being bought) from the carrier service. Ids of parcels, sub-orders, sellers
-- and captures are id-only: those rows are never deleted while a label points at them.
CREATE TABLE "shipping"."label" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" "shipping"."LabelKind" NOT NULL DEFAULT 'outbound',
  "parcel_id" UUID,
  "sub_order_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "status" "shipping"."LabelStatus" NOT NULL DEFAULT 'pending',
  "provider" VARCHAR(16) NOT NULL,
  -- Provider ids: the quote, the chosen rate, the bought label and the void request.
  "shipment_ref" VARCHAR(64),
  "rate_ref" VARCHAR(64) NOT NULL,
  "transaction_ref" VARCHAR(64),
  "void_ref" VARCHAR(64),
  "carrier" VARCHAR(40) NOT NULL,
  "service" VARCHAR(80) NOT NULL,
  "est_days" INTEGER,
  "tracking_no" VARCHAR(64),
  "tracking_url" VARCHAR(500),
  "cost_minor" BIGINT NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "weight_g" INTEGER NOT NULL,
  "length_mm" INTEGER NOT NULL,
  "width_mm" INTEGER NOT NULL,
  "height_mm" INTEGER NOT NULL,
  -- The provider's file link (short-lived) until the file is copied to our storage.
  "provider_file_url" VARCHAR(1000),
  "file_key" VARCHAR(255),
  "file_deleted_at" TIMESTAMPTZ(6),
  -- The capture that paid the seller part when this label started it (SH-T37 step 2).
  "capture_id" UUID,
  "failure_code" VARCHAR(48),
  "tries" INTEGER NOT NULL DEFAULT 0,
  -- Looks into the provider's label list while the answer of a purchase is unknown (SH-T39).
  "lookups" INTEGER NOT NULL DEFAULT 0,
  "next_try_at" TIMESTAMPTZ(6),
  "created_by" UUID,
  "bought_at" TIMESTAMPTZ(6),
  "failed_at" TIMESTAMPTZ(6),
  "void_requested_at" TIMESTAMPTZ(6),
  "voided_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "label_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "label_amounts_check" CHECK ("cost_minor" >= 0 AND "tries" >= 0 AND "lookups" >= 0),
  CONSTRAINT "label_weight_check" CHECK ("weight_g" BETWEEN 1 AND 68000),
  CONSTRAINT "label_size_check" CHECK (
    "length_mm" BETWEEN 10 AND 2740 AND "width_mm" BETWEEN 10 AND 2740
    AND "height_mm" BETWEEN 10 AND 2740
  ),
  CONSTRAINT "label_outbound_parcel_check" CHECK ("kind" <> 'outbound' OR "parcel_id" IS NOT NULL),
  CONSTRAINT "label_bought_check" CHECK (
    "status" NOT IN ('bought', 'void_pending', 'voided', 'void_refused')
    OR ("transaction_ref" IS NOT NULL AND "bought_at" IS NOT NULL)
  )
);

-- At most one open label per box (SH-T35): waiting for the card, being bought, or bought.
CREATE UNIQUE INDEX "label_one_open_per_parcel_key"
  ON "shipping"."label" ("parcel_id")
  WHERE "status" IN ('pending', 'buying', 'bought');
CREATE UNIQUE INDEX "label_provider_transaction_key"
  ON "shipping"."label" ("provider", "transaction_ref");
CREATE INDEX "label_parcel_id_idx" ON "shipping"."label" ("parcel_id");
CREATE INDEX "label_sub_order_id_idx" ON "shipping"."label" ("sub_order_id");
CREATE INDEX "label_seller_created_idx" ON "shipping"."label" ("seller_id", "created_at");
-- The label job (SH-T39, SH-T40) and the daily void job (SH-T49).
CREATE INDEX "label_open_next_try_idx"
  ON "shipping"."label" ("next_try_at")
  WHERE "status" IN ('pending', 'buying');
CREATE INDEX "label_void_pending_idx"
  ON "shipping"."label" ("void_requested_at")
  WHERE "status" = 'void_pending';
CREATE INDEX "label_status_created_idx" ON "shipping"."label" ("status", "created_at");

-- Upper limit for one label (SH-T43), $50.00 at the start.
ALTER TABLE "orders"."platform_shipping"
  ADD COLUMN "label_max_minor" BIGINT NOT NULL DEFAULT 5000,
  ADD CONSTRAINT "platform_shipping_label_max_check" CHECK ("label_max_minor" > 0);

-- Ledger accounts for carrier costs (SH-T50).
INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES (gen_random_uuid(), 'carrier_cost_expense', 'expense', 'platform', 'USD', now()),
       (gen_random_uuid(), 'carrier_payable', 'liability', 'platform', 'USD', now()),
       (gen_random_uuid(), 'carrier_paid_clearing', 'asset', 'platform', 'USD', now())
ON CONFLICT ("code") DO NOTHING;
