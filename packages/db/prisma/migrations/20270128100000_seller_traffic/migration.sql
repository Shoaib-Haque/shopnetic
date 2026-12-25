-- plan/53 SD3 (SD-T24, SD-T26): seller traffic counts, written by the nightly `seller-traffic` job.
-- One row per UTC day, seller and product; counts only, no visitor ids.
CREATE TABLE "seller"."traffic_day" (
  "seller_id" UUID NOT NULL,
  "day" DATE NOT NULL,
  "product_id" UUID NOT NULL,
  "views" INTEGER NOT NULL DEFAULT 0,
  "sessions" INTEGER NOT NULL DEFAULT 0,
  "visitors" INTEGER NOT NULL DEFAULT 0,
  "search_views" INTEGER NOT NULL DEFAULT 0,
  "add_to_cart" INTEGER NOT NULL DEFAULT 0,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "traffic_day_pkey" PRIMARY KEY ("seller_id", "day", "product_id"),
  CONSTRAINT "traffic_day_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "traffic_day_day_idx" ON "seller"."traffic_day" ("day");

-- Search terms of the last 30 days, used by 3 or more visitors (SD-P8); rebuilt every night.
CREATE TABLE "seller"."traffic_term_30d" (
  "seller_id" UUID NOT NULL,
  "term_norm" VARCHAR(100) NOT NULL,
  "visitors" INTEGER NOT NULL,
  "views" INTEGER NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "traffic_term_30d_pkey" PRIMARY KEY ("seller_id", "term_norm"),
  CONSTRAINT "traffic_term_30d_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
