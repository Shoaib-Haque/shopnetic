-- plan/53 SD1 (SD-D2, SD-D9, SD-D10, SD-P3, SD-P4, SD-P11): enforcement ladder, appeals and the
-- payout allowance while suspended. Expand only.
CREATE TYPE "seller"."SellerHealthCaseStatus" AS ENUM ('warning', 'offers_hidden', 'suggested', 'suspended', 'closed');
CREATE TYPE "seller"."SellerAppealKind" AS ENUM ('offers_hidden', 'suspension');
CREATE TYPE "seller"."SellerAppealStatus" AS ENUM ('open', 'accepted', 'rejected');

-- One ladder case per Poor spell; at most one open case per seller.
CREATE TABLE "seller"."health_case" (
  "id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "status" "seller"."SellerHealthCaseStatus" NOT NULL DEFAULT 'warning',
  "metrics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "opened_at" TIMESTAMPTZ(6) NOT NULL,
  "hidden_at" TIMESTAMPTZ(6),
  "suggested_at" TIMESTAMPTZ(6),
  "suspended_at" TIMESTAMPTZ(6),
  "good_since" DATE,
  "closed_at" TIMESTAMPTZ(6),
  "close_reason" VARCHAR(32),
  "closed_by" UUID,
  "staff_note" VARCHAR(500),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "health_case_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "health_case_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "health_case_one_open_per_seller" ON "seller"."health_case" ("seller_id")
  WHERE "closed_at" IS NULL;
CREATE INDEX "health_case_status_idx" ON "seller"."health_case" ("status", "opened_at");

-- Offers the ladder hid, so only those come back (offers hidden for other reasons stay hidden).
CREATE TABLE "seller"."health_hidden_offer" (
  "case_id" UUID NOT NULL,
  "offer_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "restored_at" TIMESTAMPTZ(6),
  CONSTRAINT "health_hidden_offer_pkey" PRIMARY KEY ("case_id", "offer_id"),
  CONSTRAINT "health_hidden_offer_case_id_fkey" FOREIGN KEY ("case_id")
    REFERENCES "seller"."health_case" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- SD-D9: one appeal per action. `action_ref` = the case id (hidden offers) or
-- `suspension:<suspended_at>` (a suspension).
CREATE TABLE "seller"."appeal" (
  "id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "case_id" UUID,
  "kind" "seller"."SellerAppealKind" NOT NULL,
  "action_ref" VARCHAR(80) NOT NULL,
  "text" VARCHAR(2000) NOT NULL,
  "files" JSONB NOT NULL DEFAULT '[]',
  "status" "seller"."SellerAppealStatus" NOT NULL DEFAULT 'open',
  "staff_note" VARCHAR(1000),
  "decided_by" UUID,
  "decided_at" TIMESTAMPTZ(6),
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "appeal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appeal_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "appeal_seller_kind_action_key" ON "seller"."appeal" ("seller_id", "kind", "action_ref");
CREATE INDEX "appeal_status_created_idx" ON "seller"."appeal" ("status", "created_at");

-- When the seller was last suspended (appeal key); null when never.
ALTER TABLE "seller"."seller" ADD COLUMN "suspended_at" TIMESTAMPTZ(6);

-- SD-P11: staff let the weekly run pay a suspended seller ("Release held payout").
ALTER TABLE "payment"."seller_payout_setting"
  ADD COLUMN "pay_while_suspended" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pay_while_suspended_reason" VARCHAR(500),
  ADD COLUMN "pay_while_suspended_by" UUID,
  ADD COLUMN "pay_while_suspended_at" TIMESTAMPTZ(6);
