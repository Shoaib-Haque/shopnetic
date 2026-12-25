-- plan/54 REPORT N4: ensure wishlist rows cascade-delete with identity.account
DELETE FROM "identity"."wishlist_item" wi
WHERE NOT EXISTS (
  SELECT 1 FROM "identity"."account" a WHERE a."id" = wi."account_id"
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'wishlist_item_account_id_fkey'
  ) THEN
    ALTER TABLE "identity"."wishlist_item"
      ADD CONSTRAINT "wishlist_item_account_id_fkey"
      FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
