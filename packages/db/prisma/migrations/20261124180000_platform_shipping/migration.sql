-- Platform shipping price (plan/42 section 6, OL-D18, OL-D27). Expand-only: one new table, one row.
-- seller.shipping_policy is kept.
CREATE TABLE "orders"."platform_shipping" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "flat_rate_minor" BIGINT NOT NULL,
    "free_over_minor" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_shipping_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_shipping_single_row_check" CHECK ("id" = 1),
    CONSTRAINT "platform_shipping_flat_rate_check" CHECK ("flat_rate_minor" >= 0 AND "flat_rate_minor" <= 100000),
    CONSTRAINT "platform_shipping_free_over_check" CHECK ("free_over_minor" IS NULL OR ("free_over_minor" > 0 AND "free_over_minor" <= 100000000)),
    CONSTRAINT "platform_shipping_currency_check" CHECK ("currency" = 'USD')
);

-- Owner decision OL-D27: $4.99 per parcel, free from $50.00.
INSERT INTO "orders"."platform_shipping" ("id", "flat_rate_minor", "free_over_minor")
VALUES (1, 499, 5000)
ON CONFLICT ("id") DO NOTHING;
