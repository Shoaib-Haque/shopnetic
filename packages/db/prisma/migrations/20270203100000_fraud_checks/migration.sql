-- plan/55 FR0: risk signs per order, card tries, changed limits. New tables only; ids, no foreign
-- keys to other schemas (FR-T2).
CREATE SCHEMA IF NOT EXISTS "fraud";

CREATE TYPE "fraud"."CheckState" AS ENUM ('clear', 'noted', 'held', 'approved', 'cancelled', 'expired');
CREATE TYPE "fraud"."CardTryResult" AS ENUM ('started', 'needs_action', 'approved', 'declined', 'error');

CREATE TABLE "fraud"."order_check" (
  "order_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "state" "fraud"."CheckState" NOT NULL,
  "would_hold" BOOLEAN NOT NULL DEFAULT false,
  "signs" JSONB NOT NULL DEFAULT '[]',
  "address_hash" CHAR(64),
  "network_hash" CHAR(64),
  "deadline_at" TIMESTAMPTZ(6),
  "reminded_at" TIMESTAMPTZ(6),
  "decided_at" TIMESTAMPTZ(6),
  "decided_by" UUID,
  "note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "order_check_pkey" PRIMARY KEY ("order_id"),
  -- A waiting order always has an end (FR-D2).
  CONSTRAINT "order_check_held_chk" CHECK ("state" <> 'held' OR "deadline_at" IS NOT NULL)
);
CREATE INDEX "order_check_state_created_idx" ON "fraud"."order_check" ("state", "created_at");
CREATE INDEX "order_check_account_idx" ON "fraud"."order_check" ("account_id", "created_at");
CREATE INDEX "order_check_address_idx" ON "fraud"."order_check" ("address_hash", "created_at");
CREATE INDEX "order_check_network_idx" ON "fraud"."order_check" ("network_hash", "created_at");

CREATE TABLE "fraud"."card_attempt" (
  "id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "session_id" UUID NOT NULL,
  "order_id" UUID,
  "network_hash" CHAR(64),
  "fingerprint" VARCHAR(128),
  "result" "fraud"."CardTryResult" NOT NULL DEFAULT 'started',
  "decline_code" VARCHAR(64),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "card_attempt_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "card_attempt_account_idx" ON "fraud"."card_attempt" ("account_id", "created_at");
CREATE INDEX "card_attempt_network_idx" ON "fraud"."card_attempt" ("network_hash", "created_at");
CREATE INDEX "card_attempt_fingerprint_idx" ON "fraud"."card_attempt" ("fingerprint", "created_at");
CREATE INDEX "card_attempt_created_idx" ON "fraud"."card_attempt" ("created_at");

-- Only changed limits have a row; the start values live in the contracts package.
CREATE TABLE "fraud"."setting" (
  "key" VARCHAR(40) NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "value" INTEGER,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_by" UUID,
  CONSTRAINT "setting_pkey" PRIMARY KEY ("key")
);
