-- plan/52 RC1 (RC-T30): "Buy again" leaves out products of categories bought once (for example
-- furniture). Every category so far is a repeat purchase. Expand-only.
ALTER TABLE "catalog"."category" ADD COLUMN "repeat_purchase" BOOLEAN NOT NULL DEFAULT true;
