-- Stripe S5-fix2 M2: track daily reconciliation runs for missed-run catch-up and concurrent claim.
-- Expand-only migration; safe for rolling deployments.

CREATE TYPE "payment"."ReconciliationRunStatus" AS ENUM (
  'ok',
  'running',
  'failed'
);

CREATE TABLE "payment"."reconciliation_run" (
  "day" DATE NOT NULL,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(6),
  "transactions_read" INTEGER NOT NULL DEFAULT 0,
  "matched" INTEGER NOT NULL DEFAULT 0,
  "issues_new" INTEGER NOT NULL DEFAULT 0,
  "fees_posted" INTEGER NOT NULL DEFAULT 0,
  "status" "payment"."ReconciliationRunStatus" NOT NULL,
  "error_code" VARCHAR(64),

  CONSTRAINT "reconciliation_run_pkey" PRIMARY KEY ("day")
);
