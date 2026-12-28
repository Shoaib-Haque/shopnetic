-- plan/54 SR-T22: size tables edited by staff, and fit votes in reviews. Expand only. Nothing has
-- written to size_chart or fit_vote before this version, so no existing row can break a rule.
ALTER TABLE "catalog"."size_chart" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);

ALTER TABLE "catalog"."size_chart" ADD CONSTRAINT "size_chart_unit_chk" CHECK ("unit" IN ('in', 'cm'));

ALTER TABLE "catalog"."size_chart" ADD CONSTRAINT "size_chart_brand_id_fkey"
  FOREIGN KEY ("brand_id") REFERENCES "catalog"."brand"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live table per category, and one per category and brand.
CREATE UNIQUE INDEX "size_chart_live_place_key" ON "catalog"."size_chart"
  ("category_id", COALESCE("brand_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "deleted_at" IS NULL;

ALTER TABLE "review"."product_review" ADD CONSTRAINT "product_review_fit_vote_chk"
  CHECK ("fit_vote" IS NULL OR "fit_vote" IN ('runs_small', 'true_to_size', 'runs_large'));
