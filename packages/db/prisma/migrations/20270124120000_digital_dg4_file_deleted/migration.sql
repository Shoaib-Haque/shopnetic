-- plan/51 DG4 (DG-T20): files whose stored copy the cleanup job deleted. Expand-only.
ALTER TABLE "digital"."file" ADD COLUMN "deleted_at" TIMESTAMPTZ(6);
