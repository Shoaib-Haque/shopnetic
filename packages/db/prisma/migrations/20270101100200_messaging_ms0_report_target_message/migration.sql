-- MS0 Migration C: Add message to review.ReportTargetType in its own migration (plan/48 MS-T10)
ALTER TYPE "review"."ReportTargetType" ADD VALUE IF NOT EXISTS 'message';
