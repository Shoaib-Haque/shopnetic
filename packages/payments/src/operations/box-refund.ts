import type { RefundKind } from '../ledger/amounts.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { returnRefundAmounts } from '../ledger/return-amounts.js';
import {
  backoffSeconds,
  dbTimeIn,
  inTransaction,
  lockParcel,
  type LockedParcel,
} from './common.js';
import { BOX_REFUND_REASON, DIGITAL_REFUND_REASON, wasBoxRefused } from './partial-refund.js';
import type { RefundCall } from './refund.js';
import {
  applyPartialRefund,
  guardCaptured,
  refundBasis,
  runReturnRefund,
  walletPartOfRefund,
} from './return-refund.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type OnRefundTry,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

/** A box that is over without reaching the buyer. */
const NOT_ARRIVED: readonly string[] = ['returning', 'returned', 'cancelled'];

/**
 * Refunds the items of one of several boxes (plan/50 SH-T16, SH-T17), step 1 inside the caller's
 * transaction, before the box is moved. After the commit call `runRefund`; if that never happens
 * the settle sweeper does it. The seller gets the whole commission of the items back. Shipping goes
 * back with the last box when none arrived and the buyer refused none. `null`: nothing is left for
 * the card (paid with the wallet).
 */
export async function beginBoxRefund(
  tx: LedgerTx,
  subOrderId: string,
  parcelId: string,
): Promise<RefundCall | null> {
  const locked = await lockParcel(tx, subOrderId);
  const boxes = await tx.parcel.findMany({
    where: { subOrderId },
    select: { id: true, status: true, lines: { select: { orderLineId: true, qty: true } } },
  });
  const box = boxes.find((b) => b.id === parcelId);
  if (!box) throw new PaymentError('NOT_FOUND', `Box ${parcelId} not found`);
  const others = boxes.filter((b) => b.id !== parcelId);
  const noneArrives = others.every((b) => NOT_ARRIVED.includes(b.status));
  const withShipping = noneArrives && !(await wasBoxRefused(tx, subOrderId));
  const units = new Map<string, number>();
  for (const l of box.lines) units.set(l.orderLineId, (units.get(l.orderLineId) ?? 0) + l.qty);
  return (
    await prepareLineRefund(tx, locked, {
      parcelId,
      digital: false,
      units,
      withShipping,
      idempotencyKey: boxRefundKey(parcelId, 1),
    })
  ).call;
}

/**
 * What is left of a part after one of its boxes was refunded: a dispute the buyer won. Written on
 * the first box without a refund.
 */
export async function beginRestRefund(
  tx: LedgerTx,
  locked: LockedParcel,
  kind: RefundKind,
): Promise<RefundCall | null> {
  const { subOrderId } = locked.parcel;
  const boxes = await tx.parcel.findMany({
    where: { subOrderId },
    select: { id: true },
    orderBy: { boxNo: 'asc' },
  });
  const refunded = await tx.paymentRefund.findMany({
    where: { subOrderId, parcelId: { not: null } },
    select: { parcelId: true, shippingMinor: true, shippingTaxMinor: true },
  });
  const parcelId = boxes.find((b) => !refunded.some((r) => r.parcelId === b.id))?.id;
  const { lines, alreadyQty } = await refundBasis(tx, subOrderId);
  const units = new Map(
    lines
      .map((l): [string, number] => [l.id, l.qty - (alreadyQty.get(l.id) ?? 0)])
      .filter(([, qty]) => qty > 0),
  );
  if (parcelId === undefined || units.size === 0) {
    throw new PaymentError('INVALID_STATE', 'The whole part was refunded already');
  }
  const shippingBack = refunded.some((r) => r.shippingMinor > 0n || r.shippingTaxMinor > 0n);
  return (
    await prepareLineRefund(tx, locked, {
      parcelId,
      digital: false,
      units,
      withShipping: kind === 'full' && !shippingBack,
      idempotencyKey: boxRefundKey(parcelId, 1),
    })
  ).call;
}

/**
 * A refund per order line without a return: one box (`parcelId`) or digital units (`digital`,
 * plan/51 DG-T46). `call` is null when nothing goes to the card (paid with the wallet); the
 * ledger and the wallet moved already then.
 */
export async function prepareLineRefund(
  tx: LedgerTx,
  locked: LockedParcel,
  box: {
    parcelId: string | null;
    digital: boolean;
    units: ReadonlyMap<string, number>;
    withShipping: boolean;
    idempotencyKey: string;
  },
): Promise<{ refundId: string; call: RefundCall | null }> {
  const { subOrderId } = locked.parcel;
  if (!locked.isCard || locked.isReplacement) {
    throw new PaymentError('INVALID_STATE', 'Only a part paid by card or wallet has line refunds');
  }
  const walletOnly =
    locked.walletPaidMinor > 0n && locked.walletPaidMinor === locked.amounts.totalMinor;
  const capture = await tx.paymentCapture.findUnique({ where: { subOrderId } });
  if (capture?.status === 'pending') {
    throw new PaymentError('PAYMENT_PENDING', 'Another payment operation is running');
  }
  const paid = walletOnly
    ? (await tx.ledgerJournal.count({
        where: { type: 'sale', refType: 'sub_order', refId: subOrderId },
      })) > 0
    : capture?.status === 'succeeded';
  if (!paid) throw new PaymentError('INVALID_STATE', 'Nothing was captured for this parcel');

  const basis = await refundBasis(tx, subOrderId);
  const amounts = returnRefundAmounts(
    basis.parcel,
    basis.inputs(box.units),
    'seller_fault',
    box.withShipping,
    0n,
    false,
  );
  const walletPartMinor = walletOnly
    ? amounts.totalMinor
    : await walletPartOfRefund(tx, locked, amounts.totalMinor);
  await guardCaptured(
    tx,
    subOrderId,
    { amountMinor: amounts.totalMinor, walletPartMinor },
    {
      capturedCard: capture?.status === 'succeeded' ? capture.amountMinor : 0n,
      paidTotal: locked.amounts.totalMinor,
    },
    null,
  );
  const zero = amounts.totalMinor === walletPartMinor;
  const { idempotencyKey } = box;
  const refund = await tx.paymentRefund.create({
    data: {
      subOrderId,
      authorizationId: walletOnly ? null : (locked.authorization?.id ?? null),
      parcelId: box.parcelId,
      digital: box.digital,
      amountMinor: amounts.totalMinor,
      walletPartMinor,
      itemsMinor: amounts.itemsMinor,
      itemTaxMinor: amounts.itemTaxMinor,
      shippingMinor: amounts.shippingMinor,
      shippingTaxMinor: amounts.shippingTaxMinor,
      platformDiscountMinor: amounts.platformDiscountMinor,
      pointsMinor: amounts.pointsMinor,
      commissionBackMinor: amounts.commissionBackMinor,
      currency: locked.currency,
      reason: box.digital ? DIGITAL_REFUND_REASON : BOX_REFUND_REASON,
      idempotencyKey,
      attempts: zero ? 0 : 1,
      status: zero ? 'succeeded' : 'pending',
      ...(zero ? { succeededAt: new Date() } : {}),
      nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
      lines: {
        create: amounts.lines.map((l) => ({
          orderLineId: l.orderLineId,
          qty: l.qty,
          grossMinor: l.grossMinor,
          itemsMinor: l.itemsMinor,
          platformMinor: l.platformMinor,
          taxMinor: l.taxMinor,
          commissionMinor: l.commissionMinor,
        })),
      },
    },
  });
  if (zero) {
    // Nothing goes to the card; the ledger and the wallet still move.
    await applyPartialRefund(tx, locked, refund.id, SYSTEM_ACTOR);
    return { refundId: refund.id, call: null };
  }
  return { refundId: refund.id, call: { refundId: refund.id, subOrderId, idempotencyKey } };
}

function boxRefundKey(parcelId: string, tryNo: number): string {
  return `refund:box:${parcelId}:${tryNo}`;
}

/** Admin "Retry refund" of a box after a final refusal: the same amounts, a new key. */
export async function retryBoxRefund(
  ctx: PaymentContext,
  refundId: string,
  actor: PaymentActor,
  onNewTry?: OnRefundTry,
): Promise<PaymentOutcome> {
  const call = await inTransaction(ctx.prisma, async (tx): Promise<RefundCall> => {
    const found = await tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
    const locked = await lockParcel(tx, found.subOrderId);
    const refund = await tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
    if (refund.parcelId === null || refund.status !== 'failed') {
      throw new PaymentError('INVALID_STATE', `The refund is ${refund.status}`);
    }
    const capture = await tx.paymentCapture.findUnique({
      where: { subOrderId: refund.subOrderId },
    });
    await guardCaptured(
      tx,
      refund.subOrderId,
      refund,
      {
        capturedCard: capture?.status === 'succeeded' ? capture.amountMinor : 0n,
        paidTotal: locked.amounts.totalMinor,
      },
      refund.id,
    );
    const tryNo = refund.tryNo + 1;
    const idempotencyKey = boxRefundKey(refund.parcelId, tryNo);
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: {
        status: 'pending',
        idempotencyKey,
        tryNo,
        attempts: 1,
        failureCode: null,
        nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
      },
    });
    await onNewTry?.(tx);
    return { refundId: refund.id, subOrderId: refund.subOrderId, idempotencyKey };
  });
  return runReturnRefund(ctx, call, actor);
}
