-- Expand-only CM2b migration (plan/49 CM-T12): when the seller was last told that this offer sold
-- out, so a cancelled order that puts it back does not send the same news again on the same day.
ALTER TABLE "promotion"."campaign_entry"
  ADD COLUMN IF NOT EXISTS "sold_out_notice_at" TIMESTAMPTZ(6);
