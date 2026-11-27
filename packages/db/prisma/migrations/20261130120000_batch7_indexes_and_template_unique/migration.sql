-- Expand-only indexes for Batch 7:
-- 1) Partial unique index on active notification templates (event_key, channel, locale)
-- 2) Indexes supporting Admin "Waiting for pickup" sort by (auth_expires_at ASC NULLS LAST, id ASC)

CREATE UNIQUE INDEX IF NOT EXISTS "notification_template_one_active_idx"
  ON "identity"."notification_template" ("event_key", "channel", "locale")
  WHERE "is_active" = true;

CREATE INDEX IF NOT EXISTS "sub_order_status_id_idx"
  ON "orders"."sub_order" ("status", "id");

CREATE INDEX IF NOT EXISTS "payment_auth_expires_sub_order_idx"
  ON "payment"."authorization" ("auth_expires_at" ASC NULLS LAST, "sub_order_id");
