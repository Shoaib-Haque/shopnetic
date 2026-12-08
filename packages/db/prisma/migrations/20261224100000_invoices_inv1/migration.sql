-- plan/46 INV1 (expand only). Seller business address (INV-D11) and stored documents (INV-T1, INV-T2).

-- Seller-of-record address printed on invoices; null until the seller fills it in.
ALTER TABLE "seller"."seller" ADD COLUMN IF NOT EXISTS "business_address" JSONB;

CREATE TYPE "orders"."DocumentKind" AS ENUM ('invoice', 'credit_note');

-- One invoice per paid parcel, one credit note per succeeded refund. Append-only.
CREATE TABLE "orders"."document" (
    "id" UUID NOT NULL,
    "kind" "orders"."DocumentKind" NOT NULL,
    "number" VARCHAR(32) NOT NULL,
    "year" SMALLINT NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "refund_id" UUID,
    "invoice_id" UUID,
    "snapshot" JSONB NOT NULL,
    "pdf_key" VARCHAR(200),
    "issued_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "document_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "document_kind_refs_check" CHECK (
        ("kind" = 'invoice' AND "refund_id" IS NULL AND "invoice_id" IS NULL)
        OR ("kind" = 'credit_note' AND "refund_id" IS NOT NULL AND "invoice_id" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "document_number_key" ON "orders"."document"("number");
CREATE INDEX "document_sub_order_idx" ON "orders"."document"("sub_order_id");
CREATE INDEX "document_pdf_key_idx" ON "orders"."document"("pdf_key");
-- One invoice per parcel, one credit note per refund.
CREATE UNIQUE INDEX "document_invoice_per_parcel_key" ON "orders"."document"("sub_order_id") WHERE "kind" = 'invoice';
CREATE UNIQUE INDEX "document_credit_note_per_refund_key" ON "orders"."document"("refund_id") WHERE "kind" = 'credit_note';

-- Gap-free numbering per kind and year.
CREATE TABLE "orders"."document_sequence" (
    "kind" "orders"."DocumentKind" NOT NULL,
    "year" SMALLINT NOT NULL,
    "last_no" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "document_sequence_pkey" PRIMARY KEY ("kind", "year")
);

-- Append-only: rows are never deleted, and only pdf_key / updated_at may change.
CREATE OR REPLACE FUNCTION "orders"."document_guard"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'orders.document is append-only';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.number IS DISTINCT FROM OLD.number OR NEW.year IS DISTINCT FROM OLD.year
     OR NEW.sub_order_id IS DISTINCT FROM OLD.sub_order_id
     OR NEW.refund_id IS DISTINCT FROM OLD.refund_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
     OR NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.pdf_key IS NOT NULL AND NEW.pdf_key IS DISTINCT FROM OLD.pdf_key) THEN
    RAISE EXCEPTION 'orders.document is append-only (only pdf_key may be set once)';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "document_guard" BEFORE UPDATE OR DELETE ON "orders"."document"
  FOR EACH ROW EXECUTE FUNCTION "orders"."document_guard"();
