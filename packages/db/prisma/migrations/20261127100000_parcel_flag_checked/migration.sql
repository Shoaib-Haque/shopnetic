-- Admin marks a parcel delivered without the buyer's code as checked (plan/42 section 8, OL-7a).
-- Expand-only: two nullable columns.
ALTER TABLE "orders"."parcel" ADD COLUMN "flag_checked_at" TIMESTAMPTZ(6);
ALTER TABLE "orders"."parcel" ADD COLUMN "flag_checked_by" UUID;

ALTER TABLE "orders"."parcel" ADD CONSTRAINT "parcel_flag_checked_check" CHECK (
    ("flag_checked_at" IS NULL) = ("flag_checked_by" IS NULL)
    AND ("flag_checked_at" IS NULL OR "flagged_at" IS NOT NULL)
);
