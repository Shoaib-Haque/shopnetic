-- Stripe S5-fix H1: truncate existing reconciliation_issue.updated_at to millisecond precision
-- so Prisma's ms-precision Date reads match DB values cleanly. Expand-only.

UPDATE "payment"."reconciliation_issue"
SET "updated_at" = date_trunc('milliseconds', "updated_at");
