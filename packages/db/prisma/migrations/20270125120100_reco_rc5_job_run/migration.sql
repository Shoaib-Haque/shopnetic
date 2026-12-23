-- plan/52 RC-T20, RC-T82: one row per run of the hourly and nightly recommendation jobs, with the
-- rows written per kind; feeds "Last job runs" on the admin Suggestions page and the empty-kind check.
CREATE TYPE "reco"."RecoJob" AS ENUM ('hourly', 'nightly');

CREATE TABLE "reco"."job_run" (
  "id" UUID NOT NULL,
  "job" "reco"."RecoJob" NOT NULL,
  "started_at" TIMESTAMPTZ(6) NOT NULL,
  "finished_at" TIMESTAMPTZ(6) NOT NULL,
  "counts" JSONB NOT NULL,
  "failed" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "correlation_id" VARCHAR(64),
  CONSTRAINT "job_run_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "job_run_job_finished_idx" ON "reco"."job_run" ("job", "finished_at" DESC);
