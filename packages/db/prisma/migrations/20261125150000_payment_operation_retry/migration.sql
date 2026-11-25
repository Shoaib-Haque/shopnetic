-- Retry bookkeeping of payment operations (plan/42 section 5, OL-2b). Expand-only: new columns with defaults.

ALTER TABLE "payment"."capture"
    ADD COLUMN "try_no" SMALLINT NOT NULL DEFAULT 1,
    ADD COLUMN "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD CONSTRAINT "capture_try_no_check" CHECK ("try_no" >= 1);

ALTER TABLE "payment"."refund"
    ADD COLUMN "try_no" SMALLINT NOT NULL DEFAULT 1,
    ADD COLUMN "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD CONSTRAINT "refund_try_no_check" CHECK ("try_no" >= 1);

ALTER TABLE "payment"."authorization"
    ADD COLUMN "void_try_no" SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN "void_attempts" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "void_next_attempt_at" TIMESTAMPTZ(6),
    ADD CONSTRAINT "authorization_void_try_no_check" CHECK ("void_try_no" >= 0),
    ADD CONSTRAINT "authorization_void_attempts_check" CHECK ("void_attempts" >= 0),
    ADD CONSTRAINT "authorization_void_pending_check" CHECK ("status" <> 'void_pending' OR ("void_try_no" >= 1 AND "void_next_attempt_at" IS NOT NULL));

CREATE INDEX "payment_auth_status_void_next_idx" ON "payment"."authorization"("status", "void_next_attempt_at");
