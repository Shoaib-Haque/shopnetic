-- CreateEnum
CREATE TYPE "catalog"."shadow_draft_status" AS ENUM ('pending_review', 'approved', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "catalog"."shadow_draft_owner_type" AS ENUM ('product', 'offer', 'stock');

-- CreateTable
CREATE TABLE "catalog"."product_shadow_draft" (
    "id" UUID NOT NULL,
    "owner_type" "catalog"."shadow_draft_owner_type" NOT NULL,
    "owner_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "status" "catalog"."shadow_draft_status" NOT NULL DEFAULT 'pending_review',
    "snapshot" JSONB NOT NULL,
    "changed_fields" TEXT[] NOT NULL,
    "proposed_by" UUID NOT NULL,
    "proposed_by_type" VARCHAR(20) NOT NULL,
    "rejection_reason" VARCHAR(100),
    "last_review_note" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "applied_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_shadow_draft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_shadow_draft_owner_type_owner_id_status_idx" ON "catalog"."product_shadow_draft"("owner_type", "owner_id", "status");

-- CreateIndex
CREATE INDEX "product_shadow_draft_product_id_status_idx" ON "catalog"."product_shadow_draft"("product_id", "status");

-- CreateIndex
CREATE INDEX "product_shadow_draft_status_created_at_idx" ON "catalog"."product_shadow_draft"("status", "created_at");

-- CreateIndex: Partial unique index guaranteeing at most 1 pending_review draft per owner entity at any time
CREATE UNIQUE INDEX "idx_product_shadow_draft_active_owner" ON "catalog"."product_shadow_draft"("owner_type", "owner_id") WHERE "status" = 'pending_review';

-- AddForeignKey
ALTER TABLE "catalog"."product_shadow_draft" ADD CONSTRAINT "product_shadow_draft_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog"."product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
