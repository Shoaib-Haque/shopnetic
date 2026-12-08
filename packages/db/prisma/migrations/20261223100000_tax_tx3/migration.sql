-- plan/33 TX3 (expand only). Tax recording in Stripe (TX-T13 – TX-T15) and the admin tax block (TX-T19).

-- A parcel with tax and no tax transaction in Stripe 1 h after payment, or one Stripe refused
-- (`tax_not_recorded`); a calculation that ended before it was recorded (`tax_calculation_expired`).
ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'tax_not_recorded';
ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'tax_calculation_expired';

-- The buyer was tax exempt when the parcel was placed (TX-D6); shown on the admin order page.
ALTER TABLE "orders"."sub_order" ADD COLUMN IF NOT EXISTS "tax_exempt" BOOLEAN NOT NULL DEFAULT false;
