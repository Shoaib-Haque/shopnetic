-- plan/43 BM3b: when the nightly job could not anonymize a due account (open parcel or dispute)
-- and emailed the buyer that it waits. Set once per request, so the buyer gets one such email.
ALTER TABLE "identity"."account" ADD COLUMN "deletion_wait_notified_at" TIMESTAMPTZ(6);
