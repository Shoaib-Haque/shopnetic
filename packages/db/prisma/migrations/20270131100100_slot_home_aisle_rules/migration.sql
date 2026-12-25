-- plan/54 SR-T11: a home panel belongs to a department and takes at most three products.
-- Only adds a rule for the new kind, so no existing row can break it.
ALTER TABLE "promotion"."slot_item" ADD CONSTRAINT "slot_item_aisle_chk" CHECK (
  "slot" <> 'home_aisle' OR (
    "category_id" IS NOT NULL AND "title" IS NOT NULL AND
    "target_kind" IN ('products', 'category') AND cardinality("target_product_ids") <= 3
  )
);
