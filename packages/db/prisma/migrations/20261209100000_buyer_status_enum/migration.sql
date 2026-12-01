-- Buyer status (plan/43 BM1, BM-D1, BM-D7). Expand-only. Separate from account.status, which also
-- guards the seller portal: a buyer block must not lock a seller out.
CREATE TYPE "identity"."BuyerStatus" AS ENUM ('active', 'suspended', 'banned', 'deletion_scheduled', 'anonymized');
