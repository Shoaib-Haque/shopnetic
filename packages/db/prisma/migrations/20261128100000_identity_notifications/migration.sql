-- CreateTable
CREATE TABLE IF NOT EXISTS "identity"."notification" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "event_id" TEXT,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "notification_account_event_key" ON "identity"."notification"("account_id", "event_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "notification_account_read_created_idx" ON "identity"."notification"("account_id", "read_at", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "identity"."notification" ADD CONSTRAINT "notification_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
