-- plan/51 DG1 (DG-T28): staff review a digital offer's files or keys before it can be sold.
-- Expand-only. Physical offers never use these columns.
ALTER TABLE "inventory"."offer"
  ADD COLUMN "digital_approved_at" TIMESTAMPTZ(3),
  ADD COLUMN "digital_approved_by" UUID,
  ADD COLUMN "digital_review_note" TEXT;

ALTER TABLE "inventory"."offer"
  ADD CONSTRAINT "offer_digital_approved_check"
  CHECK (("digital_approved_at" IS NULL) = ("digital_approved_by" IS NULL));

ALTER TABLE "inventory"."offer"
  ADD CONSTRAINT "offer_digital_review_note_check"
  CHECK ("digital_review_note" IS NULL OR char_length("digital_review_note") BETWEEN 5 AND 500);
