-- CreateEnum
CREATE TYPE "catalog"."MediaImageType" AS ENUM ('main', 'infographic', 'lifestyle', 'size_chart');

-- AlterTable
ALTER TABLE "catalog"."media_asset" ADD COLUMN "poster_variants" jsonb,
ADD COLUMN "image_type" "catalog"."MediaImageType";

-- CreateIndex
CREATE INDEX "media_asset_owner_type_owner_id_image_type_idx" ON "catalog"."media_asset"("owner_type", "owner_id", "image_type");
