import { Prisma } from '@shopnetic/db';
import { canRefundUnused } from '@shopnetic/contracts';
import type { RefundKind } from '../ledger/amounts.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { prepareLineRefund } from '../operations/box-refund.js';
import { inTransaction, lockParcel, type LockedParcel } from '../operations/common.js';
import type { RefundCall } from '../operations/refund.js';
import { refundBasis, runReturnRefund } from '../operations/return-refund.js';
import {
  PaymentError,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from '../operations/types.js';
import { refreshDigitalOfferStatus } from './offer-status.js';

const OPEN_DISPUTE = ['opened', 'seller_response_pending', 'under_review'] as const;

export interface DigitalRefundResult {
  refundId: string;
  outcome: PaymentOutcome;
  /** Offers whose keys went back to stock: their buy box needs a new look. */
  offerIds: string[];
}

/**
 * plan/51 DG-T15: the buyer's "Refund" of unused items (never downloaded or shown, within 14 days of
 * the release). Done at once, without the seller: the units get a refund per line (DG-T17, with tax,
 * code share, points, wallet and commission), their access ends, and an unused key goes back to
 * stock. The access rows are locked first, so a refund and a first use cannot both win.
 */
export async function refundUnusedDigital(
  ctx: PaymentContext,
  input: { buyerAccountId: string; accessIds: readonly string[]; now?: Date },
  actor: PaymentActor,
): Promise<DigitalRefundResult> {
  const ids = [...new Set(input.accessIds)].sort();
  const firstId = ids[0];
  if (firstId === undefined) throw new PaymentError('INVALID_STATE', 'Nothing to refund');
  const now = input.now ?? new Date();

  const step1 = await inTransaction(ctx.prisma, async (tx) => {
    const first = await tx.digitalAccess.findUnique({
      where: { id: firstId },
      select: { orderLine: { select: { subOrderId: true } } },
    });
    if (!first) throw new PaymentError('NOT_FOUND', 'Item not found');
    const subOrderId = first.orderLine.subOrderId;
    // Part first, then the units, in id order: the same order as every payment step.
    const locked = await lockParcel(tx, subOrderId);
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "digital"."access" WHERE "id" IN (${Prisma.join(
        ids.map((id) => Prisma.sql`${id}::uuid`),
      )}) ORDER BY "id" FOR UPDATE`,
    );
    const rows = await tx.digitalAccess.findMany({
      where: { id: { in: ids } },
      include: { orderLine: { select: { subOrderId: true, offerId: true } } },
    });
    if (
      rows.length !== ids.length ||
      rows.some(
        (r) => r.buyerAccountId !== input.buyerAccountId || r.orderLine.subOrderId !== subOrderId,
      )
    ) {
      throw new PaymentError('NOT_FOUND', 'Item not found');
    }
    if (!locked.isDigital) throw new PaymentError('INVALID_STATE', 'Not a digital part');
    if (rows.some((r) => !canRefundUnused(r, now))) {
      throw new PaymentError('INVALID_STATE', 'The item was used, or its refund time is over');
    }
    await guardNotSettled(tx, subOrderId);

    const units = new Map<string, number>();
    for (const r of rows) units.set(r.orderLineId, (units.get(r.orderLineId) ?? 0) + 1);
    const { refundId, call } = await prepareLineRefund(tx, locked, {
      parcelId: null,
      digital: true,
      units,
      withShipping: false,
      // Each unit is refunded once, so its smallest id names the refund.
      idempotencyKey: `refund:digital:${firstId}`,
    });
    const offerIds = await endAccesses(tx, rows, refundId, actor, 'Refund of an unused item');
    return { refundId, call, offerIds };
  });

  const outcome: PaymentOutcome = step1.call
    ? await runReturnRefund(ctx, step1.call, actor)
    : { status: 'succeeded' };
  return { refundId: step1.refundId, outcome, offerIds: step1.offerIds };
}

/**
 * DG-T16: a refund of a whole digital part (a dispute the buyer won) after some units were
 * refunded already: what is left, per line. Without such a refund the whole-part refund is used.
 * Called from `beginRefund`, under the part's lock.
 */
export async function beginDigitalRestRefund(
  tx: LedgerTx,
  locked: LockedParcel,
  kind: RefundKind,
): Promise<RefundCall | null> {
  const { subOrderId } = locked.parcel;
  const { lines, alreadyQty } = await refundBasis(tx, subOrderId);
  const units = new Map(
    lines
      .map((l): [string, number] => [l.id, l.qty - (alreadyQty.get(l.id) ?? 0)])
      .filter(([, qty]) => qty > 0),
  );
  if (units.size === 0 || kind !== 'full') {
    throw new PaymentError('INVALID_STATE', 'The whole part was refunded already');
  }
  const { call } = await prepareLineRefund(tx, locked, {
    parcelId: null,
    digital: true,
    units,
    withShipping: false,
    idempotencyKey: `refund:digital:rest:${subOrderId}`,
  });
  return call;
}

/**
 * DG-T16: a refund of the whole part ends every access still open; a key that was never shown goes
 * back to stock, a shown one never does. Returns the offers whose keys came back.
 */
export async function endDigitalAccessForRefund(
  tx: LedgerTx,
  subOrderId: string,
  actor: PaymentActor,
): Promise<string[]> {
  const rows = await tx.digitalAccess.findMany({
    where: { orderLine: { subOrderId }, status: { in: ['active', 'blocked'] } },
    include: { orderLine: { select: { subOrderId: true, offerId: true } } },
    orderBy: { id: 'asc' },
  });
  return endAccesses(tx, rows, null, actor, 'Refund of the order part');
}

async function endAccesses(
  tx: LedgerTx,
  rows: readonly {
    id: string;
    kind: 'file' | 'key';
    licenseKeyId: string | null;
    firstUsedAt: Date | null;
    orderLine: { offerId: string };
  }[],
  refundId: string | null,
  actor: PaymentActor,
  note: string,
): Promise<string[]> {
  const now = new Date();
  const offers = new Set<string>();
  for (const r of rows) {
    const keyBack = r.kind === 'key' && r.licenseKeyId !== null && r.firstUsedAt === null;
    await tx.digitalAccess.update({
      where: { id: r.id },
      data: {
        status: 'refunded',
        endedAt: now,
        ...(refundId ? { refundId } : {}),
        // The key is free for the next buyer; this row keeps its log.
        ...(keyBack ? { licenseKeyId: null } : {}),
      },
    });
    if (keyBack && r.licenseKeyId) {
      await tx.licenseKey.update({
        where: { id: r.licenseKeyId },
        data: {
          status: 'free',
          orderLineId: null,
          soldAt: null,
          heldSessionId: null,
          heldUntil: null,
        },
      });
      offers.add(r.orderLine.offerId);
    }
    await tx.digitalAccessEvent.create({
      data: {
        accessId: r.id,
        kind: 'refunded',
        actorType: actor.type,
        actorAccountId: actor.accountId,
        note,
      },
    });
  }
  for (const offerId of offers) await refreshDigitalOfferStatus(tx, offerId);
  return [...offers];
}

/** The money must still be held: not released to the seller, no open case on the part. */
async function guardNotSettled(tx: LedgerTx, subOrderId: string): Promise<void> {
  const [released, dispute, chargeback] = await Promise.all([
    tx.ledgerJournal.count({ where: { type: 'release', refType: 'sub_order', refId: subOrderId } }),
    tx.disputeCase.count({ where: { subOrderId, status: { in: [...OPEN_DISPUTE] } } }),
    tx.chargeback.count({ where: { subOrderId, closedAt: null } }),
  ]);
  if (released > 0) {
    throw new PaymentError('INVALID_STATE', 'The money was already released to the seller');
  }
  if (dispute > 0 || chargeback > 0) {
    throw new PaymentError('INVALID_STATE', 'A case is open for this order part');
  }
}
