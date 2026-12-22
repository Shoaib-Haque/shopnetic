import type { Prisma } from '@shopnetic/db';

/**
 * plan/51 DG-T18: an open chargeback blocks the access of a digital part; a won one opens it again;
 * a lost one leaves it blocked (the money went back to the buyer). Only blocks with this
 * chargeback's note are lifted, so a block by staff stays. Nothing for a physical part.
 */
export async function syncDigitalAccessForChargeback(
  tx: Prisma.TransactionClient,
  subOrderId: string,
  chargebackRef: string,
  outcome: 'won' | 'lost' | null,
): Promise<number> {
  const note = `Chargeback ${chargebackRef}`.slice(0, 500);
  const from = outcome === 'won' ? 'blocked' : 'active';
  const rows = await tx.digitalAccess.findMany({
    where: {
      orderLine: { subOrderId },
      status: from,
      ...(outcome === 'won' ? { statusNote: note } : {}),
    },
    select: { id: true },
  });
  if (rows.length === 0 || outcome === 'lost') return 0;
  for (const r of rows) {
    await tx.digitalAccess.update({
      where: { id: r.id },
      data:
        outcome === 'won'
          ? { status: 'active', statusNote: null }
          : { status: 'blocked', statusNote: note },
    });
    await tx.digitalAccessEvent.create({
      data: {
        accessId: r.id,
        kind: outcome === 'won' ? 'unblocked' : 'blocked',
        actorType: 'system',
        actorAccountId: null,
        note,
      },
    });
  }
  return rows.length;
}
