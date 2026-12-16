-- SH2 (plan/50 SH-T3, SH-T15, SH-T20): several boxes per seller part, each with its own status.
ALTER TABLE "orders"."parcel" ALTER COLUMN "status" SET NOT NULL;

-- One box per seller part until now. `parcel_sub_order_box_no_key` (SH0) covers the lookups.
DROP INDEX "orders"."parcel_sub_order_id_key";

-- Delivery lists, admin lists and the daily overdue mail read boxes by status.
CREATE INDEX "parcel_status_assigned_to_idx" ON "orders"."parcel" ("status", "assigned_to");

-- Which box the card was charged for (the first one to leave). The settle job marks this one as
-- picked up when the bank answered late. NULL on captures before SH2: their part has one box.
ALTER TABLE "payment"."capture" ADD COLUMN "parcel_id" UUID;
