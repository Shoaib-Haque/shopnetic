-- Expand-only CM2a migration (plan/49 section 4.2a: CM-T18, CM-T20, CM-T22, CM-T23, CM-T27)

ALTER TABLE "promotion"."campaign_entry"
  ADD COLUMN IF NOT EXISTS "live_from" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "live_to" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "funding_base_minor" BIGINT;

UPDATE "promotion"."campaign_entry" ce
SET "live_from" = pc."starts_at",
    "live_to" = CASE
      WHEN ce."status" IN ('sold_out', 'removed') THEN LEAST(pc."ends_at", COALESCE(ce."decided_at", ce."updated_at"))
      WHEN pc."status" IN ('ended', 'cancelled') THEN LEAST(pc."ends_at", pc."updated_at")
      ELSE NULL
    END
FROM "promotion"."platform_campaign" pc
WHERE pc."id" = ce."campaign_id"
  AND ce."live_from" IS NULL
  AND pc."status" IN ('live', 'ended', 'cancelled')
  AND ce."status" IN ('approved', 'sold_out', 'removed')
  -- Removed or cancelled before the start: the price never went on (CM-T27).
  AND (ce."status" <> 'removed' OR COALESCE(ce."decided_at", ce."updated_at") > pc."starts_at");

UPDATE "promotion"."campaign_entry" ce
SET "funding_base_minor" = CASE
  WHEN o."sale_price_minor" IS NOT NULL
    AND (o."sale_starts_at" IS NULL OR o."sale_starts_at" <= NOW())
    AND (o."sale_ends_at" IS NULL OR o."sale_ends_at" >= NOW())
  THEN o."sale_price_minor"
  ELSE o."price_minor"
END
FROM "inventory"."offer" o
WHERE o."id" = ce."offer_id"
  AND ce."funding_base_minor" IS NULL;

CREATE INDEX IF NOT EXISTS "campaign_entry_offer_live_idx"
  ON "promotion"."campaign_entry" ("offer_id", "live_from", "live_to");

ALTER TABLE "promotion"."platform_campaign"
  ADD COLUMN IF NOT EXISTS "budget_used_up_bell_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "promotion"."campaign_claim" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL,
  "campaign_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL CHECK ("qty" > 0),
  "platform_part_minor" BIGINT NOT NULL DEFAULT 0 CHECK ("platform_part_minor" >= 0),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "campaign_claim_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_claim_entry_fkey" FOREIGN KEY ("entry_id") REFERENCES "promotion"."campaign_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_claim_campaign_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion"."platform_campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "campaign_claim_entry_session_key"
  ON "promotion"."campaign_claim" ("entry_id", "session_id");
CREATE INDEX IF NOT EXISTS "campaign_claim_entry_expires_idx"
  ON "promotion"."campaign_claim" ("entry_id", "expires_at");
CREATE INDEX IF NOT EXISTS "campaign_claim_campaign_expires_idx"
  ON "promotion"."campaign_claim" ("campaign_id", "expires_at");
CREATE INDEX IF NOT EXISTS "campaign_claim_session_idx"
  ON "promotion"."campaign_claim" ("session_id");
CREATE INDEX IF NOT EXISTS "campaign_claim_account_entry_idx"
  ON "promotion"."campaign_claim" ("account_id", "entry_id");

CREATE TABLE IF NOT EXISTS "promotion"."campaign_use" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL,
  "campaign_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "order_line_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL CHECK ("qty" > 0),
  "platform_part_minor" BIGINT NOT NULL DEFAULT 0 CHECK ("platform_part_minor" >= 0),
  "reversed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "campaign_use_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_use_entry_fkey" FOREIGN KEY ("entry_id") REFERENCES "promotion"."campaign_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_use_campaign_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion"."platform_campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "campaign_use_order_line_key"
  ON "promotion"."campaign_use" ("order_line_id");
CREATE INDEX IF NOT EXISTS "campaign_use_sub_order_reversed_idx"
  ON "promotion"."campaign_use" ("sub_order_id", "reversed_at");
CREATE INDEX IF NOT EXISTS "campaign_use_order_idx"
  ON "promotion"."campaign_use" ("order_id");
CREATE INDEX IF NOT EXISTS "campaign_use_entry_account_reversed_idx"
  ON "promotion"."campaign_use" ("entry_id", "account_id", "reversed_at");

ALTER TABLE "orders"."checkout_line"
  ADD COLUMN IF NOT EXISTS "campaign_entry_id" UUID,
  ADD COLUMN IF NOT EXISTS "campaign_price_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "campaign_platform_part_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "campaign_seller_part_minor" BIGINT NOT NULL DEFAULT 0;
