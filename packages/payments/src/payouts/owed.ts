import { Prisma } from '@shopnetic/db';
import { ledgerAccounts } from '../ledger/accounts.js';
import { accountBalance, type LedgerTx } from '../ledger/ledger.js';

/**
 * Keeps `seller_payout_setting.owed_since` in step with `seller_receivable` (plan/45 PO-T11).
 * Call it in the same transaction as any journal that changes what the seller owes. Owed > 0:
 * set it if empty (the oldest unpaid date stays). Owed ≤ 0: clear it. Raw SQL so the row's
 * `updated_at` (the admin edit guard) does not move.
 */
export async function refreshOwedSince(tx: LedgerTx, sellerId: string, now: Date): Promise<void> {
  const receivable = await accountBalance(tx, ledgerAccounts.sellerReceivable(sellerId).code);
  const owed = receivable.debitMinor - receivable.creditMinor;
  if (owed > 0n) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "payment"."seller_payout_setting" ("seller_id", "owed_since")
      VALUES (${sellerId}::uuid, ${now})
      ON CONFLICT ("seller_id") DO UPDATE
        SET "owed_since" = COALESCE("seller_payout_setting"."owed_since", EXCLUDED."owed_since")`);
  } else {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "payment"."seller_payout_setting" SET "owed_since" = NULL
      WHERE "seller_id" = ${sellerId}::uuid AND "owed_since" IS NOT NULL`);
  }
}
