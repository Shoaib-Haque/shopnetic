-- Reminder timestamps for the order deadline sweeper (plan/42 section 8, OL-7b).
-- Expand-only: three nullable columns.
ALTER TABLE "orders"."sub_order" ADD COLUMN "ship_by_reminded_day_before_at" TIMESTAMPTZ(6);
ALTER TABLE "orders"."sub_order" ADD COLUMN "ship_by_reminded_day_of_at" TIMESTAMPTZ(6);
ALTER TABLE "payment"."authorization" ADD COLUMN "expiry_reminded_at" TIMESTAMPTZ(6);
