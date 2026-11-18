-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "cart";

-- CreateEnum
CREATE TYPE "cart"."CartStatus" AS ENUM ('active', 'ordered', 'abandoned', 'merged');

-- CreateEnum
CREATE TYPE "cart"."CartItemAlertChangeType" AS ENUM ('price_decreased', 'price_increased', 'out_of_stock', 'qty_reduced', 'listing_paused', 'listing_removed', 'product_removed', 'seller_suspended', 'option_changed');

-- CreateEnum
CREATE TYPE "cart"."CartItemAlertSeverity" AS ENUM ('info', 'action_required', 'blocking');

-- CreateTable
CREATE TABLE "cart"."cart" (
    "id" UUID NOT NULL,
    "account_id" UUID,
    "anon_token_hash" VARCHAR(64),
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "status" "cart"."CartStatus" NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "cart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart"."cart_item" (
    "id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "added_price_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cart_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart"."saved_item" (
    "id" UUID NOT NULL,
    "account_id" UUID,
    "anon_token_hash" VARCHAR(64),
    "offer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "saved_price_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "saved_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart"."cart_item_alert" (
    "id" UUID NOT NULL,
    "cart_id" UUID,
    "cart_item_id" UUID,
    "saved_item_id" UUID,
    "change_type" "cart"."CartItemAlertChangeType" NOT NULL,
    "severity" "cart"."CartItemAlertSeverity" NOT NULL,
    "old_value" JSONB NOT NULL,
    "new_value" JSONB NOT NULL,
    "first_shown_at" TIMESTAMPTZ(6),
    "acknowledged_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "superseded_by_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cart_item_alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart"."outbox" (
    "id" UUID NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "headers" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cart_account_id_idx" ON "cart"."cart"("account_id");

-- CreateIndex
CREATE INDEX "cart_anon_token_hash_idx" ON "cart"."cart"("anon_token_hash");

-- CreateIndex
CREATE INDEX "cart_status_updated_idx" ON "cart"."cart"("status", "updated_at");

-- CreateIndex
CREATE INDEX "cart_item_cart_seller_idx" ON "cart"."cart_item"("cart_id", "seller_id");

-- CreateIndex
CREATE UNIQUE INDEX "cart_item_cart_offer_uq" ON "cart"."cart_item"("cart_id", "offer_id");

-- CreateIndex
CREATE INDEX "saved_item_account_idx" ON "cart"."saved_item"("account_id");

-- CreateIndex
CREATE INDEX "saved_item_anon_token_hash_idx" ON "cart"."saved_item"("anon_token_hash");

-- CreateIndex
CREATE INDEX "cart_item_alert_unacked_idx" ON "cart"."cart_item_alert"("cart_id", "acknowledged_at");

-- CreateIndex
CREATE INDEX "outbox_published_at_idx" ON "cart"."outbox"("published_at");

-- AddForeignKey
ALTER TABLE "cart"."cart_item" ADD CONSTRAINT "cart_item_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "cart"."cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart"."cart_item_alert" ADD CONSTRAINT "cart_item_alert_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "cart"."cart"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart"."cart_item_alert" ADD CONSTRAINT "cart_item_alert_cart_item_id_fkey" FOREIGN KEY ("cart_item_id") REFERENCES "cart"."cart_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart"."cart_item_alert" ADD CONSTRAINT "cart_item_alert_saved_item_id_fkey" FOREIGN KEY ("saved_item_id") REFERENCES "cart"."saved_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique indexes: Exactly one active cart per account / per guest
CREATE UNIQUE INDEX "cart_active_account_uq"
  ON "cart"."cart" ("account_id")
  WHERE "status" = 'active' AND "account_id" IS NOT NULL;

CREATE UNIQUE INDEX "cart_active_anon_uq"
  ON "cart"."cart" ("anon_token_hash")
  WHERE "status" = 'active' AND "anon_token_hash" IS NOT NULL;

-- Saved item uniqueness
CREATE UNIQUE INDEX "saved_item_account_offer_uq"
  ON "cart"."saved_item" ("account_id", "offer_id")
  WHERE "account_id" IS NOT NULL;

CREATE UNIQUE INDEX "saved_item_anon_offer_uq"
  ON "cart"."saved_item" ("anon_token_hash", "offer_id")
  WHERE "anon_token_hash" IS NOT NULL;

-- Check constraint: CartItemAlert targets exactly one of cart_item_id OR saved_item_id
ALTER TABLE "cart"."cart_item_alert"
  ADD CONSTRAINT "cart_item_alert_target_check"
  CHECK (
    ("cart_item_id" IS NOT NULL AND "saved_item_id" IS NULL) OR
    ("cart_item_id" IS NULL AND "saved_item_id" IS NOT NULL)
  );
