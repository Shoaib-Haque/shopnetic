-- Trigram matching for the admin order search (RV-140). The two indexes that need it follow in
-- migrations of their own.
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
