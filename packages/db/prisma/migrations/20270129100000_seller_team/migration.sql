-- plan/53 SD5 (SD-D3, SD-P5, SD-P6, SD-T37..SD-T43): shop team members and invites. Expand only.
CREATE TYPE "seller"."SellerMemberRole" AS ENUM ('manager', 'orders', 'catalog', 'finance', 'support');

-- A member's access is read from this row on every request; a removed row stays for the activity list.
CREATE TABLE "seller"."member" (
  "id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "role" "seller"."SellerMemberRole" NOT NULL,
  "permissions" TEXT[] NOT NULL,
  "invited_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "removed_at" TIMESTAMPTZ(6),
  "removed_by" UUID,
  CONSTRAINT "member_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "member_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- SD-P6: one shop per member account.
CREATE UNIQUE INDEX "member_active_account_key" ON "seller"."member" ("account_id") WHERE "removed_at" IS NULL;
CREATE INDEX "member_seller_id_idx" ON "seller"."member" ("seller_id");
CREATE INDEX "member_account_id_idx" ON "seller"."member" ("account_id");

CREATE TABLE "seller"."member_invite" (
  "id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "email" CITEXT NOT NULL,
  "role" "seller"."SellerMemberRole" NOT NULL,
  "permissions" TEXT[] NOT NULL,
  "token_hash" TEXT NOT NULL,
  "invited_by" UUID NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "accepted_at" TIMESTAMPTZ(6),
  "cancelled_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "member_invite_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "member_invite_seller_id_fkey" FOREIGN KEY ("seller_id")
    REFERENCES "seller"."seller" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "member_invite_token_hash_key" ON "seller"."member_invite" ("token_hash");
CREATE UNIQUE INDEX "member_invite_open_key" ON "seller"."member_invite" ("seller_id", "email")
  WHERE "accepted_at" IS NULL AND "cancelled_at" IS NULL;
CREATE INDEX "member_invite_email_idx" ON "seller"."member_invite" ("email");

-- New seller permissions for the owner's role.
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at") VALUES
  (gen_random_uuid(), 'seller:catalog:manage', 'Offers, stock, proposals, CSV, warehouses and volume prices of the shop', now()),
  (gen_random_uuid(), 'seller:finance:read', 'Read the balance, payouts and statements of the shop', now()),
  (gen_random_uuid(), 'seller:policies:manage', 'Edit the policies of the shop', now()),
  (gen_random_uuid(), 'seller:team:manage', 'Invite, change and remove members of the shop', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" = 'SELLER'
  AND p."key" IN ('seller:catalog:manage', 'seller:finance:read', 'seller:policies:manage', 'seller:team:manage')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
