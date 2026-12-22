import type { Prisma } from '@shopnetic/db';
import {
  escrowDaysFor,
  type DisputeRefusal,
  type PartKind,
  type SubOrderStatus,
} from '@shopnetic/contracts';

export interface DisputeCandidate {
  id: string;
  status: SubOrderStatus;
  deliveredAt: Date | null;
  /** plan/51 DG-T19: 14 days for a digital part, 7 for a parcel. Absent: a parcel. */
  kind?: PartKind;
}

const OPEN_DISPUTE = ['opened', 'seller_response_pending', 'under_review'] as const;

type Db = Pick<Prisma.TransactionClient, 'ledgerJournal' | 'disputeCase' | 'returnRequest'>;

const CLOSED_RETURN_STATUSES = ['closed', 'cancelled', 'refunded', 'replacement_sent'] as const;

/**
 * A dispute is possible only for a delivered card parcel whose money is still held: within
 * the hold days of its kind (`escrowDaysFor`) after delivery, not yet released to the seller, and with no open case. Only
 * then can a refund still be paid from escrow. Returns the refusal per sub-order, `null` = allowed.
 */
export async function disputeRefusals(
  db: Db,
  paymentMethodType: string,
  subs: readonly DisputeCandidate[],
  now: Date = new Date(),
): Promise<Map<string, DisputeRefusal | null>> {
  const out = new Map<string, DisputeRefusal | null>();
  const cutoffOf = (kind: PartKind | undefined): number =>
    now.getTime() - escrowDaysFor(kind ?? 'physical') * 86_400_000;
  const left: string[] = [];
  for (const s of subs) {
    if (s.status !== 'delivered' || s.deliveredAt === null) out.set(s.id, 'not_delivered');
    else if (paymentMethodType !== 'card') out.set(s.id, 'not_card');
    else if (s.deliveredAt.getTime() <= cutoffOf(s.kind)) out.set(s.id, 'window_closed');
    else left.push(s.id);
  }
  if (left.length === 0) return out;
  const [released, open, openReturns] = await Promise.all([
    db.ledgerJournal.findMany({
      where: { type: 'release', refType: 'sub_order', refId: { in: left } },
      select: { refId: true },
    }),
    db.disputeCase.findMany({
      where: { subOrderId: { in: left }, status: { in: [...OPEN_DISPUTE] } },
      select: { subOrderId: true },
    }),
    db.returnRequest.findMany({
      where: { subOrderId: { in: left }, status: { notIn: [...CLOSED_RETURN_STATUSES] } },
      select: { subOrderId: true },
    }),
  ]);
  const releasedIds = new Set(released.map((j) => j.refId));
  const openIds = new Set(open.map((d) => d.subOrderId));
  const returnOpenIds = new Set(openReturns.map((r) => r.subOrderId));
  for (const id of left) {
    out.set(
      id,
      releasedIds.has(id)
        ? 'released'
        : openIds.has(id)
          ? 'open'
          : returnOpenIds.has(id)
            ? 'return_open'
            : null,
    );
  }
  return out;
}
