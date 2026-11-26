-- CreateEnum
CREATE TYPE "identity"."NotificationChannel" AS ENUM ('in_app', 'email', 'push', 'sms');

-- CreateEnum
CREATE TYPE "identity"."NotificationDeliveryStatus" AS ENUM ('pending', 'deferred', 'sent', 'failed', 'dead_letter');

-- CreateTable
CREATE TABLE "identity"."notification_pref" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "channel" "identity"."NotificationChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "quiet_hours_start" TEXT,
    "quiet_hours_end" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_pref_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."notification_template" (
    "id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "channel" "identity"."NotificationChannel" NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "version" INTEGER NOT NULL DEFAULT 1,
    "subject" TEXT,
    "body_template" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_account_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."notification_delivery" (
    "id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "channel" "identity"."NotificationChannel" NOT NULL,
    "status" "identity"."NotificationDeliveryStatus" NOT NULL DEFAULT 'pending',
    "provider_message_id" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "scheduled_for" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "identity"."push_subscription" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "user_agent" TEXT,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_pref_account_idx" ON "identity"."notification_pref"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_pref_account_event_channel_key" ON "identity"."notification_pref"("account_id", "event_key", "channel");

-- CreateIndex
CREATE INDEX "notification_template_lookup_idx" ON "identity"."notification_template"("event_key", "channel", "locale", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "notification_template_key_channel_locale_ver_key" ON "identity"."notification_template"("event_key", "channel", "locale", "version");

-- CreateIndex
CREATE INDEX "notification_delivery_status_sched_idx" ON "identity"."notification_delivery"("status", "scheduled_for");

-- CreateIndex
CREATE INDEX "notification_delivery_account_created_idx" ON "identity"."notification_delivery"("account_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notification_delivery_idempotency_key" ON "identity"."notification_delivery"("event_id", "account_id", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscription_endpoint_key" ON "identity"."push_subscription"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscription_account_revoked_idx" ON "identity"."push_subscription"("account_id", "revoked_at");

-- AddForeignKey
ALTER TABLE "identity"."notification_pref" ADD CONSTRAINT "notification_pref_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity"."notification_delivery" ADD CONSTRAINT "notification_delivery_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "identity"."push_subscription" ADD CONSTRAINT "push_subscription_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "identity"."account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

