-- Migration: 20261119120000_checkout_constraints
-- Idempotent constraint additions for identity.address and inventory.stock_reservation

DO $$
BEGIN
  -- 1. Add address_phone_check if it doesn't already exist
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'identity.address'::regclass
      AND conname = 'address_phone_check'
  ) THEN
    ALTER TABLE "identity"."address"
      ADD CONSTRAINT "address_phone_check"
      CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9]\d{1,14}$')
      NOT VALID;
    ALTER TABLE "identity"."address"
      VALIDATE CONSTRAINT "address_phone_check";
  END IF;
END $$;

DO $$
BEGIN
  -- 2. Drop and re-add stock_reservation_stock_id_fkey with ON DELETE RESTRICT if not already RESTRICT
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'inventory.stock_reservation'::regclass
      AND conname = 'stock_reservation_stock_id_fkey'
      AND confdeltype != 'r'
  ) THEN
    ALTER TABLE "inventory"."stock_reservation"
      DROP CONSTRAINT "stock_reservation_stock_id_fkey";
    ALTER TABLE "inventory"."stock_reservation"
      ADD CONSTRAINT "stock_reservation_stock_id_fkey"
      FOREIGN KEY ("stock_id") REFERENCES "inventory"."stock"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'inventory.stock_reservation'::regclass
      AND conname = 'stock_reservation_stock_id_fkey'
  ) THEN
    ALTER TABLE "inventory"."stock_reservation"
      ADD CONSTRAINT "stock_reservation_stock_id_fkey"
      FOREIGN KEY ("stock_id") REFERENCES "inventory"."stock"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
