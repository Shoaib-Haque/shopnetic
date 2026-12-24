-- plan/53 SD2 (SD-D4, SD-P7, SD-T18..SD-T20): versioned shop policies. Expand only.
CREATE TYPE "seller"."ShopPolicyWarranty" AS ENUM ('none', 'months', 'manufacturer');

-- One row per version; the highest version is the one in force.
CREATE TABLE "seller"."shop_policy" (
  "id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "handling_days" SMALLINT NOT NULL,
  "warranty_kind" "seller"."ShopPolicyWarranty" NOT NULL DEFAULT 'none',
  "warranty_months" SMALLINT,
  "return_note" VARCHAR(500),
  "own_text" VARCHAR(2000),
  "text_hidden_at" TIMESTAMPTZ(6),
  "text_hidden_by" UUID,
  "text_hidden_reason" VARCHAR(500),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "shop_policy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "shop_policy_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "shop_policy_version_check" CHECK ("version" >= 1),
  CONSTRAINT "shop_policy_handling_days_check" CHECK ("handling_days" BETWEEN 1 AND 5),
  CONSTRAINT "shop_policy_warranty_check" CHECK (
    ("warranty_kind" = 'months' AND "warranty_months" BETWEEN 1 AND 36)
    OR ("warranty_kind" <> 'months' AND "warranty_months" IS NULL)
  )
);
CREATE UNIQUE INDEX "shop_policy_seller_version_key" ON "seller"."shop_policy" ("seller_id", "version");
