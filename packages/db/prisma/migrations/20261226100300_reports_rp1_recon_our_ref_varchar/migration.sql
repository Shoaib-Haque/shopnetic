-- Allow non-UUID references in payment.reconciliation_issue.our_ref (e.g. UTC day 'YYYY-MM-DD' for report_ledger_mismatch per plan/30 RP-T4).
ALTER TABLE "payment"."reconciliation_issue"
  ALTER COLUMN "our_ref" TYPE VARCHAR(128) USING "our_ref"::text;
