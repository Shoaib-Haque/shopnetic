-- Expand-only SH0 migration (plan/50 SH-T3 to SH-T5): boxes, what is in them, and the zone snapshot.
-- No code reads or writes these columns before SH2. The old unique key on sub_order_id stays until
-- SH2, so a seller part still has one box and running code is not affected.
CREATE TYPE "orders"."ParcelStatus" AS ENUM (
  'waiting', 'packed', 'picked_up', 'delivered', 'returning', 'returned', 'cancelled'
);

ALTER TABLE "orders"."parcel"
  ADD COLUMN "box_no" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "warehouse_id" UUID,
  ADD COLUMN "way" "shipping"."DeliveryWay" NOT NULL DEFAULT 'own_staff',
  -- NULL = not followed yet: the status of the seller part counts.
  ADD COLUMN "status" "orders"."ParcelStatus",
  ADD COLUMN "pack_by" TIMESTAMPTZ(6),
  ADD COLUMN "packed_at" TIMESTAMPTZ(6),
  ADD COLUMN "picked_up_at" TIMESTAMPTZ(6),
  ADD COLUMN "delivered_at" TIMESTAMPTZ(6),
  ADD COLUMN "returned_at" TIMESTAMPTZ(6),
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "parcel_box_no_check" CHECK ("box_no" >= 1);

CREATE UNIQUE INDEX "parcel_sub_order_box_no_key" ON "orders"."parcel" ("sub_order_id", "box_no");

ALTER TABLE "orders"."sub_order"
  ADD COLUMN "zone_id" UUID,
  ADD COLUMN "zone_name" VARCHAR(80),
  ADD COLUMN "way" "shipping"."DeliveryWay",
  ADD COLUMN "weight_g" INTEGER,
  ADD COLUMN "days_min" INTEGER,
  ADD COLUMN "days_max" INTEGER,
  ADD CONSTRAINT "sub_order_weight_check" CHECK ("weight_g" IS NULL OR "weight_g" >= 0),
  ADD CONSTRAINT "sub_order_days_check" CHECK (
    ("days_min" IS NULL) = ("days_max" IS NULL) AND
    ("days_min" IS NULL OR ("days_min" >= 0 AND "days_max" >= "days_min"))
  );

CREATE TABLE "orders"."parcel_line" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "parcel_id" UUID NOT NULL,
  "order_line_id" UUID NOT NULL,
  "qty" INTEGER NOT NULL,
  -- NULL only for old orders whose reservations no longer add up.
  "stock_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "parcel_line_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "parcel_line_qty_check" CHECK ("qty" > 0),
  CONSTRAINT "parcel_line_parcel_id_fkey"
    FOREIGN KEY ("parcel_id") REFERENCES "orders"."parcel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "parcel_line_order_line_id_fkey"
    FOREIGN KEY ("order_line_id") REFERENCES "orders"."order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "parcel_line_parcel_line_stock_key"
  ON "orders"."parcel_line" ("parcel_id", "order_line_id", "stock_id") NULLS NOT DISTINCT;
CREATE INDEX "parcel_line_order_line_id_idx" ON "orders"."parcel_line" ("order_line_id");

-- At commit: a seller part has nothing in boxes yet, or every unit of every line is in exactly one.
CREATE FUNCTION "orders"."check_parcel_lines"() RETURNS trigger AS $$
DECLARE
  line_id UUID;
  part_id UUID;
BEGIN
  FOREACH line_id IN ARRAY ARRAY[
    CASE WHEN TG_OP <> 'INSERT' THEN OLD.order_line_id END,
    CASE WHEN TG_OP <> 'DELETE' THEN NEW.order_line_id END
  ] LOOP
    SELECT l.sub_order_id INTO part_id FROM "orders"."order_line" l WHERE l.id = line_id;
    CONTINUE WHEN part_id IS NULL; -- no line here, or the order itself was deleted

    IF EXISTS (
      SELECT 1 FROM "orders"."parcel_line" pl
      JOIN "orders"."order_line" l ON l.id = pl.order_line_id
      JOIN "orders"."parcel" p ON p.id = pl.parcel_id
      WHERE l.sub_order_id = part_id AND p.sub_order_id <> part_id
    ) THEN
      RAISE EXCEPTION 'a box of another seller part holds items of %', part_id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'parcel_line_same_part';
    END IF;

    IF EXISTS (
      SELECT 1 FROM "orders"."parcel_line" pl
      JOIN "orders"."order_line" l ON l.id = pl.order_line_id
      WHERE l.sub_order_id = part_id
    ) AND EXISTS (
      SELECT 1 FROM "orders"."order_line" l
      LEFT JOIN "orders"."parcel_line" pl ON pl.order_line_id = l.id
      WHERE l.sub_order_id = part_id
      GROUP BY l.id, l.qty
      HAVING COALESCE(sum(pl.qty), 0) <> l.qty
    ) THEN
      RAISE EXCEPTION 'the boxes of % do not add up to its items', part_id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'parcel_line_adds_up';
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "parcel_line_check"
  AFTER INSERT OR UPDATE OR DELETE ON "orders"."parcel_line"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "orders"."check_parcel_lines"();

-- Copies the seller part into its single box. SH2 calls it again when it starts to write the new
-- columns, because orders keep moving until then. Only for seller parts that have one box.
CREATE FUNCTION "orders"."fill_boxes_from_sub_orders"() RETURNS void AS $$
BEGIN
  UPDATE "orders"."parcel" p SET
    "status" = (CASE WHEN s."status" IN ('pending', 'confirmed')
                  THEN 'waiting' ELSE s."status"::text END)::"orders"."ParcelStatus",
    "pack_by" = s."ship_by",
    "packed_at" = s."packed_at",
    "picked_up_at" = s."picked_up_at",
    "delivered_at" = s."delivered_at",
    "returned_at" = s."returned_at",
    "cancelled_at" = s."cancelled_at"
  FROM "orders"."sub_order" s
  WHERE s."id" = p."sub_order_id"
    AND NOT EXISTS (
      SELECT 1 FROM "orders"."parcel" o WHERE o."sub_order_id" = p."sub_order_id" AND o."id" <> p."id"
    );

  -- Units per stock row come from the reservations of the order (a replacement parcel reserves under
  -- its return): the committed ones, or with the released ones for a cancelled order. An expired
  -- hold of the same checkout is also "released", so committed rows win. When neither adds up, the
  -- line goes in whole without a stock row.
  WITH line AS (
    SELECT p."id" AS parcel_id, l."id" AS line_id, l."qty", l."offer_id",
           COALESCE(s."replacement_of_return_id", o."checkout_session_id") AS session_id
    FROM "orders"."parcel" p
    JOIN "orders"."sub_order" s ON s."id" = p."sub_order_id"
    JOIN "orders"."order" o ON o."id" = s."order_id"
    JOIN "orders"."order_line" l ON l."sub_order_id" = s."id"
    WHERE NOT EXISTS (
      SELECT 1 FROM "orders"."parcel_line" pl
      JOIN "orders"."order_line" x ON x."id" = pl."order_line_id"
      WHERE x."sub_order_id" = s."id"
    )
  ), reserved AS (
    SELECT line.parcel_id, line.line_id, line."qty" AS line_qty, r."stock_id",
           sum(r."qty") FILTER (WHERE r."status" = 'committed') AS committed,
           sum(r."qty") AS taken
    FROM line
    JOIN "inventory"."stock_reservation" r
      ON r."session_id" = line.session_id AND r."offer_id" = line."offer_id"
     AND r."status" <> 'held' AND r."qty" > 0
    GROUP BY line.parcel_id, line.line_id, line."qty", r."stock_id"
  ), totals AS (
    SELECT line_id,
           COALESCE(sum(committed), 0) = max(line_qty) AS by_committed,
           sum(taken) = max(line_qty) AS by_taken
    FROM reserved GROUP BY line_id
  ), known AS (
    SELECT r.parcel_id, r.line_id, r."stock_id",
           CASE WHEN t.by_committed THEN r.committed ELSE r.taken END AS qty
    FROM reserved r JOIN totals t ON t.line_id = r.line_id
    WHERE t.by_committed OR t.by_taken
  )
  INSERT INTO "orders"."parcel_line" ("parcel_id", "order_line_id", "qty", "stock_id")
  SELECT parcel_id, line_id, qty, "stock_id" FROM known WHERE qty IS NOT NULL
  UNION ALL
  SELECT parcel_id, line_id, "qty", NULL FROM line
  WHERE NOT EXISTS (SELECT 1 FROM known k WHERE k.line_id = line.line_id);

  -- A box from several warehouses, or with an unknown stock row, has no single warehouse.
  UPDATE "orders"."parcel" p SET "warehouse_id" = w.warehouse_id
  FROM (
    SELECT pl."parcel_id", (array_agg(st."warehouse_id"))[1] AS warehouse_id
    FROM "orders"."parcel_line" pl
    LEFT JOIN "inventory"."stock" st ON st."id" = pl."stock_id"
    GROUP BY pl."parcel_id"
    HAVING count(DISTINCT st."warehouse_id") = 1 AND count(*) = count(st."warehouse_id")
  ) w
  WHERE w."parcel_id" = p."id" AND p."warehouse_id" IS NULL;
END;
$$ LANGUAGE plpgsql;

SELECT "orders"."fill_boxes_from_sub_orders"();
