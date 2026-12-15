-- CM0 Migration B: campaigns, entries, slots and reminders (plan/49 CM-T1, CM-T2, CM-T4, CM-T5).

-- Needed by the "one campaign at a time" constraint: uuid equality inside a GiST index.
CREATE EXTENSION IF NOT EXISTS "btree_gist";

CREATE TYPE "promotion"."CampaignType" AS ENUM ('event', 'flash');
CREATE TYPE "promotion"."CampaignStatus" AS ENUM ('draft', 'open', 'scheduled', 'live', 'ended', 'cancelled');
CREATE TYPE "promotion"."CampaignEntryOrigin" AS ENUM ('applied', 'invited');
CREATE TYPE "promotion"."CampaignEntryStatus" AS ENUM (
  'pending', 'invited', 'approved', 'rejected', 'withdrawn', 'removed', 'sold_out'
);
CREATE TYPE "promotion"."SlotKind" AS ENUM ('home_hero', 'home_rail', 'category_banner', 'search_featured');
CREATE TYPE "promotion"."SlotTargetKind" AS ENUM ('campaign', 'category', 'products', 'url');

CREATE TABLE "promotion"."platform_campaign" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slug" VARCHAR(80) NOT NULL,
  "type" "promotion"."CampaignType" NOT NULL,
  "status" "promotion"."CampaignStatus" NOT NULL DEFAULT 'draft',
  "name" JSONB NOT NULL,
  "description" JSONB,
  "banner_key" VARCHAR(512),
  "banner_mobile_key" VARCHAR(512),
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "applications_close_at" TIMESTAMPTZ(6) NOT NULL,
  "min_discount_bps" INTEGER NOT NULL,
  "platform_share_bps" INTEGER NOT NULL DEFAULT 0,
  "budget_minor" BIGINT,
  "spent_minor" BIGINT NOT NULL DEFAULT 0,
  "budget_warned_at" TIMESTAMPTZ(6),
  "budget_used_up_at" TIMESTAMPTZ(6),
  "allow_seller_continue" BOOLEAN NOT NULL DEFAULT true,
  "category_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "platform_campaign_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_campaign_dates_chk" CHECK (
    "ends_at" > "starts_at" AND "applications_close_at" <= "starts_at"
  ),
  CONSTRAINT "platform_campaign_flash_length_chk" CHECK (
    "type" <> 'flash' OR "ends_at" - "starts_at" <= INTERVAL '24 hours'
  ),
  CONSTRAINT "platform_campaign_min_discount_chk" CHECK ("min_discount_bps" BETWEEN 1 AND 9999),
  CONSTRAINT "platform_campaign_share_chk" CHECK ("platform_share_bps" BETWEEN 0 AND 10000),
  -- A campaign the platform pays for always has a budget to stop at (CM-P4).
  CONSTRAINT "platform_campaign_budget_chk" CHECK (
    ("platform_share_bps" = 0 AND "budget_minor" IS NULL) OR
    ("platform_share_bps" > 0 AND "budget_minor" IS NOT NULL AND "budget_minor" > 0)
  ),
  CONSTRAINT "platform_campaign_spent_chk" CHECK ("spent_minor" >= 0),
  CONSTRAINT "platform_campaign_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "platform_campaign_slug_key" ON "promotion"."platform_campaign" ("slug");
CREATE INDEX "platform_campaign_status_starts_idx"
  ON "promotion"."platform_campaign" ("status", "starts_at");
-- Target of the entry's foreign key, so entry dates always equal the campaign dates.
CREATE UNIQUE INDEX "platform_campaign_id_dates_key"
  ON "promotion"."platform_campaign" ("id", "starts_at", "ends_at");

CREATE TABLE "promotion"."campaign_entry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "campaign_id" UUID NOT NULL,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "offer_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "campaign_price_minor" BIGINT NOT NULL,
  "reference_price_minor" BIGINT NOT NULL,
  "deal_qty" INTEGER,
  "sold_qty" INTEGER NOT NULL DEFAULT 0,
  "held_qty" INTEGER NOT NULL DEFAULT 0,
  "per_buyer_limit" INTEGER,
  "seller_continue" BOOLEAN NOT NULL DEFAULT false,
  "origin" "promotion"."CampaignEntryOrigin" NOT NULL,
  "status" "promotion"."CampaignEntryStatus" NOT NULL,
  "decided_by" UUID,
  "decided_at" TIMESTAMPTZ(6),
  "reject_reason" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "campaign_entry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "campaign_entry_price_chk" CHECK (
    "campaign_price_minor" > 0 AND "campaign_price_minor" < "reference_price_minor"
  ),
  CONSTRAINT "campaign_entry_qty_chk" CHECK (
    "sold_qty" >= 0 AND "held_qty" >= 0 AND
    ("deal_qty" IS NULL OR ("deal_qty" > 0 AND "sold_qty" + "held_qty" <= "deal_qty"))
  ),
  CONSTRAINT "campaign_entry_buyer_limit_chk" CHECK ("per_buyer_limit" IS NULL OR "per_buyer_limit" > 0),
  CONSTRAINT "campaign_entry_reject_reason_chk" CHECK ("status" <> 'rejected' OR "reject_reason" IS NOT NULL),
  CONSTRAINT "campaign_entry_campaign_dates_fkey"
    FOREIGN KEY ("campaign_id", "starts_at", "ends_at")
    REFERENCES "promotion"."platform_campaign"("id", "starts_at", "ends_at")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_entry_offer_id_fkey"
    FOREIGN KEY ("offer_id") REFERENCES "inventory"."offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_entry_seller_id_fkey"
    FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "campaign_entry_decided_by_fkey"
    FOREIGN KEY ("decided_by") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- CM-P3: an offer is in at most one campaign at a time. An unanswered invitation does not block.
  CONSTRAINT "campaign_entry_one_at_a_time_excl" EXCLUDE USING gist (
    "offer_id" WITH =,
    tstzrange("starts_at", "ends_at") WITH &&
  ) WHERE ("status" IN ('pending', 'approved', 'sold_out'))
);

CREATE UNIQUE INDEX "campaign_entry_campaign_offer_key"
  ON "promotion"."campaign_entry" ("campaign_id", "offer_id");
CREATE INDEX "campaign_entry_campaign_status_idx"
  ON "promotion"."campaign_entry" ("campaign_id", "status");
CREATE INDEX "campaign_entry_seller_status_idx"
  ON "promotion"."campaign_entry" ("seller_id", "status");
CREATE INDEX "campaign_entry_offer_idx" ON "promotion"."campaign_entry" ("offer_id");

CREATE TABLE "promotion"."slot_item" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slot" "promotion"."SlotKind" NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "target_kind" "promotion"."SlotTargetKind" NOT NULL,
  "target_campaign_id" UUID,
  "target_category_id" UUID,
  "target_product_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "target_url" VARCHAR(512),
  "title" JSONB,
  "image_key" VARCHAR(512),
  "image_mobile_key" VARCHAR(512),
  "category_id" UUID,
  "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "slot_item_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "slot_item_dates_chk" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at"),
  CONSTRAINT "slot_item_target_chk" CHECK (
    ("target_campaign_id" IS NOT NULL) = ("target_kind" = 'campaign') AND
    ("target_category_id" IS NOT NULL) = ("target_kind" = 'category') AND
    (cardinality("target_product_ids") > 0) = ("target_kind" = 'products') AND
    ("target_url" IS NOT NULL) = ("target_kind" = 'url')
  ),
  -- Only paths inside the site: "/x", never "//host", "/\host" or "https://host".
  CONSTRAINT "slot_item_url_chk" CHECK ("target_url" IS NULL OR "target_url" ~ '^/([^/\\]|$)'),
  CONSTRAINT "slot_item_place_chk" CHECK (
    ("slot" <> 'category_banner' OR "category_id" IS NOT NULL) AND
    ("slot" <> 'search_featured' OR (
      "target_kind" = 'products' AND cardinality("target_product_ids") <= 4 AND
      ("category_id" IS NOT NULL OR cardinality("keywords") > 0)
    ))
  ),
  CONSTRAINT "slot_item_target_campaign_id_fkey"
    FOREIGN KEY ("target_campaign_id") REFERENCES "promotion"."platform_campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "slot_item_target_category_id_fkey"
    FOREIGN KEY ("target_category_id") REFERENCES "catalog"."category"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "slot_item_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "catalog"."category"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "slot_item_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "slot_item_slot_position_idx" ON "promotion"."slot_item" ("slot", "position");
CREATE INDEX "slot_item_category_idx" ON "promotion"."slot_item" ("category_id");

CREATE TABLE "promotion"."campaign_reminder" (
  "campaign_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "notified_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "campaign_reminder_pkey" PRIMARY KEY ("campaign_id", "account_id"),
  CONSTRAINT "campaign_reminder_campaign_id_fkey"
    FOREIGN KEY ("campaign_id") REFERENCES "promotion"."platform_campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "campaign_reminder_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "campaign_reminder_account_idx" ON "promotion"."campaign_reminder" ("account_id");
