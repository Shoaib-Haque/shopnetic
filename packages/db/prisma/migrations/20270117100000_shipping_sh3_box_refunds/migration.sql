-- SH3 (plan/50 SH-T16 to SH-T18): refund, cancel and split one box of a seller part.

-- A refund of one box. NULL together with `return_id`: a refund of the whole seller part.
ALTER TABLE "payment"."refund" ADD COLUMN "parcel_id" UUID;
CREATE UNIQUE INDEX "payment_refund_parcel_id_key" ON "payment"."refund" ("parcel_id");
ALTER TABLE "payment"."refund" ADD CONSTRAINT "payment_refund_one_source_check"
  CHECK ("return_id" IS NULL OR "parcel_id" IS NULL);

-- What a box refund gives back per order line (a return keeps this on `orders.return_line`).
CREATE TABLE "payment"."refund_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "refund_id" UUID NOT NULL,
  -- Id-only: order lines are never deleted.
  "order_line_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL,
  "gross_minor" BIGINT NOT NULL,
  "items_minor" BIGINT NOT NULL,
  "platform_minor" BIGINT NOT NULL,
  "tax_minor" BIGINT NOT NULL,
  "commission_minor" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "refund_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "refund_line_refund_id_fkey" FOREIGN KEY ("refund_id")
    REFERENCES "payment"."refund" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "refund_line_qty_check" CHECK ("qty" > 0),
  CONSTRAINT "refund_line_amounts_check" CHECK (
    "gross_minor" >= 0 AND "items_minor" >= 0 AND "platform_minor" >= 0
    AND "tax_minor" >= 0 AND "commission_minor" >= 0
  )
);
CREATE UNIQUE INDEX "refund_line_refund_order_line_key"
  ON "payment"."refund_line" ("refund_id", "order_line_id");
CREATE INDEX "refund_line_order_line_id_idx" ON "payment"."refund_line" ("order_line_id");

-- A box cancelled by itself, and a box made by "Send the rest later" (it cannot be split again).
ALTER TABLE "orders"."parcel"
  ADD COLUMN "cancelled_by" "orders"."ActorType",
  ADD COLUMN "cancel_reason" "orders"."CancelReason",
  ADD COLUMN "split_from_id" UUID;
