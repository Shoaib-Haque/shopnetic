-- Expand-only SH0 migration (plan/50 SH-T2, SH-T8): shipping zones. Nothing reads them before SH1;
-- checkout keeps using orders.platform_shipping until then.
CREATE SCHEMA IF NOT EXISTS "shipping";

CREATE TYPE "shipping"."DeliveryWay" AS ENUM ('own_staff', 'carrier');

CREATE TABLE "shipping"."zone" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" VARCHAR(80) NOT NULL,
  "states" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "zip_prefixes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "is_rest" BOOLEAN NOT NULL DEFAULT false,
  "delivers" BOOLEAN NOT NULL DEFAULT true,
  "way" "shipping"."DeliveryWay" NOT NULL DEFAULT 'own_staff',
  "base_fee_minor" BIGINT NOT NULL,
  "base_weight_g" INTEGER NOT NULL DEFAULT 1000,
  "extra_kg_minor" BIGINT NOT NULL DEFAULT 0,
  "free_over_minor" BIGINT,
  "days_min" INTEGER NOT NULL,
  "days_max" INTEGER NOT NULL,
  "updated_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archived_at" TIMESTAMPTZ(6),
  CONSTRAINT "zone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "zone_name_chk" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "zone_states_chk" CHECK (
    array_position("states", NULL) IS NULL AND
    array_to_string("states", ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'
  ),
  CONSTRAINT "zone_zip_prefixes_chk" CHECK (
    array_position("zip_prefixes", NULL) IS NULL AND
    array_to_string("zip_prefixes", ',') ~ '^([0-9]{3,5}(,[0-9]{3,5})*)?$'
  ),
  -- The rest zone is everything that is left, so it has no list and cannot be archived (SH-P2).
  CONSTRAINT "zone_area_chk" CHECK (
    CASE WHEN "is_rest"
      THEN cardinality("states") + cardinality("zip_prefixes") = 0 AND "archived_at" IS NULL
      ELSE cardinality("states") + cardinality("zip_prefixes") > 0
    END
  ),
  -- Same limits as orders.platform_shipping.
  CONSTRAINT "zone_base_fee_chk" CHECK ("base_fee_minor" BETWEEN 0 AND 100000),
  CONSTRAINT "zone_extra_kg_chk" CHECK ("extra_kg_minor" BETWEEN 0 AND 100000),
  CONSTRAINT "zone_free_over_chk" CHECK ("free_over_minor" IS NULL OR "free_over_minor" BETWEEN 1 AND 100000000),
  CONSTRAINT "zone_base_weight_chk" CHECK ("base_weight_g" BETWEEN 1 AND 1000000),
  CONSTRAINT "zone_days_chk" CHECK ("days_min" >= 0 AND "days_max" >= "days_min" AND "days_max" <= 60)
);

CREATE UNIQUE INDEX "zone_one_rest_key" ON "shipping"."zone" ("is_rest") WHERE "is_rest";

-- "Rest of USA" starts with today's price, own staff and no weight fee: no buyer price changes.
-- SH1 copies the price again when checkout switches over, because admins can still change it here.
INSERT INTO "shipping"."zone"
  ("name", "is_rest", "base_fee_minor", "free_over_minor", "days_min", "days_max", "updated_by")
SELECT 'Rest of USA', true, "flat_rate_minor", "free_over_minor", 2, 5, "updated_by"
FROM "orders"."platform_shipping"
WHERE "id" = 1;

-- Weight used for a variant that has none (SH-T8).
ALTER TABLE "orders"."platform_shipping"
  ADD COLUMN "default_weight_g" INTEGER NOT NULL DEFAULT 500,
  ADD CONSTRAINT "platform_shipping_default_weight_check" CHECK ("default_weight_g" BETWEEN 1 AND 1000000);
