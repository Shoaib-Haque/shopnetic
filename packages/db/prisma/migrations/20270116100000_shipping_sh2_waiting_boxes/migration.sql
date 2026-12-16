-- SH2 (plan/50 SH-T3, SH-T13): the status is now followed per box. Orders kept moving since SH0, so
-- the single boxes are filled again, and seller parts that are not packed yet get their waiting box.
-- An order placed before this release keeps ONE box, also when its units are in two warehouses.
-- Own migration: the next one alters the same tables and must not run in the same transaction.
INSERT INTO "orders"."parcel" ("id", "sub_order_id", "box_no", "way", "status", "pack_by", "updated_at")
SELECT gen_random_uuid(), s."id", 1, COALESCE(s."way", 'own_staff'), 'waiting', s."ship_by", now()
FROM "orders"."sub_order" s
WHERE s."status" IN ('pending', 'confirmed')
  AND NOT EXISTS (SELECT 1 FROM "orders"."parcel" p WHERE p."sub_order_id" = s."id");

SELECT "orders"."fill_boxes_from_sub_orders"();
