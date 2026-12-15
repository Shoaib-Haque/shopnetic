-- CM0 Migration A: price history of every offer (plan/49 CM-T3, CM-P9).
-- `checked_at` on the open row: sale window edges up to this moment are already recorded.

CREATE TABLE "inventory"."offer_price_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "offer_id" UUID NOT NULL,
  "price_minor" BIGINT NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "from_at" TIMESTAMPTZ(6) NOT NULL,
  "to_at" TIMESTAMPTZ(6),
  "checked_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "offer_price_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "offer_price_history_range_chk" CHECK ("to_at" IS NULL OR "to_at" > "from_at"),
  CONSTRAINT "offer_price_history_offer_id_fkey"
    FOREIGN KEY ("offer_id") REFERENCES "inventory"."offer"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "offer_price_history_offer_from_idx"
  ON "inventory"."offer_price_history" ("offer_id", "from_at");

-- One open (current) row per offer.
CREATE UNIQUE INDEX "offer_price_history_open_uniq"
  ON "inventory"."offer_price_history" ("offer_id")
  WHERE "to_at" IS NULL;

-- History begins now: today's price of every offer (CM-P9).
INSERT INTO "inventory"."offer_price_history"
  ("offer_id", "price_minor", "currency", "from_at", "checked_at")
SELECT
  "id",
  CASE
    WHEN "sale_price_minor" IS NOT NULL
      AND ("sale_starts_at" IS NULL OR "sale_starts_at" <= now())
      AND ("sale_ends_at" IS NULL OR "sale_ends_at" >= now())
    THEN "sale_price_minor"
    ELSE "price_minor"
  END,
  "currency",
  date_trunc('milliseconds', now()),
  date_trunc('milliseconds', now())
FROM "inventory"."offer";
