-- plan/47 RT4: buyer wallet (RT-D4, RT-P4, RT-P5, RT-T6). Expand-only.

-- 1. Platform accounts: wallet money reserved by placed orders until their paid moment, and
--    cash-outs paid by hand outside Shopnetic.
INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES (gen_random_uuid(), 'wallet_reserved', 'liability', 'platform', 'USD', now()),
       (gen_random_uuid(), 'wallet_cashout_clearing', 'asset', 'platform', 'USD', now())
ON CONFLICT ("code") DO NOTHING;

-- 2. One wallet entry per kind and source (a refund, a parcel, a cash-out): repeats write nothing.
CREATE UNIQUE INDEX "wallet_entry_kind_ref_key"
  ON "payment"."wallet_entry" ("kind", "ref_type", "ref_id");

-- 3. Cash-outs: one open request per buyer; cancel fields.
CREATE UNIQUE INDEX "wallet_cashout_one_open_per_buyer_idx"
  ON "payment"."wallet_cashout_request" ("buyer_account_id")
  WHERE "status" = 'requested';
ALTER TABLE "payment"."wallet_cashout_request"
  ADD COLUMN "cancel_reason" VARCHAR(500),
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6);

-- 4. Checkout: the buyer chose "Use wallet balance"; the amount now applied to the order.
ALTER TABLE "orders"."checkout_session"
  ADD COLUMN "wallet_use" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "wallet_applied_minor" BIGINT NOT NULL DEFAULT 0;
