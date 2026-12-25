-- plan/54 storefront redesign foundations (expand-only, safe on live DB)
-- SR-T3: department colour token on catalog.category
ALTER TABLE "catalog"."category"
  ADD COLUMN IF NOT EXISTS "color_token" VARCHAR(24);

-- SR9 / section 6: cutout detection flag on catalog.media_asset
ALTER TABLE "catalog"."media_asset"
  ADD COLUMN IF NOT EXISTS "is_cutout" BOOLEAN;

-- SR-T22 / SRS: optional fit vote on review.product_review
ALTER TABLE "review"."product_review"
  ADD COLUMN IF NOT EXISTS "fit_vote" VARCHAR(20);

-- SR-T12 / SR4: server-backed wishlist items for signed-in buyers
CREATE TABLE IF NOT EXISTS "identity"."wishlist_item" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wishlist_item_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wishlist_item_account_product_key"
  ON "identity"."wishlist_item" ("account_id", "product_id");

CREATE INDEX IF NOT EXISTS "wishlist_item_account_created_idx"
  ON "identity"."wishlist_item" ("account_id", "created_at" DESC);

-- SR-T22 / SRS: category/brand size charts
CREATE TABLE IF NOT EXISTS "catalog"."size_chart" (
  "id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "brand_id" UUID,
  "title_i18n" JSONB NOT NULL,
  "unit" VARCHAR(4) NOT NULL DEFAULT 'in',
  "rows_json" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "size_chart_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "size_chart_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "catalog"."category"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "size_chart_category_brand_idx"
  ON "catalog"."size_chart" ("category_id", "brand_id");
