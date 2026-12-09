-- plan/46 INV2a (expand only): flag paid parcels / succeeded refunds with no stored PDF after 1 h (INV-T9).
ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'document_not_issued';
