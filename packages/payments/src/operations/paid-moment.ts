import type { Prisma } from '@shopnetic/db';

/**
 * When the wallet paid a whole cash-on-delivery parcel (plan/47 RT4): there is no cash row then,
 * the sale booked at delivery is the paid moment. The TypeScript side of `PAID_PARTS_CTE`.
 */
export async function codSaleAt(
  db: Pick<Prisma.TransactionClient, 'ledgerJournal'>,
  subOrderId: string,
): Promise<Date | null> {
  const row = await db.ledgerJournal.findUnique({
    where: {
      type_refType_refId: { type: 'cod_sale', refType: 'sub_order', refId: subOrderId },
    },
    select: { createdAt: true },
  });
  return row?.createdAt ?? null;
}
