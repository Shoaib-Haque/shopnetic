-- plan/47 RT5 (RT-D8, RT-D9, RT-P9): a replacement parcel is a new sub-order of the same order and
-- seller, priced 0, made when a `replace` return is accepted. Expand-only: two nullable columns.

-- The return this parcel replaces items of. Its units are reserved under the return's id as the
-- reservation session, so a cancel of the replacement puts back only its own units.
ALTER TABLE "orders"."sub_order" ADD COLUMN "replacement_of_return_id" UUID;
ALTER TABLE "orders"."sub_order"
  ADD CONSTRAINT "sub_order_replacement_of_return_id_fkey"
  FOREIGN KEY ("replacement_of_return_id") REFERENCES "orders"."return_request"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "orders"."sub_order" VALIDATE CONSTRAINT "sub_order_replacement_of_return_id_fkey";
-- One replacement parcel per return.
CREATE UNIQUE INDEX "sub_order_replacement_of_return_id_key"
  ON "orders"."sub_order" ("replacement_of_return_id");

-- The paid line a replacement line stands for: a later return of the replacement is refunded from
-- this line's paid amount (RT-D9).
ALTER TABLE "orders"."order_line" ADD COLUMN "replacement_of_line_id" UUID;
ALTER TABLE "orders"."order_line"
  ADD CONSTRAINT "order_line_replacement_of_line_id_fkey"
  FOREIGN KEY ("replacement_of_line_id") REFERENCES "orders"."order_line"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "orders"."order_line" VALIDATE CONSTRAINT "order_line_replacement_of_line_id_fkey";
CREATE INDEX "order_line_replacement_of_line_id_idx"
  ON "orders"."order_line" ("replacement_of_line_id");

-- plan/47 RT5 (RT-D12, RT-P10): rejected items go back to the buyer. The return itself is the
-- send-back task while `sending_back`; this marks the leg where the driver has the item from the
-- seller. Delivered to the buyer with the buyer's code → `closed`.
ALTER TABLE "orders"."return_request" ADD COLUMN "send_back_picked_up_at" TIMESTAMPTZ(6);
CREATE INDEX "return_request_status_assigned_idx"
  ON "orders"."return_request" ("status", "assigned_to");
-- A failed visit on the send-back leg (to the buyer); false = a pickup visit.
ALTER TABLE "orders"."return_attempt" ADD COLUMN "to_buyer" BOOLEAN NOT NULL DEFAULT false;

-- plan/47 RT5 (RT-D11, RT-T17): a `return_rejected` case points at its return.
ALTER TABLE "review"."dispute_case" ADD COLUMN "return_id" UUID;
CREATE UNIQUE INDEX "dispute_case_return_id_key" ON "review"."dispute_case" ("return_id");

-- plan/47 RT5: after an escalation a return can have a second refund (the rejected lines staff
-- refunded). Each line points at the refund that paid it; lines refunded before RT5 belong to the
-- return's only refund.
ALTER TABLE "orders"."return_line" ADD COLUMN "refund_id" UUID;
UPDATE "orders"."return_line" rl
SET "refund_id" = rr."refund_id"
FROM "orders"."return_request" rr
WHERE rl."return_id" = rr."id"
  AND rl."refund_items_minor" IS NOT NULL
  AND rr."refund_id" IS NOT NULL;
CREATE INDEX "return_line_refund_id_idx" ON "orders"."return_line" ("refund_id");
