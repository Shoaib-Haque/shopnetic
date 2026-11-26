CREATE SCHEMA IF NOT EXISTS "review";

ALTER TABLE "catalog"."product"
  ADD COLUMN "rating_avg" DECIMAL(3,2) NOT NULL DEFAULT 0,
  ADD COLUMN "rating_count" INTEGER NOT NULL DEFAULT 0;

CREATE TYPE "review"."ReviewStatus" AS ENUM ('published', 'under_review', 'hidden', 'deleted');
CREATE TYPE "review"."ReviewMediaType" AS ENUM ('image', 'video');
CREATE TYPE "review"."QaAuthorType" AS ENUM ('buyer', 'seller', 'staff');
CREATE TYPE "review"."QaStatus" AS ENUM ('published', 'under_review', 'hidden', 'deleted');
CREATE TYPE "review"."ReportTargetType" AS ENUM ('product', 'seller', 'review');
CREATE TYPE "review"."ReportReasonCategory" AS ENUM ('counterfeit', 'misleading_specs', 'offensive', 'scam');
CREATE TYPE "review"."ReportStatus" AS ENUM ('pending', 'investigating', 'actioned', 'dismissed');
CREATE TYPE "review"."ReportActionTaken" AS ENUM ('listing_suppressed', 'seller_warned', 'review_hidden', 'none');
CREATE TYPE "review"."DisputeClaimReason" AS ENUM ('not_received', 'damaged', 'materially_different', 'unauthorized');
CREATE TYPE "review"."DisputeStatus" AS ENUM ('opened', 'seller_response_pending', 'under_review', 'resolved_refund', 'resolved_denied', 'withdrawn');
CREATE TYPE "review"."DisputeSenderRole" AS ENUM ('buyer', 'seller', 'staff');

CREATE TABLE "review"."product_review" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID,
  "account_id" UUID NOT NULL,
  "order_line_id" UUID,
  "is_verified_purchase" BOOLEAN NOT NULL DEFAULT false,
  "rating" SMALLINT NOT NULL,
  "title" VARCHAR(128) NOT NULL,
  "body" TEXT NOT NULL,
  "helpful_count" INTEGER NOT NULL DEFAULT 0,
  "unhelpful_count" INTEGER NOT NULL DEFAULT 0,
  "status" "review"."ReviewStatus" NOT NULL DEFAULT 'published',
  "flag_reason" VARCHAR(128),
  "moderated_by" UUID,
  "moderated_at" TIMESTAMPTZ(6),
  "moderation_note" VARCHAR(500),
  "seller_response" TEXT,
  "seller_responded_at" TIMESTAMPTZ(6),
  "edited_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "product_review_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_review_rating_check" CHECK ("rating" BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX "uq_product_reviewer" ON "review"."product_review"("product_id", "account_id");
CREATE INDEX "product_review_prod_status_created_idx" ON "review"."product_review"("product_id", "status", "created_at");
CREATE INDEX "product_review_prod_status_helpful_idx" ON "review"."product_review"("product_id", "status", "helpful_count");
CREATE INDEX "product_review_status_created_idx" ON "review"."product_review"("status", "created_at");
CREATE INDEX "product_review_account_idx" ON "review"."product_review"("account_id");

CREATE TABLE "review"."review_media" (
  "id" UUID NOT NULL,
  "review_id" UUID NOT NULL,
  "media_type" "review"."ReviewMediaType" NOT NULL DEFAULT 'image',
  "storage_key" TEXT NOT NULL,
  "thumbnail_key" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "review_media_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "review_media_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "review"."product_review"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "review_media_review_sort_idx" ON "review"."review_media"("review_id", "sort_order");

CREATE TABLE "review"."review_vote" (
  "review_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "helpful" BOOLEAN NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "review_vote_pkey" PRIMARY KEY ("review_id", "account_id"),
  CONSTRAINT "review_vote_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "review"."product_review"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "review"."product_question" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "question_text" TEXT NOT NULL,
  "status" "review"."QaStatus" NOT NULL DEFAULT 'published',
  "upvotes" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "product_question_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "product_question_prod_status_created_idx" ON "review"."product_question"("product_id", "status", "created_at");
CREATE INDEX "product_question_status_created_idx" ON "review"."product_question"("status", "created_at");

CREATE TABLE "review"."product_answer" (
  "id" UUID NOT NULL,
  "question_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "author_type" "review"."QaAuthorType" NOT NULL,
  "is_verified_purchase" BOOLEAN NOT NULL DEFAULT false,
  "answer_text" TEXT NOT NULL,
  "status" "review"."QaStatus" NOT NULL DEFAULT 'published',
  "is_accepted" BOOLEAN NOT NULL DEFAULT false,
  "upvotes" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "product_answer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_answer_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "review"."product_question"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "product_answer_q_status_created_idx" ON "review"."product_answer"("question_id", "status", "created_at");

CREATE TABLE "review"."misinformation_report" (
  "id" UUID NOT NULL,
  "reporter_account_id" UUID NOT NULL,
  "target_type" "review"."ReportTargetType" NOT NULL,
  "target_id" UUID NOT NULL,
  "reason_category" "review"."ReportReasonCategory" NOT NULL,
  "evidence_text" TEXT,
  "evidence_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" "review"."ReportStatus" NOT NULL DEFAULT 'pending',
  "reviewer_account_id" UUID,
  "resolution_note" TEXT,
  "action_taken" "review"."ReportActionTaken",
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "misinformation_report_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "misinformation_report_status_created_idx" ON "review"."misinformation_report"("status", "created_at");
CREATE INDEX "misinformation_report_target_idx" ON "review"."misinformation_report"("target_type", "target_id");

CREATE TABLE "review"."dispute_case" (
  "id" UUID NOT NULL,
  "case_number" VARCHAR(32) NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "buyer_account_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "claim_reason" "review"."DisputeClaimReason" NOT NULL,
  "disputed_amount_minor" BIGINT NOT NULL,
  "status" "review"."DisputeStatus" NOT NULL DEFAULT 'opened',
  "seller_deadline_at" TIMESTAMPTZ(6) NOT NULL,
  "adjudicator_account_id" UUID,
  "resolution_summary" TEXT,
  "refund_transaction_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "dispute_case_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dispute_case_case_number_key" ON "review"."dispute_case"("case_number");
CREATE INDEX "dispute_case_sub_order_idx" ON "review"."dispute_case"("sub_order_id");
CREATE INDEX "dispute_case_order_idx" ON "review"."dispute_case"("order_id");
CREATE INDEX "dispute_case_buyer_created_idx" ON "review"."dispute_case"("buyer_account_id", "created_at");
CREATE INDEX "dispute_case_seller_status_deadline_idx" ON "review"."dispute_case"("seller_id", "status", "seller_deadline_at");
CREATE INDEX "dispute_case_status_deadline_idx" ON "review"."dispute_case"("status", "seller_deadline_at");

CREATE TABLE "review"."dispute_message" (
  "id" UUID NOT NULL,
  "dispute_id" UUID NOT NULL,
  "sender_account_id" UUID NOT NULL,
  "sender_role" "review"."DisputeSenderRole" NOT NULL,
  "body" TEXT NOT NULL,
  "attachment_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "dispute_message_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dispute_message_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "review"."dispute_case"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "dispute_message_dispute_created_idx" ON "review"."dispute_message"("dispute_id", "created_at");

CREATE TABLE "review"."outbox" (
  "id" UUID NOT NULL,
  "aggregate_type" VARCHAR(64) NOT NULL,
  "aggregate_id" UUID NOT NULL,
  "event_type" VARCHAR(64) NOT NULL,
  "payload" JSONB NOT NULL,
  "headers" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(6),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,

  CONSTRAINT "outbox_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "review_outbox_pending_idx" ON "review"."outbox"("published_at", "created_at");
