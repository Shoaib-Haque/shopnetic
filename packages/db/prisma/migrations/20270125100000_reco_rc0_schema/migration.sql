-- plan/52 RC0 (section 4.2): recommendations v1 tables. Expand-only; only the capture tables are
-- written in RC0, the pair and list tables are filled from RC1.
CREATE SCHEMA IF NOT EXISTS "reco";

CREATE TYPE "reco"."ViewSource" AS ENUM ('direct', 'search', 'rail', 'category', 'campaign', 'other');
CREATE TYPE "reco"."RecoRail" AS ENUM (
  'bought_together', 'also_bought', 'also_viewed', 'more_from_seller', 'best_in_category',
  'compare', 'recently_viewed', 'inspired_by_browsing', 'buy_again', 'deals_for_you',
  'new_in_categories', 'popular_near_you', 'cart_also_like', 'confirmation_also_got',
  'popular_now', 'searched_also_bought', 'trending'
);
CREATE TYPE "reco"."RailSurface" AS ENUM (
  'pdp', 'home', 'cart', 'confirmation', 'category', 'search', 'empty', 'orders'
);
CREATE TYPE "reco"."RailEventKind" AS ENUM ('impression', 'click');
CREATE TYPE "reco"."PairKind" AS ENUM ('bought_together', 'also_bought', 'also_viewed');
CREATE TYPE "reco"."ListKind" AS ENUM ('trending_7d', 'best_category_30d', 'top_state_30d', 'popular_now');

-- RC-T1: one browser. The cookie holds a random token; only its SHA-256 is kept (RC-P2).
CREATE TABLE "reco"."visitor" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "token_hash" VARCHAR(64) NOT NULL,
  "account_id" UUID,
  "personalised" BOOLEAN NOT NULL DEFAULT true,
  -- The visit now running: kept while views or searches come less than 30 minutes apart.
  "current_visit_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "visitor_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "visitor_token_hash_key" ON "reco"."visitor" ("token_hash");
CREATE INDEX "visitor_account_idx" ON "reco"."visitor" ("account_id");

-- RC-P4: the account's "Personalised suggestions" switch; no row = on.
CREATE TABLE "reco"."account_pref" (
  "account_id" UUID NOT NULL,
  "personalised" BOOLEAN NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "account_pref_pkey" PRIMARY KEY ("account_id")
);

-- RC-T2
CREATE TABLE "reco"."product_view" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "visitor_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "visit_id" UUID NOT NULL,
  "source" "reco"."ViewSource" NOT NULL,
  "rail" "reco"."RecoRail",
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_view_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_view_visitor_id_fkey"
    FOREIGN KEY ("visitor_id") REFERENCES "reco"."visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "product_view_visitor_idx" ON "reco"."product_view" ("visitor_id", "created_at" DESC);
CREATE INDEX "product_view_product_idx" ON "reco"."product_view" ("product_id", "created_at");
CREATE INDEX "product_view_visit_idx" ON "reco"."product_view" ("visit_id");
CREATE INDEX "product_view_created_idx" ON "reco"."product_view" ("created_at");

-- RC-T3
CREATE TABLE "reco"."search_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "visitor_id" UUID NOT NULL,
  "visit_id" UUID NOT NULL,
  "term_norm" VARCHAR(100) NOT NULL,
  "result_count" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "search_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "search_event_visitor_id_fkey"
    FOREIGN KEY ("visitor_id") REFERENCES "reco"."visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "search_event_result_count_check" CHECK ("result_count" >= 0)
);
CREATE INDEX "search_event_visit_idx" ON "reco"."search_event" ("visit_id");
CREATE INDEX "search_event_created_idx" ON "reco"."search_event" ("created_at");

-- RC-T4
CREATE TABLE "reco"."rail_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "visitor_id" UUID NOT NULL,
  "rail" "reco"."RecoRail" NOT NULL,
  "surface" "reco"."RailSurface" NOT NULL,
  "kind" "reco"."RailEventKind" NOT NULL,
  "product_ids" UUID[] NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rail_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rail_event_visitor_id_fkey"
    FOREIGN KEY ("visitor_id") REFERENCES "reco"."visitor"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "rail_event_created_idx" ON "reco"."rail_event" ("created_at");

-- RC-T5
CREATE TABLE "reco"."product_pair" (
  "product_id" UUID NOT NULL,
  "related_product_id" UUID NOT NULL,
  "kind" "reco"."PairKind" NOT NULL,
  "score" DOUBLE PRECISION NOT NULL,
  "evidence" INTEGER NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_pair_pkey" PRIMARY KEY ("product_id", "kind", "related_product_id"),
  CONSTRAINT "product_pair_not_self_check" CHECK ("product_id" <> "related_product_id")
);

-- RC-T6: scope = 'global', a category id or a US state code.
CREATE TABLE "reco"."product_list" (
  "list" "reco"."ListKind" NOT NULL,
  "scope" VARCHAR(64) NOT NULL,
  "product_id" UUID NOT NULL,
  "rank" INTEGER NOT NULL,
  "score" DOUBLE PRECISION NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_list_pkey" PRIMARY KEY ("list", "scope", "product_id")
);
CREATE INDEX "product_list_rank_idx" ON "reco"."product_list" ("list", "scope", "rank");

-- RC-T7
CREATE TABLE "reco"."term_product" (
  "term_norm" VARCHAR(100) NOT NULL,
  "product_id" UUID NOT NULL,
  "score" DOUBLE PRECISION NOT NULL,
  "evidence" INTEGER NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "term_product_pkey" PRIMARY KEY ("term_norm", "product_id")
);

-- RC-T8
CREATE TABLE "reco"."similar_product" (
  "product_id" UUID NOT NULL,
  "similar_product_id" UUID NOT NULL,
  "score" DOUBLE PRECISION NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "similar_product_pkey" PRIMARY KEY ("product_id", "similar_product_id"),
  CONSTRAINT "similar_product_not_self_check" CHECK ("product_id" <> "similar_product_id")
);

-- RC-T9: one row per rail, all on.
CREATE TABLE "reco"."rail_setting" (
  "rail" "reco"."RecoRail" NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" UUID,
  CONSTRAINT "rail_setting_pkey" PRIMARY KEY ("rail")
);
INSERT INTO "reco"."rail_setting" ("rail")
SELECT unnest(enum_range(NULL::"reco"."RecoRail"));

-- RC-T10
CREATE TABLE "reco"."hidden_product" (
  "product_id" UUID NOT NULL,
  "note" VARCHAR(500) NOT NULL,
  "hidden_by" UUID NOT NULL,
  "hidden_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hidden_product_pkey" PRIMARY KEY ("product_id")
);
