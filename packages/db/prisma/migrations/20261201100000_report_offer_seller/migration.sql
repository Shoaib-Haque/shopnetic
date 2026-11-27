ALTER TABLE "review"."misinformation_report"
  ADD COLUMN IF NOT EXISTS "offer_id" UUID,
  ADD COLUMN IF NOT EXISTS "seller_id" UUID;
