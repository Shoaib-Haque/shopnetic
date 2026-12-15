-- MS0 Migration A: messaging schema, tables, constraints, and indexes (plan/48 section 4.1, MS-T1–MS-T5)

CREATE SCHEMA IF NOT EXISTS "messaging";

CREATE TYPE "messaging"."ThreadKind" AS ENUM ('pre_sale', 'order');
CREATE TYPE "messaging"."MessageSenderKind" AS ENUM ('buyer', 'seller', 'system');

CREATE TABLE "messaging"."thread" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" "messaging"."ThreadKind" NOT NULL,
  "buyer_account_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "sub_order_id" UUID,
  "last_message_at" TIMESTAMPTZ(6),
  "buyer_last_read_message_id" UUID,
  "seller_last_read_message_id" UUID,
  "buyer_muted" BOOLEAN NOT NULL DEFAULT false,
  "locked_at" TIMESTAMPTZ(6),
  "locked_reason" VARCHAR(500),
  "keep_until" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "thread_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "thread_kind_sub_order_chk" CHECK (
    ("kind" = 'order' AND "sub_order_id" IS NOT NULL) OR
    ("kind" = 'pre_sale' AND "sub_order_id" IS NULL)
  ),
  CONSTRAINT "thread_buyer_account_id_fkey"
    FOREIGN KEY ("buyer_account_id") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "thread_seller_id_fkey"
    FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "thread_sub_order_id_fkey"
    FOREIGN KEY ("sub_order_id") REFERENCES "orders"."sub_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "thread_pre_sale_buyer_seller_uniq"
  ON "messaging"."thread" ("buyer_account_id", "seller_id")
  WHERE "kind" = 'pre_sale';

CREATE UNIQUE INDEX "thread_order_sub_order_uniq"
  ON "messaging"."thread" ("sub_order_id")
  WHERE "kind" = 'order';

CREATE INDEX "thread_seller_last_message_idx"
  ON "messaging"."thread" ("seller_id", "last_message_at" DESC);

CREATE INDEX "thread_buyer_last_message_idx"
  ON "messaging"."thread" ("buyer_account_id", "last_message_at" DESC);

CREATE TABLE "messaging"."message" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "thread_id" UUID NOT NULL,
  "sender_kind" "messaging"."MessageSenderKind" NOT NULL,
  "sender_account_id" UUID,
  "body" TEXT,
  "product_id" UUID,
  "return_id" UUID,
  "system_kind" VARCHAR(64),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "message_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_body_len_chk" CHECK ("body" IS NULL OR char_length("body") <= 2000),
  CONSTRAINT "message_sender_kind_account_chk" CHECK (
    ("sender_kind" = 'system' AND "sender_account_id" IS NULL) OR
    ("sender_kind" <> 'system' AND "sender_account_id" IS NOT NULL)
  ),
  CONSTRAINT "message_thread_id_fkey"
    FOREIGN KEY ("thread_id") REFERENCES "messaging"."thread"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "message_sender_account_id_fkey"
    FOREIGN KEY ("sender_account_id") REFERENCES "identity"."account"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "message_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "catalog"."product"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "message_return_id_fkey"
    FOREIGN KEY ("return_id") REFERENCES "orders"."return_request"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "message_thread_id_id_idx"
  ON "messaging"."message" ("thread_id", "id");

CREATE TABLE "messaging"."attachment" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "message_id" UUID NOT NULL,
  "storage_key" VARCHAR(512) NOT NULL,
  "mime" VARCHAR(100) NOT NULL,
  "bytes" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "original_name" VARCHAR(200) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "attachment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attachment_message_id_fkey"
    FOREIGN KEY ("message_id") REFERENCES "messaging"."message"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "attachment_message_id_idx"
  ON "messaging"."attachment" ("message_id");

CREATE TABLE "messaging"."block" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "seller_id" UUID NOT NULL,
  "buyer_account_id" UUID NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "block_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "block_seller_id_fkey"
    FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "block_buyer_account_id_fkey"
    FOREIGN KEY ("buyer_account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "block_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "block_seller_buyer_uniq"
  ON "messaging"."block" ("seller_id", "buyer_account_id");

CREATE TABLE "messaging"."restriction" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "until" TIMESTAMPTZ(6),
  "reason" VARCHAR(500) NOT NULL,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lifted_at" TIMESTAMPTZ(6),
  "lifted_by" UUID,
  CONSTRAINT "restriction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "restriction_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "restriction_created_by_fkey"
    FOREIGN KEY ("created_by") REFERENCES "identity"."account"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "restriction_lifted_by_fkey"
    FOREIGN KEY ("lifted_by") REFERENCES "identity"."account"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "restriction_account_active_idx"
  ON "messaging"."restriction" ("account_id", "lifted_at", "until");

CREATE TABLE "messaging"."saved_reply" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "seller_id" UUID NOT NULL,
  "text" VARCHAR(500) NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "saved_reply_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "saved_reply_text_len_chk" CHECK (char_length("text") <= 500),
  CONSTRAINT "saved_reply_seller_id_fkey"
    FOREIGN KEY ("seller_id") REFERENCES "seller"."seller"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "saved_reply_seller_position_idx"
  ON "messaging"."saved_reply" ("seller_id", "position");

CREATE TABLE "messaging"."blocked_attempt" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "thread_id" UUID NOT NULL,
  "reason" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "blocked_attempt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "blocked_attempt_account_id_fkey"
    FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "blocked_attempt_thread_id_fkey"
    FOREIGN KEY ("thread_id") REFERENCES "messaging"."thread"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "blocked_attempt_account_created_idx"
  ON "messaging"."blocked_attempt" ("account_id", "created_at");

CREATE TABLE "messaging"."reply_stat" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "thread_id" UUID NOT NULL,
  "buyer_message_at" TIMESTAMPTZ(6) NOT NULL,
  "seller_reply_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reply_stat_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reply_stat_thread_id_fkey"
    FOREIGN KEY ("thread_id") REFERENCES "messaging"."thread"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "reply_stat_thread_buyer_msg_idx"
  ON "messaging"."reply_stat" ("thread_id", "buyer_message_at");
