-- plan/51 DG4 (DG-T46, DG-T48): refunds of unused digital items, and markers for the jobs.
-- Expand only: new columns with defaults or nullable, no row is changed.

-- A refund of some units of a digital part (refund lines, no return, no box). Every refund so far
-- is not one.
ALTER TABLE "payment"."refund"
  ADD COLUMN "digital" BOOLEAN NOT NULL DEFAULT false;

-- The refund that paid this unit back (DG-T15). Id only, like `refund.parcel_id`.
ALTER TABLE "digital"."access"
  ADD COLUMN "refund_id" UUID,
  -- DG-T20: the "access ends in 30 days" mail was sent.
  ADD COLUMN "reminded_at" TIMESTAMPTZ(6);

CREATE INDEX "access_refund_idx" ON "digital"."access" ("refund_id");

-- DG-T20: the seller was told the free keys are running out; cleared when keys are added.
ALTER TABLE "inventory"."offer"
  ADD COLUMN "digital_low_keys_at" TIMESTAMPTZ(6);
