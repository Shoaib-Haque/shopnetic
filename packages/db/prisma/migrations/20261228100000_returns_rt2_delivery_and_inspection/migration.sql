-- Expand-only migration for plan/47 RT2: return pickup assignment, attempts, code tries, reminder tracking

ALTER TABLE "orders"."return_request"
  ADD COLUMN IF NOT EXISTS "assigned_to" UUID,
  ADD COLUMN IF NOT EXISTS "assigned_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "code_tries" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "seller_reminder_sent_at" TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS "return_request_assigned_to_idx"
  ON "orders"."return_request" ("assigned_to");

CREATE TABLE IF NOT EXISTS "orders"."return_attempt" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "return_id" UUID NOT NULL,
  "attempt_no" INTEGER NOT NULL,
  "staff_account_id" UUID NOT NULL,
  "reason" "orders"."DeliveryAttemptReason" NOT NULL,
  "note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "return_attempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "return_attempt_return_id_fkey"
    FOREIGN KEY ("return_id") REFERENCES "orders"."return_request"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "return_attempt_return_no_uniq"
  ON "orders"."return_attempt" ("return_id", "attempt_no");

CREATE INDEX IF NOT EXISTS "return_attempt_return_id_idx"
  ON "orders"."return_attempt" ("return_id");
