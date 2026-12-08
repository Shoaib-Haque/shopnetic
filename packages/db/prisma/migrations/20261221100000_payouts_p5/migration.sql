-- plan/45 P5 (expand only, PO-T31): one monthly statement per seller and month (UTC). The PDF and
-- CSV files live in the storage bucket under statements/{seller_id}/{YYYY-MM}.pdf|.csv; downloads
-- only through the API (short signed URL). Re-running a month replaces the files and updates the row.
CREATE TABLE IF NOT EXISTS "payment"."seller_statement" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "seller_id" UUID NOT NULL,
  "month" DATE NOT NULL,
  "pdf_key" VARCHAR(200) NOT NULL,
  "csv_key" VARCHAR(200) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

  CONSTRAINT "seller_statement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "seller_statement_month_first_day" CHECK (EXTRACT(DAY FROM "month") = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "seller_statement_seller_month_key" ON "payment"."seller_statement"("seller_id", "month");
