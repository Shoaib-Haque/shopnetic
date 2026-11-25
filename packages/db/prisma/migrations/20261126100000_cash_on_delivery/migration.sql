-- Cash on delivery (plan/42 sections 3 and 6, OL-6). Expand-only: three new tables.

-- One hand-in of one staff member at the cash office. The id comes from the caller, so a repeated
-- request is recorded once.
CREATE TABLE "payment"."cash_handin" (
    "id" UUID NOT NULL,
    "staff_account_id" UUID NOT NULL,
    "expected_minor" BIGINT NOT NULL,
    "received_minor" BIGINT NOT NULL,
    "difference_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "note" VARCHAR(500),
    "confirmed_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_handin_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cash_handin_amounts_check" CHECK ("expected_minor" > 0 AND "received_minor" >= 0 AND "difference_minor" = "received_minor" - "expected_minor"),
    CONSTRAINT "cash_handin_note_check" CHECK ("difference_minor" = 0 OR "note" IS NOT NULL),
    CONSTRAINT "cash_handin_not_own_check" CHECK ("confirmed_by" <> "staff_account_id")
);
CREATE INDEX "cash_handin_staff_idx" ON "payment"."cash_handin"("staff_account_id", "id");

-- The cash of one parcel. Without a hand-in the staff member still has it.
CREATE TABLE "payment"."cash_collection" (
    "id" UUID NOT NULL,
    "sub_order_id" UUID NOT NULL,
    "staff_account_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "handin_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_collection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cash_collection_amount_check" CHECK ("amount_minor" > 0)
);
CREATE UNIQUE INDEX "cash_collection_sub_order_id_key" ON "payment"."cash_collection"("sub_order_id");
CREATE INDEX "cash_collection_staff_handin_idx" ON "payment"."cash_collection"("staff_account_id", "handin_id");
ALTER TABLE "payment"."cash_collection" ADD CONSTRAINT "cash_collection_handin_id_fkey" FOREIGN KEY ("handin_id") REFERENCES "payment"."cash_handin"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Cash parcels the buyer did not take. Two that are not cleared hide cash on delivery (OL-D24).
CREATE TABLE "orders"."cod_unpaid" (
    "sub_order_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "reason" "orders"."DeliveryAttemptReason" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cleared_at" TIMESTAMPTZ(6),
    "cleared_by" UUID,
    "clear_note" VARCHAR(500),

    CONSTRAINT "cod_unpaid_pkey" PRIMARY KEY ("sub_order_id"),
    CONSTRAINT "cod_unpaid_cleared_check" CHECK (("cleared_at" IS NULL) = ("cleared_by" IS NULL) AND ("cleared_at" IS NULL) = ("clear_note" IS NULL))
);
CREATE INDEX "cod_unpaid_account_cleared_idx" ON "orders"."cod_unpaid"("account_id", "cleared_at");
ALTER TABLE "orders"."cod_unpaid" ADD CONSTRAINT "cod_unpaid_sub_order_id_fkey" FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
