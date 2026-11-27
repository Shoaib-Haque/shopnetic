-- Add `expense` to LedgerAccountType enum (must be in its own migration transaction before use)
ALTER TYPE "ledger"."LedgerAccountType" ADD VALUE IF NOT EXISTS 'expense';
