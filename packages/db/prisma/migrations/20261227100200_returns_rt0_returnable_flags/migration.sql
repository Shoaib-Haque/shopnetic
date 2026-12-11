-- RT0 Migration C (RT-T4): Changed-mind returnable flags on category, offer, and order_line snapshot.
-- Expand-only; existing rows keep default behaviour (returnable).

ALTER TABLE "catalog"."category"
  ADD COLUMN IF NOT EXISTS "changed_mind_returnable" BOOLEAN;

ALTER TABLE "inventory"."offer"
  ADD COLUMN IF NOT EXISTS "changed_mind_returnable" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "orders"."order_line"
  ADD COLUMN IF NOT EXISTS "changed_mind_returnable" BOOLEAN NOT NULL DEFAULT true;
