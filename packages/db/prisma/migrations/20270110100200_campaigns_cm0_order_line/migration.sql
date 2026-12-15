-- CM0 Migration C: which campaign entry set an order line's price (plan/49 CM-T5).

ALTER TABLE "orders"."order_line"
  ADD COLUMN "campaign_entry_id" UUID,
  ADD COLUMN "campaign_platform_discount_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "orders"."order_line"
  ADD CONSTRAINT "order_line_campaign_entry_id_fkey"
  FOREIGN KEY ("campaign_entry_id") REFERENCES "promotion"."campaign_entry"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "orders"."order_line" VALIDATE CONSTRAINT "order_line_campaign_entry_id_fkey";

CREATE INDEX "order_line_campaign_entry_id_idx" ON "orders"."order_line" ("campaign_entry_id");
