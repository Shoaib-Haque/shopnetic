-- Stripe S5: nightly reconciliation issues table + succeeded_at timestamps (plan/44 SP-T32).
-- Expand-only migration; safe for rolling deployments.

CREATE TYPE "payment"."ReconciliationIssueKind" AS ENUM (
  'missing_at_stripe',
  'missing_here',
  'amount_mismatch',
  'fee_mismatch',
  'refund_failed',
  'partial_dispute',
  'other'
);

CREATE TABLE "payment"."reconciliation_issue" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" "payment"."ReconciliationIssueKind" NOT NULL,
  "provider_ref" VARCHAR(128),
  "our_ref" UUID,
  "expected_minor" BIGINT,
  "actual_minor" BIGINT,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "day" DATE NOT NULL,
  "detected_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" TIMESTAMPTZ(6),
  "resolved_by" UUID,
  "note" TEXT,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "reconciliation_issue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reconciliation_issue_resolved_by_fkey"
    FOREIGN KEY ("resolved_by") REFERENCES "identity"."account"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "reconciliation_issue_kind_provider_our_key"
  ON "payment"."reconciliation_issue" ("kind", "provider_ref", "our_ref") NULLS NOT DISTINCT;

CREATE INDEX "reconciliation_issue_resolved_detected_idx"
  ON "payment"."reconciliation_issue" ("resolved_at", "detected_at" DESC);

CREATE INDEX "reconciliation_issue_day_idx"
  ON "payment"."reconciliation_issue" ("day");

ALTER TABLE "payment"."capture" ADD COLUMN "succeeded_at" TIMESTAMPTZ(6);
ALTER TABLE "payment"."refund" ADD COLUMN "succeeded_at" TIMESTAMPTZ(6);

UPDATE "payment"."capture"
SET "succeeded_at" = "updated_at"
WHERE "status" = 'succeeded' AND "succeeded_at" IS NULL;

UPDATE "payment"."refund"
SET "succeeded_at" = "updated_at"
WHERE "status" = 'succeeded' AND "succeeded_at" IS NULL;
