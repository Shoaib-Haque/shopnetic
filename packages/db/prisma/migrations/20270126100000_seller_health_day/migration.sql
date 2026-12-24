-- plan/53 SD0 (SD-D1, SD-D5, SD-T3): one row per seller per UTC day, written by the nightly
-- `seller-health` job. Counts only; levels follow `@shopnetic/contracts` seller-health rules.
CREATE TYPE "seller"."SellerHealthLevel" AS ENUM ('good', 'at_risk', 'poor', 'not_enough');

CREATE TABLE "seller"."health_day" (
  "seller_id" UUID NOT NULL,
  "day" DATE NOT NULL,
  "level" "seller"."SellerHealthLevel" NOT NULL,
  "odr_defects" INTEGER NOT NULL,
  "odr_orders" INTEGER NOT NULL,
  "lsr_late" INTEGER NOT NULL,
  "lsr_shipped" INTEGER NOT NULL,
  "cr_cancelled" INTEGER NOT NULL,
  "cr_orders" INTEGER NOT NULL,
  "vtr_scanned" INTEGER NOT NULL,
  "vtr_labels" INTEGER NOT NULL,
  "return_requests" INTEGER NOT NULL,
  "return_delivered" INTEGER NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "health_day_pkey" PRIMARY KEY ("seller_id", "day"),
  CONSTRAINT "health_day_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "health_day_day_level_idx" ON "seller"."health_day" ("day", "level");
