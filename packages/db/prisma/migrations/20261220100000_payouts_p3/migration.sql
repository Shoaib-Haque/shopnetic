-- plan/45 P3 (expand only): why each seller was skipped in a weekly run, for the admin run page.
-- JSON array of { "sellerId": uuid, "payableMinor": number, "reasons": string[] }; null for runs
-- finished before P3.
ALTER TABLE "payment"."payout_run" ADD COLUMN "skipped_detail" JSONB;
