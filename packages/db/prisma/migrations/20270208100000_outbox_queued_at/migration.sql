-- RV-151: a job that waits in Redis is lost when Redis loses its data. An outbox row now keeps the time
-- its job was queued; the job clears it when it is done, and the relay sends old ones again.
-- Expand-only. Rows from before stay NULL, so nothing old is sent again.

ALTER TABLE "catalog"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6),
  ADD COLUMN "search_queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "catalog"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;
CREATE INDEX "outbox_search_queued_at_idx" ON "catalog"."outbox" ("search_queued_at") WHERE "search_queued_at" IS NOT NULL;

ALTER TABLE "inventory"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6),
  ADD COLUMN "search_queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "inventory"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;
CREATE INDEX "outbox_search_queued_at_idx" ON "inventory"."outbox" ("search_queued_at") WHERE "search_queued_at" IS NOT NULL;

ALTER TABLE "seller"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6),
  ADD COLUMN "search_queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "seller"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;
CREATE INDEX "outbox_search_queued_at_idx" ON "seller"."outbox" ("search_queued_at") WHERE "search_queued_at" IS NOT NULL;

ALTER TABLE "identity"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "identity"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;

ALTER TABLE "cart"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "cart"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;

ALTER TABLE "orders"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "orders"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;

ALTER TABLE "review"."outbox"
  ADD COLUMN "queued_at" TIMESTAMPTZ(6);
CREATE INDEX "outbox_queued_at_idx" ON "review"."outbox" ("queued_at") WHERE "queued_at" IS NOT NULL;
