-- RT0 Migration D: Add return_rejected to review.DisputeClaimReason in its own migration.
ALTER TYPE "review"."DisputeClaimReason" ADD VALUE IF NOT EXISTS 'return_rejected';
