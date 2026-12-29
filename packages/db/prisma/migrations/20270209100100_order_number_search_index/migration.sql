-- Order search by any part of the order number (RV-140). CONCURRENTLY, so orders can be placed
-- meanwhile: it must stay the only statement of this file. If it fails halfway, drop the invalid
-- index, run `prisma migrate resolve --rolled-back 20270209100100_order_number_search_index`, deploy again.
CREATE INDEX CONCURRENTLY "order_order_number_trgm_idx" ON "orders"."order" USING GIN ("order_number" gin_trgm_ops);
