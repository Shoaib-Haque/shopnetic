-- Double-entry ledger (plan/42 section 4 and section 6, OL-2a). Expand-only: one new schema.
-- Append-only and always balanced, enforced here and not only in code.

CREATE SCHEMA IF NOT EXISTS "ledger";

CREATE TYPE "ledger"."LedgerAccountType" AS ENUM ('asset', 'liability', 'revenue', 'difference');
CREATE TYPE "ledger"."LedgerOwnerType" AS ENUM ('platform', 'seller', 'staff');
CREATE TYPE "ledger"."LedgerJournalType" AS ENUM ('sale', 'commission', 'release', 'refund', 'commission_reversal', 'cod_sale', 'cash_handin', 'reversal');

CREATE TABLE "ledger"."account" (
    "id" UUID NOT NULL,
    "code" VARCHAR(96) NOT NULL,
    "type" "ledger"."LedgerAccountType" NOT NULL,
    "owner_type" "ledger"."LedgerOwnerType" NOT NULL,
    "owner_id" UUID,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_account_owner_check" CHECK (("owner_type" = 'platform') = ("owner_id" IS NULL)),
    CONSTRAINT "ledger_account_currency_check" CHECK ("currency" = 'USD')
);

CREATE TABLE "ledger"."journal" (
    "id" UUID NOT NULL,
    "type" "ledger"."LedgerJournalType" NOT NULL,
    "ref_type" VARCHAR(32) NOT NULL,
    "ref_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "description" VARCHAR(200),
    "txid" BIGINT NOT NULL DEFAULT txid_current(),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_journal_currency_check" CHECK ("currency" = 'USD')
);

CREATE TABLE "ledger"."entry" (
    "id" UUID NOT NULL,
    "journal_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "debit_minor" BIGINT NOT NULL DEFAULT 0,
    "credit_minor" BIGINT NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_entry_one_side_check" CHECK (
        ("debit_minor" > 0 AND "credit_minor" = 0) OR ("credit_minor" > 0 AND "debit_minor" = 0)
    )
);

CREATE UNIQUE INDEX "account_code_key" ON "ledger"."account"("code");
CREATE INDEX "ledger_account_owner_idx" ON "ledger"."account"("owner_type", "owner_id");
CREATE UNIQUE INDEX "ledger_journal_type_ref_key" ON "ledger"."journal"("type", "ref_type", "ref_id");
CREATE INDEX "ledger_journal_ref_idx" ON "ledger"."journal"("ref_type", "ref_id");
CREATE INDEX "ledger_entry_journal_idx" ON "ledger"."entry"("journal_id");
CREATE INDEX "ledger_entry_account_created_idx" ON "ledger"."entry"("account_id", "created_at");

ALTER TABLE "ledger"."entry" ADD CONSTRAINT "entry_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "ledger"."journal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "ledger"."entry" ADD CONSTRAINT "entry_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger"."account"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- 1. Append-only: no update, delete or truncate, on any of the three tables.
CREATE FUNCTION "ledger"."refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ledger.% is append-only: % refused', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER "account_append_only" BEFORE UPDATE OR DELETE ON "ledger"."account"
    FOR EACH ROW EXECUTE FUNCTION "ledger"."refuse_change"();
CREATE TRIGGER "journal_append_only" BEFORE UPDATE OR DELETE ON "ledger"."journal"
    FOR EACH ROW EXECUTE FUNCTION "ledger"."refuse_change"();
CREATE TRIGGER "entry_append_only" BEFORE UPDATE OR DELETE ON "ledger"."entry"
    FOR EACH ROW EXECUTE FUNCTION "ledger"."refuse_change"();
CREATE TRIGGER "account_no_truncate" BEFORE TRUNCATE ON "ledger"."account"
    FOR EACH STATEMENT EXECUTE FUNCTION "ledger"."refuse_change"();
CREATE TRIGGER "journal_no_truncate" BEFORE TRUNCATE ON "ledger"."journal"
    FOR EACH STATEMENT EXECUTE FUNCTION "ledger"."refuse_change"();
CREATE TRIGGER "entry_no_truncate" BEFORE TRUNCATE ON "ledger"."entry"
    FOR EACH STATEMENT EXECUTE FUNCTION "ledger"."refuse_change"();

-- 2. A journal is closed when its transaction ends. txid_current() is the top-level
--    transaction id, so savepoints do not matter. The caller cannot choose the value.
CREATE FUNCTION "ledger"."stamp_journal"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW."txid" := txid_current();
    RETURN NEW;
END $$;

CREATE TRIGGER "journal_stamp" BEFORE INSERT ON "ledger"."journal"
    FOR EACH ROW EXECUTE FUNCTION "ledger"."stamp_journal"();

CREATE FUNCTION "ledger"."refuse_late_entry"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    journal_txid BIGINT;
BEGIN
    SELECT "txid" INTO journal_txid FROM "ledger"."journal" WHERE "id" = NEW."journal_id";
    -- A missing journal is left to the foreign key.
    IF journal_txid IS NOT NULL AND journal_txid <> txid_current() THEN
        RAISE EXCEPTION 'ledger journal % is closed', NEW."journal_id"
            USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER "entry_journal_open" BEFORE INSERT ON "ledger"."entry"
    FOR EACH ROW EXECUTE FUNCTION "ledger"."refuse_late_entry"();

-- 3. Balance, checked at commit. Also on the journal itself, so an empty journal fails.
CREATE FUNCTION "ledger"."check_balanced"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    checked_id UUID;
    lines BIGINT;
    debits NUMERIC;
    credits NUMERIC;
BEGIN
    IF TG_TABLE_NAME = 'journal' THEN
        checked_id := NEW."id";
    ELSE
        checked_id := NEW."journal_id";
    END IF;
    SELECT count(*), coalesce(sum("debit_minor"), 0), coalesce(sum("credit_minor"), 0)
        INTO lines, debits, credits
        FROM "ledger"."entry" WHERE "journal_id" = checked_id;
    IF lines < 2 OR debits <> credits THEN
        RAISE EXCEPTION 'ledger journal % is not balanced: % lines, debit %, credit %', checked_id, lines, debits, credits
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "journal_balanced" AFTER INSERT ON "ledger"."journal"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "ledger"."check_balanced"();
CREATE CONSTRAINT TRIGGER "entry_balanced" AFTER INSERT ON "ledger"."entry"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "ledger"."check_balanced"();

-- 4. The platform's own accounts exist from the start: two transactions creating them in a
--    different order would otherwise wait for each other. Seller and staff accounts are
--    created when first used.
INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type") VALUES
    (gen_random_uuid(), 'gateway_clearing', 'asset', 'platform'),
    (gen_random_uuid(), 'cash_office', 'asset', 'platform'),
    (gen_random_uuid(), 'cash_difference', 'difference', 'platform'),
    (gen_random_uuid(), 'commission_revenue', 'revenue', 'platform'),
    (gen_random_uuid(), 'shipping_revenue', 'revenue', 'platform'),
    (gen_random_uuid(), 'tax_payable', 'liability', 'platform')
ON CONFLICT ("code") DO NOTHING;
