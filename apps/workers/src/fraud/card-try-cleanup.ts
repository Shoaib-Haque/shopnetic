import type { PrismaClient } from '@shopnetic/db';
import { FRAUD_CARD_TRY_DAYS } from '@shopnetic/contracts';

const BATCH = 5_000;

/**
 * plan/55 FR-T15: card tries are kept 90 days. A try of an order with a fraud case stays, because
 * only there do we know the card (`past_fraud`); it goes when the buyer is anonymized.
 */
export async function deleteOldCardTries(prisma: PrismaClient, now: Date): Promise<number> {
  const before = new Date(now.getTime() - FRAUD_CARD_TRY_DAYS * 86_400_000);
  let deleted = 0;
  for (;;) {
    const count = await prisma.$executeRaw`
      DELETE FROM fraud.card_attempt WHERE id IN (
        SELECT a.id FROM fraud.card_attempt a
        WHERE a.created_at < ${before}
          AND NOT EXISTS (SELECT 1 FROM fraud.early_warning w WHERE w.order_id = a.order_id)
          AND NOT EXISTS (
            SELECT 1 FROM orders.sub_order s
            JOIN payment.chargeback c ON c.sub_order_id = s.id
            WHERE s.order_id = a.order_id AND c.reason = 'fraudulent')
        LIMIT ${BATCH})`;
    deleted += count;
    if (count < BATCH) return deleted;
  }
}
