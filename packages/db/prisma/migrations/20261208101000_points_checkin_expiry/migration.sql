-- Daily check-in and points expiry (plan/34 C6b CI1, CI2, EX1, EX2). Expand-only.

-- One check-in per buyer per day; `day` is the buyer's own date (CP-D52). `streak_day` is 1..7.
CREATE TABLE "promotion"."points_checkin" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "day" DATE NOT NULL,
  "streak_day" INTEGER NOT NULL,
  "points" INTEGER NOT NULL,
  "entry_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "points_checkin_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "points_checkin_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "promotion"."points_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "points_checkin_streak_check" CHECK ("streak_day" BETWEEN 1 AND 7),
  CONSTRAINT "points_checkin_points_check" CHECK ("points" > 0)
);

CREATE UNIQUE INDEX "points_checkin_account_day_key" ON "promotion"."points_checkin" ("account_id", "day");
CREATE UNIQUE INDEX "points_checkin_entry_id_key" ON "promotion"."points_checkin" ("entry_id");

-- EX2: a batch is warned about once, 14 days before it expires.
ALTER TABLE "promotion"."points_entry" ADD COLUMN "expiry_warned_at" TIMESTAMPTZ(6);
-- EX1: the nightly job finds due batches by date.
CREATE INDEX "points_entry_due_batch_idx" ON "promotion"."points_entry" ("expires_at") WHERE "remaining" > 0;
