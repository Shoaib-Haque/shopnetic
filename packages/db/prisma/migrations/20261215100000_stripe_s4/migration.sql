-- Expand-only Stripe Connect Express fields on seller.seller (Batch S4)
ALTER TABLE "seller"."seller"
  ADD COLUMN IF NOT EXISTS "stripe_account_ref" text,
  ADD COLUMN IF NOT EXISTS "stripe_details_submitted" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "stripe_payouts_enabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "stripe_requirements_due" text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS "stripe_disabled_reason" text,
  ADD COLUMN IF NOT EXISTS "stripe_updated_at" timestamptz(6);

CREATE UNIQUE INDEX IF NOT EXISTS "seller_stripe_account_ref_key"
  ON "seller"."seller" ("stripe_account_ref")
  WHERE "stripe_account_ref" IS NOT NULL;
