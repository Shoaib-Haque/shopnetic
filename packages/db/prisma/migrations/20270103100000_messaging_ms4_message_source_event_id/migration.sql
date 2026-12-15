-- Expand-only MS4 migration: idempotency key for returns hook system messages
ALTER TABLE messaging.message
  ADD COLUMN IF NOT EXISTS source_event_id VARCHAR(128);

CREATE UNIQUE INDEX IF NOT EXISTS message_source_event_id_uniq
  ON messaging.message (source_event_id)
  WHERE source_event_id IS NOT NULL;
