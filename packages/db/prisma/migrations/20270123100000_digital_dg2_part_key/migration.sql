-- plan/51 DG2 (DG-T1, DG-T5): a seller can have a physical and a digital part in one checkout.

-- The (session, seller, kind) key from DG0 already holds for every row; the old (session, seller)
-- key would refuse the second hold of the same seller. Loosening only: no row changes.
DROP INDEX IF EXISTS "payment"."checkout_auth_session_seller_key";

-- Which part a checkout line goes to. Taken from the product kind when the session starts;
-- a product's kind cannot change once it has an offer (DG-T4). Every line so far is physical.
ALTER TABLE "orders"."checkout_line"
  ADD COLUMN "kind" "orders"."PartKind" NOT NULL DEFAULT 'physical';
