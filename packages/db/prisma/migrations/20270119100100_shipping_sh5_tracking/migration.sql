-- SH5a (plan/50 SH-T61): tracking columns on shipping.label and shipping.tracking_event table.
ALTER TABLE "shipping"."label"
  ADD COLUMN IF NOT EXISTS "tracking_status" VARCHAR(24),
  ADD COLUMN IF NOT EXISTS "tracking_substatus" VARCHAR(80),
  ADD COLUMN IF NOT EXISTS "first_scan_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "last_event_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "checked_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "no_scan_reminded_at" TIMESTAMPTZ(6);

CREATE TABLE IF NOT EXISTS "shipping"."tracking_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider" VARCHAR(16) NOT NULL,
  "event_ref" VARCHAR(128) NOT NULL,
  "label_id" UUID,
  "tracking_no" VARCHAR(64) NOT NULL,
  "status" VARCHAR(24) NOT NULL,
  "substatus" VARCHAR(80),
  "event_at" TIMESTAMPTZ(6) NOT NULL,
  "city" VARCHAR(80),
  "state" VARCHAR(32),
  "country" VARCHAR(8),
  "source" VARCHAR(16) NOT NULL,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMPTZ(6),
  "error" VARCHAR(255),
  "tries" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "tracking_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tracking_event_provider_ref_key" UNIQUE ("provider", "event_ref"),
  CONSTRAINT "tracking_event_source_check" CHECK ("source" IN ('webhook', 'check')),
  CONSTRAINT "tracking_event_tries_check" CHECK ("tries" >= 0)
);

CREATE INDEX IF NOT EXISTS "tracking_event_label_event_idx"
  ON "shipping"."tracking_event" ("label_id", "event_at");
CREATE INDEX IF NOT EXISTS "tracking_event_tracking_no_idx"
  ON "shipping"."tracking_event" ("tracking_no", "received_at");
CREATE INDEX IF NOT EXISTS "tracking_event_pending_idx"
  ON "shipping"."tracking_event" ("processed_at", "received_at")
  WHERE "processed_at" IS NULL;
CREATE INDEX IF NOT EXISTS "label_tracking_check_idx"
  ON "shipping"."label" ("status", "first_scan_at", "last_event_at", "checked_at");
