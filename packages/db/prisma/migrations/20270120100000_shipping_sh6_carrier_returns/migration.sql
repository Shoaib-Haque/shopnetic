-- SH6 (plan/50 section 4.5c): carrier returns, send-backs and their labels. Expand-only.

-- SH-T71: how a return travels, set when it is made. Old returns all went with own staff.
ALTER TABLE "orders"."return_request"
  ADD COLUMN "way" "shipping"."DeliveryWay" NOT NULL DEFAULT 'own_staff',
  -- SH-T80: the day-10 reminder of an unused return label, sent once.
  ADD COLUMN "label_reminded_at" TIMESTAMPTZ(6);

-- SH-T74: a return or send-back label belongs to a return, not to a box.
ALTER TABLE "shipping"."label"
  ADD COLUMN "return_id" UUID;

ALTER TABLE "shipping"."label"
  ADD CONSTRAINT "label_return_check" CHECK ("kind" = 'outbound' OR "return_id" IS NOT NULL);

-- At most one open label of each kind per return (same rule as SH-T35 for boxes).
CREATE UNIQUE INDEX "label_one_open_per_return_key"
  ON "shipping"."label" ("return_id", "kind")
  WHERE "return_id" IS NOT NULL AND "status" IN ('pending', 'buying', 'bought');
CREATE INDEX "label_return_id_idx" ON "shipping"."label" ("return_id");

-- SH-T80: carrier returns waiting for the buyer's drop-off.
CREATE INDEX "return_request_way_status_idx"
  ON "orders"."return_request" ("way", "status");
