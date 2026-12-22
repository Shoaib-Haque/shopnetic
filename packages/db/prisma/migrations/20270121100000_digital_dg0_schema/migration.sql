-- DG0 (plan/51 section 4.2): digital goods tables and kinds. Expand-only; nothing reads them yet.

-- DG-T4: what a product is. Every product so far is physical.
CREATE TYPE "catalog"."ProductKind" AS ENUM ('physical', 'digital_file', 'digital_key');
ALTER TABLE "catalog"."product"
  ADD COLUMN "kind" "catalog"."ProductKind" NOT NULL DEFAULT 'physical';

-- DG-T5: a seller part is physical or digital. Every part so far is physical.
CREATE TYPE "orders"."PartKind" AS ENUM ('physical', 'digital');
ALTER TABLE "orders"."sub_order"
  ADD COLUMN "kind" "orders"."PartKind" NOT NULL DEFAULT 'physical';
CREATE INDEX "sub_order_kind_status_idx" ON "orders"."sub_order" ("kind", "status");

-- DG-T5: one hold per seller part. The old (session, seller) key stays until DG2 places two
-- parts per seller; the new key already holds for every row.
ALTER TABLE "payment"."checkout_authorization"
  ADD COLUMN "kind" "orders"."PartKind" NOT NULL DEFAULT 'physical';
CREATE UNIQUE INDEX "checkout_auth_session_seller_kind_key"
  ON "payment"."checkout_authorization" ("session_id", "seller_id", "kind");

-- DG-T7 (DG-D4): staff allow a seller to sell digital goods.
ALTER TABLE "seller"."seller"
  ADD COLUMN "digital_allowed_at" TIMESTAMPTZ(6),
  ADD COLUMN "digital_allowed_by" UUID;
ALTER TABLE "seller"."seller"
  ADD CONSTRAINT "seller_digital_allowed_check"
  CHECK (("digital_allowed_at" IS NULL) = ("digital_allowed_by" IS NULL));

-- DG-T6
CREATE SCHEMA IF NOT EXISTS "digital";

CREATE TYPE "digital"."FileScanStatus" AS ENUM ('waiting', 'clean', 'refused');
CREATE TYPE "digital"."LicenseKeyStatus" AS ENUM ('free', 'held', 'sold', 'withdrawn');
CREATE TYPE "digital"."AccessKind" AS ENUM ('file', 'key');
CREATE TYPE "digital"."AccessStatus" AS ENUM ('active', 'ended', 'refunded', 'blocked');
CREATE TYPE "digital"."AccessEventKind" AS ENUM (
  'released', 'download', 'key_view', 'downloads_added', 'blocked', 'unblocked', 'ended', 'refunded'
);

-- A file a seller sells with an offer. A replaced file keeps its row (buyers' downloads point
-- at the newest version of the same root, DG-P7).
CREATE TABLE "digital"."file" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "offer_id" UUID NOT NULL,
  "root_id" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "name" VARCHAR(200) NOT NULL,
  "storage_key" VARCHAR(300) NOT NULL,
  "mime" VARCHAR(100) NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "scan_status" "digital"."FileScanStatus" NOT NULL DEFAULT 'waiting',
  "scanned_at" TIMESTAMPTZ(6),
  "replaced_at" TIMESTAMPTZ(6),
  "delete_after" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "file_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "file_storage_key_key" UNIQUE ("storage_key"),
  -- DG-P5: 500 MB at most.
  CONSTRAINT "file_size_check" CHECK ("size_bytes" > 0 AND "size_bytes" <= 524288000),
  CONSTRAINT "file_version_check" CHECK ("version" >= 1),
  CONSTRAINT "file_offer_id_fkey"
    FOREIGN KEY ("offer_id") REFERENCES "inventory"."offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- One live version of each file.
CREATE UNIQUE INDEX "file_one_live_version_key"
  ON "digital"."file" ("root_id") WHERE "replaced_at" IS NULL;
CREATE UNIQUE INDEX "file_root_version_key" ON "digital"."file" ("root_id", "version");
CREATE INDEX "file_offer_id_idx" ON "digital"."file" ("offer_id");
CREATE INDEX "file_scan_status_idx" ON "digital"."file" ("scan_status");

-- One licence key. The value is encrypted; `value_hash` is a keyed hash that finds duplicates.
CREATE TABLE "digital"."license_key" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "offer_id" UUID NOT NULL,
  "value_encrypted" TEXT NOT NULL,
  "value_hash" VARCHAR(128) NOT NULL,
  "last4" VARCHAR(4) NOT NULL,
  "status" "digital"."LicenseKeyStatus" NOT NULL DEFAULT 'free',
  "held_session_id" UUID,
  "held_until" TIMESTAMPTZ(6),
  "order_line_id" UUID,
  "sold_at" TIMESTAMPTZ(6),
  "withdrawn_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "license_key_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "license_key_offer_hash_key" UNIQUE ("offer_id", "value_hash"),
  CONSTRAINT "license_key_held_check" CHECK (
    ("status" = 'held') = ("held_session_id" IS NOT NULL AND "held_until" IS NOT NULL)
  ),
  CONSTRAINT "license_key_sold_check" CHECK (
    ("status" = 'sold') = ("order_line_id" IS NOT NULL AND "sold_at" IS NOT NULL)
  ),
  CONSTRAINT "license_key_offer_id_fkey"
    FOREIGN KEY ("offer_id") REFERENCES "inventory"."offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "license_key_order_line_id_fkey"
    FOREIGN KEY ("order_line_id") REFERENCES "orders"."order_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "license_key_offer_status_idx" ON "digital"."license_key" ("offer_id", "status");
CREATE INDEX "license_key_held_idx" ON "digital"."license_key" ("held_session_id") WHERE "status" = 'held';
CREATE INDEX "license_key_order_line_idx" ON "digital"."license_key" ("order_line_id");

-- What one bought unit gives the buyer (DG-T11). Files end after a year (DG-D6); keys never
-- (DG-P1).
CREATE TABLE "digital"."access" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "order_line_id" UUID NOT NULL,
  "unit_no" INTEGER NOT NULL,
  "kind" "digital"."AccessKind" NOT NULL,
  "buyer_account_id" UUID NOT NULL,
  "license_key_id" UUID,
  "status" "digital"."AccessStatus" NOT NULL DEFAULT 'active',
  "released_at" TIMESTAMPTZ(6) NOT NULL,
  "first_used_at" TIMESTAMPTZ(6),
  "ends_at" TIMESTAMPTZ(6),
  "ended_at" TIMESTAMPTZ(6),
  "status_note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "access_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "access_line_unit_key" UNIQUE ("order_line_id", "unit_no"),
  CONSTRAINT "access_license_key_id_key" UNIQUE ("license_key_id"),
  CONSTRAINT "access_unit_check" CHECK ("unit_no" >= 1),
  CONSTRAINT "access_kind_check" CHECK (
    ("kind" = 'key' AND "license_key_id" IS NOT NULL AND "ends_at" IS NULL) OR
    ("kind" = 'file' AND "license_key_id" IS NULL AND "ends_at" IS NOT NULL)
  ),
  CONSTRAINT "access_order_line_id_fkey"
    FOREIGN KEY ("order_line_id") REFERENCES "orders"."order_line"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "access_buyer_account_id_fkey"
    FOREIGN KEY ("buyer_account_id") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "access_license_key_id_fkey"
    FOREIGN KEY ("license_key_id") REFERENCES "digital"."license_key"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "access_buyer_idx" ON "digital"."access" ("buyer_account_id", "released_at" DESC);
CREATE INDEX "access_status_ends_idx" ON "digital"."access" ("status", "ends_at");

-- Downloads left per file of one access (DG-D6, DG-P2), counted on the file's root.
CREATE TABLE "digital"."download_allowance" (
  "access_id" UUID NOT NULL,
  "file_root_id" UUID NOT NULL,
  "downloads_left" INTEGER NOT NULL,
  "last_link_at" TIMESTAMPTZ(6),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "download_allowance_pkey" PRIMARY KEY ("access_id", "file_root_id"),
  CONSTRAINT "download_allowance_left_check" CHECK ("downloads_left" >= 0),
  CONSTRAINT "download_allowance_access_id_fkey"
    FOREIGN KEY ("access_id") REFERENCES "digital"."access"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Append-only log of what happened to an access (DG-T6). No IP address, no key value.
CREATE TABLE "digital"."access_event" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "access_id" UUID NOT NULL,
  "kind" "digital"."AccessEventKind" NOT NULL,
  "file_id" UUID,
  "actor_type" "orders"."ActorType" NOT NULL,
  "actor_account_id" UUID,
  "note" VARCHAR(500),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "access_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "access_event_access_id_fkey"
    FOREIGN KEY ("access_id") REFERENCES "digital"."access"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "access_event_file_id_fkey"
    FOREIGN KEY ("file_id") REFERENCES "digital"."file"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "access_event_access_idx" ON "digital"."access_event" ("access_id", "created_at");

CREATE OR REPLACE FUNCTION "digital"."access_event_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'digital.access_event is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "access_event_no_change"
  BEFORE UPDATE OR DELETE ON "digital"."access_event"
  FOR EACH ROW EXECUTE FUNCTION "digital"."access_event_append_only"();
