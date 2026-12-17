-- plan/50 SH-T42a (probe 2026-12-17): when the carrier account refuses the chosen rate, the next
-- choice without that carrier is bought, at most 3 carriers, with no new quote. The label keeps
-- those next choices, so the label job can go on after a crash. Expand-only.
ALTER TABLE "shipping"."label"
  ADD COLUMN "fallback_rates" JSONB NOT NULL DEFAULT '[]'::jsonb;
