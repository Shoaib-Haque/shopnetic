-- CreateIndex
CREATE INDEX IF NOT EXISTS "sub_order_status_ship_by_idx" ON "orders"."sub_order"("status", "ship_by");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "payment_auth_status_expires_idx" ON "payment"."authorization"("status", "auth_expires_at");
