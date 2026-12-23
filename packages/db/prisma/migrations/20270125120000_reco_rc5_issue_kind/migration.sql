-- plan/52 RC-T20: a recommendations job wrote 0 rows for a kind that had more than 100 a day before.
ALTER TYPE "payment"."ReconciliationIssueKind" ADD VALUE IF NOT EXISTS 'reco_job_empty';
