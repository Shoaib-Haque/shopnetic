-- AlterForeignKey
ALTER TABLE "catalog"."product_shadow_draft" DROP CONSTRAINT "product_shadow_draft_product_id_fkey";

-- AddForeignKey
ALTER TABLE "catalog"."product_shadow_draft" ADD CONSTRAINT "product_shadow_draft_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "catalog"."product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
