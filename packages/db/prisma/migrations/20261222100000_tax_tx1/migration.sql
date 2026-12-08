-- plan/33 TX1 (expand only). Stripe tax codes on categories and products (TX-T3): the effective
-- code is the product's, else the nearest category up the tree, else general goods. Tax-exempt
-- buyers marked by staff (TX-T17): exempt while a reason is set and the end date (UTC) is not past.
ALTER TABLE "catalog"."category" ADD COLUMN IF NOT EXISTS "tax_code" VARCHAR(20);
ALTER TABLE "catalog"."category" DROP CONSTRAINT IF EXISTS "category_tax_code_format";
ALTER TABLE "catalog"."category"
  ADD CONSTRAINT "category_tax_code_format" CHECK ("tax_code" IS NULL OR "tax_code" ~ '^txcd_[0-9]{8}$');

ALTER TABLE "catalog"."product" ADD COLUMN IF NOT EXISTS "tax_code" VARCHAR(20);
ALTER TABLE "catalog"."product" DROP CONSTRAINT IF EXISTS "product_tax_code_format";
ALTER TABLE "catalog"."product"
  ADD CONSTRAINT "product_tax_code_format" CHECK ("tax_code" IS NULL OR "tax_code" ~ '^txcd_[0-9]{8}$');

ALTER TABLE "identity"."account"
  ADD COLUMN IF NOT EXISTS "tax_exempt_reason" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "tax_exempt_until" DATE,
  ADD COLUMN IF NOT EXISTS "tax_exempt_set_by" UUID,
  ADD COLUMN IF NOT EXISTS "tax_exempt_set_at" TIMESTAMPTZ(6);
ALTER TABLE "identity"."account" DROP CONSTRAINT IF EXISTS "account_tax_exempt_complete";
ALTER TABLE "identity"."account"
  ADD CONSTRAINT "account_tax_exempt_complete" CHECK (
    ("tax_exempt_reason" IS NULL AND "tax_exempt_until" IS NULL AND "tax_exempt_set_by" IS NULL AND "tax_exempt_set_at" IS NULL)
    OR ("tax_exempt_reason" IS NOT NULL AND "tax_exempt_set_by" IS NOT NULL AND "tax_exempt_set_at" IS NOT NULL)
  );

-- buyer:tax for Admin and Super Admin (TX-T18).
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at") VALUES
  (gen_random_uuid(), 'buyer:tax', 'Mark a buyer tax exempt and remove it', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" IN ('ADMIN', 'SUPER_ADMIN') AND p."key" = 'buyer:tax'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- Order-side tax fields (TX-T3, TX-T8, TX-T9). Filled from TX2 on; older rows keep null / 0.
ALTER TABLE "orders"."order_line" ADD COLUMN IF NOT EXISTS "tax_code" VARCHAR(20);
ALTER TABLE "orders"."sub_order"
  ADD COLUMN IF NOT EXISTS "tax_calculation_ref" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "shipping_tax_minor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "orders"."sub_order" DROP CONSTRAINT IF EXISTS "sub_order_shipping_tax_nonneg";
ALTER TABLE "orders"."sub_order"
  ADD CONSTRAINT "sub_order_shipping_tax_nonneg" CHECK ("shipping_tax_minor" >= 0);
ALTER TABLE "orders"."checkout_session" ADD COLUMN IF NOT EXISTS "tax_quote" JSONB;

-- TX-T12: Stripe tax transactions per parcel. A sale (reference = parcel id) when the parcel is
-- placed; a reversal (reference = refund / chargeback id, negative tax) when money goes back.
-- Append-only: rows are never changed or deleted.
CREATE TABLE IF NOT EXISTS "payment"."tax_transaction" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "sub_order_id" UUID NOT NULL,
  "kind" VARCHAR(10) NOT NULL,
  "stripe_ref" VARCHAR(100) NOT NULL,
  "reference" VARCHAR(100) NOT NULL,
  "amount_tax_minor" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "tax_transaction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tax_transaction_kind" CHECK ("kind" IN ('sale', 'reversal')),
  CONSTRAINT "tax_transaction_sign" CHECK (
    ("kind" = 'sale' AND "amount_tax_minor" >= 0) OR ("kind" = 'reversal' AND "amount_tax_minor" <= 0)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "tax_transaction_stripe_ref_key" ON "payment"."tax_transaction"("stripe_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "tax_transaction_reference_key" ON "payment"."tax_transaction"("reference");
CREATE INDEX IF NOT EXISTS "tax_transaction_sub_order_idx" ON "payment"."tax_transaction"("sub_order_id");

CREATE OR REPLACE FUNCTION "payment"."tax_transaction_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'payment.tax_transaction is append-only: % refused', TG_OP
        USING ERRCODE = 'restrict_violation';
END $$;
DROP TRIGGER IF EXISTS "tax_transaction_append_only" ON "payment"."tax_transaction";
CREATE TRIGGER "tax_transaction_append_only" BEFORE UPDATE OR DELETE ON "payment"."tax_transaction"
    FOR EACH ROW EXECUTE FUNCTION "payment"."tax_transaction_refuse_change"();
DROP TRIGGER IF EXISTS "tax_transaction_no_truncate" ON "payment"."tax_transaction";
CREATE TRIGGER "tax_transaction_no_truncate" BEFORE TRUNCATE ON "payment"."tax_transaction"
    FOR EACH STATEMENT EXECUTE FUNCTION "payment"."tax_transaction_refuse_change"();
