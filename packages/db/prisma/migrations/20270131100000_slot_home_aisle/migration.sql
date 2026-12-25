-- plan/54 SR-T11: staff fill the big department panels of the redesigned home page.
-- Alone in its migration: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "promotion"."SlotKind" ADD VALUE IF NOT EXISTS 'home_aisle';
