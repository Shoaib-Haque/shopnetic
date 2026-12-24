-- DropForeignKey
ALTER TABLE "promotion"."coupon_claim" DROP CONSTRAINT "coupon_claim_coupon_fkey";

-- DropForeignKey
ALTER TABLE "promotion"."coupon_redemption" DROP CONSTRAINT "coupon_redemption_coupon_fkey";

-- DropIndex
DROP INDEX "catalog"."category_path_gist_idx";

-- DropIndex
DROP INDEX "orders"."sub_order_status_id_idx";

-- DropIndex
DROP INDEX "payment"."payment_auth_expires_sub_order_idx";

-- DropIndex
DROP INDEX "payment"."reconciliation_issue_kind_provider_our_key";

-- AlterTable
ALTER TABLE "digital"."access" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "digital"."access_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "digital"."file" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "digital"."license_key" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "inventory"."offer_price_history" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."attachment" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."block" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."blocked_attempt" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."message" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."reply_stat" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."restriction" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."saved_reply" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "messaging"."thread" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "orders"."parcel_line" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "orders"."return_attempt" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "orders"."return_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "orders"."return_line" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "orders"."return_request" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."chargeback" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."checkout_authorization" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."payout_control" ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "payment"."payout_terms_acceptance" ALTER COLUMN "accepted_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "payment"."provider_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."reconciliation_issue" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."refund_line" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."reserve_hold" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."saved_card" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."seller_payout" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "payment"."seller_payout_setting" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "updated_at" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "payment"."seller_statement" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."stripe_customer_cleanup" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."tax_transaction" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."wallet_cashout_request" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payment"."wallet_entry" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."bogo_deal" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."bogo_deal_product" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."bogo_deal_use" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."campaign_claim" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."campaign_entry" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."campaign_use" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."coupon" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."coupon_claim" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."coupon_redemption" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."platform_campaign" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."points_account" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."points_allocation" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."points_checkin" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."points_entry" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."slot_item" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."spend_tier" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."spend_tier_step" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."spend_tier_use" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."volume_price" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "promotion"."volume_price_step" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "reco"."product_view" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "reco"."rail_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "reco"."search_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "reco"."visitor" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "shipping"."label" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "shipping"."tracking_event" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "shipping"."zone" ALTER COLUMN "id" DROP DEFAULT;

-- CreateIndex
CREATE UNIQUE INDEX "message_source_event_id_uniq" ON "messaging"."message"("source_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "thread_order_sub_order_uniq" ON "messaging"."thread"("sub_order_id");

-- CreateIndex
CREATE INDEX "coupon_redemption_coupon_account_active_idx" ON "promotion"."coupon_redemption"("coupon_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "seller_stripe_account_ref_key" ON "seller"."seller"("stripe_account_ref");

-- RenameForeignKey
ALTER TABLE "payment"."refund" RENAME CONSTRAINT "payment_refund_return_id_fkey" TO "refund_return_id_fkey";

-- RenameForeignKey
ALTER TABLE "promotion"."campaign_claim" RENAME CONSTRAINT "campaign_claim_campaign_fkey" TO "campaign_claim_campaign_id_fkey";

-- RenameForeignKey
ALTER TABLE "promotion"."campaign_claim" RENAME CONSTRAINT "campaign_claim_entry_fkey" TO "campaign_claim_entry_id_fkey";

-- RenameForeignKey
ALTER TABLE "promotion"."campaign_use" RENAME CONSTRAINT "campaign_use_campaign_fkey" TO "campaign_use_campaign_id_fkey";

-- RenameForeignKey
ALTER TABLE "promotion"."campaign_use" RENAME CONSTRAINT "campaign_use_entry_fkey" TO "campaign_use_entry_id_fkey";

-- AddForeignKey
ALTER TABLE "promotion"."coupon_claim" ADD CONSTRAINT "coupon_claim_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "promotion"."coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion"."coupon_redemption" ADD CONSTRAINT "coupon_redemption_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "promotion"."coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "orders"."orders_outbox_published_at_idx" RENAME TO "outbox_published_at_idx";

