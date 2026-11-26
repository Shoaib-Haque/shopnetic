-- CreateIndex
CREATE INDEX IF NOT EXISTS "sub_order_status_delivered_idx" ON "orders"."sub_order"("status", "delivered_at");
