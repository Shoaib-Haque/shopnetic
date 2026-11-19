-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "orders";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "payment";

-- CreateEnum
CREATE TYPE "inventory"."StockReservationStatus" AS ENUM ('held', 'committed', 'released');

-- CreateEnum
CREATE TYPE "orders"."CheckoutSessionStatus" AS ENUM ('open', 'placed', 'abandoned', 'expired');

-- CreateEnum
CREATE TYPE "orders"."OrderStatus" AS ENUM ('placed');

-- CreateEnum
CREATE TYPE "orders"."SubOrderStatus" AS ENUM ('pending');

-- CreateEnum
CREATE TYPE "payment"."PaymentProviderType" AS ENUM ('fake', 'stripe');

-- CreateEnum
CREATE TYPE "payment"."PaymentAuthorizationStatus" AS ENUM ('authorized', 'declined', 'voided');

-- CreateTable: identity.address
CREATE TABLE "identity"."address" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "full_name" VARCHAR(100) NOT NULL,
    "line1" VARCHAR(100) NOT NULL,
    "line2" VARCHAR(100),
    "city" VARCHAR(60) NOT NULL,
    "state" CHAR(2) NOT NULL,
    "postal_code" VARCHAR(10) NOT NULL,
    "phone" VARCHAR(20),
    "country" CHAR(2) NOT NULL DEFAULT 'US',
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "address_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "address_full_name_check" CHECK (char_length("full_name") >= 1 AND char_length("full_name") <= 100),
    CONSTRAINT "address_line1_check" CHECK (char_length("line1") >= 1 AND char_length("line1") <= 100),
    CONSTRAINT "address_line2_check" CHECK ("line2" IS NULL OR char_length("line2") <= 100),
    CONSTRAINT "address_city_check" CHECK (char_length("city") >= 1 AND char_length("city") <= 60),
    CONSTRAINT "address_state_check" CHECK ("state" IN ('AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY')),
    CONSTRAINT "address_postal_code_check" CHECK ("postal_code" ~ '^[0-9]{5}(-[0-9]{4})?$'),
    CONSTRAINT "address_phone_check" CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9]\d{1,14}$'),
    CONSTRAINT "address_country_check" CHECK ("country" = 'US')
);

-- CreateTable: seller.shipping_policy
CREATE TABLE "seller"."shipping_policy" (
    "seller_id" UUID NOT NULL,
    "flat_rate_minor" BIGINT NOT NULL,
    "free_over_minor" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shipping_policy_pkey" PRIMARY KEY ("seller_id"),
    CONSTRAINT "shipping_policy_flat_rate_check" CHECK ("flat_rate_minor" >= 0),
    CONSTRAINT "shipping_policy_free_over_check" CHECK ("free_over_minor" IS NULL OR "free_over_minor" > 0),
    CONSTRAINT "shipping_policy_currency_check" CHECK ("currency" = 'USD')
);

-- CreateTable: inventory.stock_reservation
CREATE TABLE "inventory"."stock_reservation" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "stock_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "status" "inventory"."StockReservationStatus" NOT NULL DEFAULT 'held',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_reservation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_reservation_qty_check" CHECK ("qty" > 0)
);

-- CreateTable: orders.checkout_session
CREATE TABLE "orders"."checkout_session" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "status" "orders"."CheckoutSessionStatus" NOT NULL DEFAULT 'open',
    "address_id" UUID,
    "address_snapshot" JSONB,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "items_subtotal_minor" BIGINT NOT NULL DEFAULT 0,
    "shipping_total_minor" BIGINT NOT NULL DEFAULT 0,
    "tax_total_minor" BIGINT NOT NULL DEFAULT 0,
    "grand_total_minor" BIGINT NOT NULL DEFAULT 0,
    "hold_expires_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "order_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "checkout_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable: orders.checkout_line
CREATE TABLE "orders"."checkout_line" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "cart_item_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "title_snapshot" JSONB NOT NULL,
    "media_key" TEXT,
    "seller_name_snapshot" TEXT NOT NULL,

    CONSTRAINT "checkout_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "checkout_line_qty_check" CHECK ("qty" > 0),
    CONSTRAINT "checkout_line_unit_price_check" CHECK ("unit_price_minor" >= 0)
);

-- CreateTable: orders.order
CREATE TABLE "orders"."order" (
    "id" UUID NOT NULL,
    "order_number" VARCHAR(32) NOT NULL,
    "account_id" UUID NOT NULL,
    "checkout_session_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "status" "orders"."OrderStatus" NOT NULL DEFAULT 'placed',
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "items_subtotal_minor" BIGINT NOT NULL,
    "shipping_total_minor" BIGINT NOT NULL,
    "tax_total_minor" BIGINT NOT NULL,
    "grand_total_minor" BIGINT NOT NULL,
    "shipping_address" JSONB NOT NULL,
    "placed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_pkey" PRIMARY KEY ("id")
);

-- CreateTable: orders.sub_order
CREATE TABLE "orders"."sub_order" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "seller_name_snapshot" TEXT NOT NULL,
    "status" "orders"."SubOrderStatus" NOT NULL DEFAULT 'pending',
    "items_subtotal_minor" BIGINT NOT NULL,
    "shipping_minor" BIGINT NOT NULL,
    "tax_minor" BIGINT NOT NULL,
    "total_minor" BIGINT NOT NULL,
    "handling_days" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sub_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable: orders.order_line
CREATE TABLE "orders"."order_line" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "title_snapshot" JSONB NOT NULL,
    "media_key" TEXT,
    "qty" INTEGER NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "line_total_minor" BIGINT NOT NULL,
    "tax_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_line_qty_check" CHECK ("qty" > 0),
    CONSTRAINT "order_line_unit_price_check" CHECK ("unit_price_minor" >= 0)
);

-- CreateTable: orders.order_event
CREATE TABLE "orders"."order_event" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "sub_order_id" UUID,
    "type" VARCHAR(64) NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable: orders.outbox
CREATE TABLE "orders"."outbox" (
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

-- CreateTable: payment.authorization
CREATE TABLE "payment"."authorization" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "provider" "payment"."PaymentProviderType" NOT NULL,
    "provider_ref" VARCHAR(128) NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "status" "payment"."PaymentAuthorizationStatus" NOT NULL,
    "decline_code" VARCHAR(64),
    "authorized_at" TIMESTAMPTZ(6),
    "auth_expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "authorization_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE INDEX "address_account_id_idx" ON "identity"."address"("account_id");

-- Partial unique index for default address per account
CREATE UNIQUE INDEX "address_account_default_uq" ON "identity"."address" ("account_id")
  WHERE "deleted_at" IS NULL AND "is_default" = true;

CREATE INDEX "stock_res_status_expires_idx" ON "inventory"."stock_reservation"("status", "expires_at");
CREATE INDEX "stock_res_session_idx" ON "inventory"."stock_reservation"("session_id");

CREATE INDEX "checkout_session_account_status_idx" ON "orders"."checkout_session"("account_id", "status");
CREATE INDEX "checkout_session_status_expires_idx" ON "orders"."checkout_session"("status", "expires_at");

CREATE INDEX "checkout_line_session_id_idx" ON "orders"."checkout_line"("session_id");

CREATE UNIQUE INDEX "order_order_number_key" ON "orders"."order"("order_number");
CREATE UNIQUE INDEX "order_checkout_session_id_key" ON "orders"."order"("checkout_session_id");
CREATE UNIQUE INDEX "order_idempotency_key_key" ON "orders"."order"("idempotency_key");
CREATE INDEX "order_account_placed_idx" ON "orders"."order"("account_id", "placed_at" DESC);

CREATE INDEX "sub_order_order_id_idx" ON "orders"."sub_order"("order_id");
CREATE INDEX "sub_order_seller_status_idx" ON "orders"."sub_order"("seller_id", "status");

CREATE INDEX "order_line_sub_order_id_idx" ON "orders"."order_line"("sub_order_id");

CREATE INDEX "order_event_order_idx" ON "orders"."order_event"("order_id", "created_at");
CREATE INDEX "order_event_sub_order_idx" ON "orders"."order_event"("sub_order_id");

CREATE INDEX "orders_outbox_published_at_idx" ON "orders"."outbox"("published_at");

CREATE UNIQUE INDEX "authorization_sub_order_id_key" ON "payment"."authorization"("sub_order_id");
CREATE INDEX "payment_auth_provider_ref_idx" ON "payment"."authorization"("provider_ref");

-- Foreign Keys
ALTER TABLE "identity"."address" ADD CONSTRAINT "address_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "seller"."shipping_policy" ADD CONSTRAINT "shipping_policy_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inventory"."stock_reservation" ADD CONSTRAINT "stock_reservation_stock_id_fkey" FOREIGN KEY ("stock_id") REFERENCES "inventory"."stock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "orders"."checkout_line" ADD CONSTRAINT "checkout_line_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "orders"."checkout_session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "orders"."sub_order" ADD CONSTRAINT "sub_order_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"."order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "orders"."order_line" ADD CONSTRAINT "order_line_sub_order_id_fkey" FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "orders"."order_event" ADD CONSTRAINT "order_event_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"."order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "orders"."order_event" ADD CONSTRAINT "order_event_sub_order_id_fkey" FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;
