-- One-time historical outbox baseline: mark dev/seed-era unpublished outbox rows as already published
UPDATE "catalog"."outbox" SET "published_at" = "created_at" WHERE "published_at" IS NULL;
UPDATE "inventory"."outbox" SET "published_at" = "created_at" WHERE "published_at" IS NULL;
UPDATE "seller"."outbox" SET "published_at" = "created_at" WHERE "published_at" IS NULL;
UPDATE "identity"."outbox" SET "published_at" = "created_at" WHERE "published_at" IS NULL;
