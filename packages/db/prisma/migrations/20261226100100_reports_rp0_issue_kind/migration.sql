-- RP-T4: Reconciliation issue kind when daily report totals disagree with the ledger (plan/30).
ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'report_ledger_mismatch';
