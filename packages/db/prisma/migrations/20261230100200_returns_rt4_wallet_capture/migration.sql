-- plan/47 RT4: a card parcel paid wholly with the buyer wallet has no authorization. Its paid
-- moment is a capture of 0 with no authorization, so invoices, tax records and reports find it
-- like any card parcel. Every capture with an authorization still needs an amount above 0.
-- NOT VALID + VALIDATE keeps the swap short on a large table.
ALTER TABLE "payment"."capture"
  ADD CONSTRAINT "capture_amount_minor_wallet_check"
  CHECK ("amount_minor" > 0 OR ("amount_minor" = 0 AND "authorization_id" IS NULL)) NOT VALID;
ALTER TABLE "payment"."capture" VALIDATE CONSTRAINT "capture_amount_minor_wallet_check";
ALTER TABLE "payment"."capture" DROP CONSTRAINT "capture_amount_minor_check";
