-- plan/43 BM4 (BM-D6): seller rating from verified reviews of the last 12 months.
-- Expand only: two columns with defaults, filled by the API and the nightly seller-rating job.
ALTER TABLE "seller"."seller" ADD COLUMN "rating_avg" DECIMAL(3,2) NOT NULL DEFAULT 0;
ALTER TABLE "seller"."seller" ADD COLUMN "rating_count" INTEGER NOT NULL DEFAULT 0;

-- The rating joins reviews to their order line (verified purchases only).
CREATE INDEX "product_review_order_line_idx" ON "review"."product_review" ("order_line_id");
