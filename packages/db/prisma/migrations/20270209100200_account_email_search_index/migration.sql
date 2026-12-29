-- Order search by any part of the buyer's email (RV-140). CONCURRENTLY, so people can sign up
-- meanwhile: it must stay the only statement of this file. If it fails halfway, drop the invalid
-- index, run `prisma migrate resolve --rolled-back 20270209100200_account_email_search_index`, deploy again.
CREATE INDEX CONCURRENTLY "account_email_trgm_idx" ON "identity"."account" USING GIN ("email" gin_trgm_ops);
