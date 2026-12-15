-- MS0 Migration B: seller.seller.reply_bucket and reply_bucket_at (plan/48 MS-P6)

CREATE TYPE "seller"."SellerReplyBucket" AS ENUM (
  'within_1h',
  'within_few_hours',
  'within_day',
  'over_day'
);

ALTER TABLE "seller"."seller"
  ADD COLUMN IF NOT EXISTS "reply_bucket" "seller"."SellerReplyBucket",
  ADD COLUMN IF NOT EXISTS "reply_bucket_at" TIMESTAMPTZ(6);
