-- plan/55 FR-T17: a bank reported a payment as fraud. One row per warning; ids only.
CREATE TABLE "fraud"."early_warning" (
  "warning_ref" VARCHAR(128) NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "fraud_type" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "early_warning_pkey" PRIMARY KEY ("warning_ref")
);
CREATE INDEX "early_warning_account_idx" ON "fraud"."early_warning" ("account_id");
CREATE INDEX "early_warning_order_idx" ON "fraud"."early_warning" ("order_id");
