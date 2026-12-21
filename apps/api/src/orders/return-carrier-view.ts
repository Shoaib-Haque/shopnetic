import {
  labelFailureCodeSchema,
  OPEN_LABEL_STATUSES,
  type ReturnCarrierLabel,
} from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';
import { RETURN_LABEL_KEEP_DAYS } from '@shopnetic/payments';
import { labelTrackingEvents, safeTrackingUrl } from './box-view.js';

type Db = Pick<Prisma.TransactionClient, 'shippingLabel' | 'trackingEvent'>;

/**
 * plan/50 SH6: the labels of a carrier return as every reader sees them: the newest label of each
 * kind, an open one before a closed one, never a `duplicate`; no cost.
 */
export async function returnCarrierLabels(db: Db, returnId: string): Promise<ReturnCarrierLabel[]> {
  const rows = await db.shippingLabel.findMany({
    where: { returnId, kind: { in: ['return', 'send_back'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const open: readonly string[] = OPEN_LABEL_STATUSES;
  const byKind = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    if (row.failureCode === 'duplicate') continue;
    const known = byKind.get(row.kind);
    if (!known || (!open.includes(known.status) && open.includes(row.status))) {
      byKind.set(row.kind, row);
    }
  }
  const chosen = [...byKind.values()];
  const events = await labelTrackingEvents(
    db,
    chosen.map((l) => l.id),
  );
  return chosen.flatMap((l) =>
    l.kind === 'return' || l.kind === 'send_back'
      ? [
          {
            id: l.id,
            kind: l.kind,
            status: l.status,
            carrier: l.carrier,
            service: l.service,
            trackingNo: l.trackingNo,
            trackingUrl: safeTrackingUrl(l.trackingUrl),
            hasFile: l.fileKey !== null && l.fileDeletedAt === null,
            boughtAt: l.boughtAt?.toISOString() ?? null,
            failureCode: labelFailureCodeSchema.safeParse(l.failureCode).data ?? null,
            lastDay:
              l.kind === 'return' && l.boughtAt
                ? new Date(l.boughtAt.getTime() + RETURN_LABEL_KEEP_DAYS * 86_400_000).toISOString()
                : null,
            trackingEvents: events.get(l.id) ?? [],
          },
        ]
      : [],
  );
}

/** The buyer's side of it: a label that could not be bought is only "being prepared". */
export async function buyerReturnCarrierLabels(
  db: Db,
  returnId: string,
): Promise<ReturnCarrierLabel[]> {
  return (await returnCarrierLabels(db, returnId)).map((l) => ({ ...l, failureCode: null }));
}
