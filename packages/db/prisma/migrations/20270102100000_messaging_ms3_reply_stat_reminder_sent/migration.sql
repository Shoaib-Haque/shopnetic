-- Expand-only MS3 migration: track 24h unanswered reminder on messaging.reply_stat
ALTER TABLE messaging.reply_stat
  ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ(6);
