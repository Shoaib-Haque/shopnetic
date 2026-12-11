import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { ledgerAccounts } from '../ledger/accounts.js';
import { providerShippingTax, splitTax } from '../ledger/amounts.js';
import {
  returnCommissionReversalJournal,
  returnRefundJournal,
  returnSellerDebitMinor,
  type SellerSidePart,
} from '../ledger/journals.js';
import { accountBalance, postJournal, type LedgerTx } from '../ledger/ledger.js';
import {
  lineCommissionShares,
  returnLineItemTaxes,
  returnRefundAmounts,
  type ReturnRefundAmounts,
} from '../ledger/return-amounts.js';
import { refreshOwedSince } from '../payouts/owed.js';
import { lockSellerPayouts } from '../payouts/state.js';
import { returnSpentPointsForRefund, reverseEarnedPointsForRefund } from '../points/points.js';
import type { OperationResult } from '../provider/provider.js';
import {
  backoffSeconds,
  callProvider,
  dbTimeIn,
  inTransaction,
  lockParcel,
  recordResult,
  resolveProvider,
  saveResult,
  type LockedParcel,
} from './common.js';
import type { RefundCall } from './refund.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

/** `payment.refund.reason` of a return refund (plan/47 RT-T5). */
export const RETURN_REFUND_REASON = 'return';

const ACCEPTED = ['resellable', 'damaged'] as const;

function isAccepted(inspection: string | null): boolean {
  return inspection !== null && (ACCEPTED as readonly string[]).includes(inspection);
}

/**
 * Card refund of an accepted return (plan/47 RT-T8), step 1 inside the caller's transaction (the
 * one that accepts the return). After the commit call `runReturnRefund`; if that never happens
 * the settle sweeper does it. `null`: nothing to pay to the card now (COD waits for the wallet,
 * RT4), or the refund exists already.
 */
export async function beginReturnRefund(
  tx: LedgerTx,
  returnId: string,
): Promise<RefundCall | null> {
  const step1 = await prepareReturnRefund(tx, returnId, SYSTEM_ACTOR);
  return 'call' in step1 ? step1.call : null;
}

/**
 * The whole operation for one return, e.g. admin "Retry refund" after a final refusal: a new try
 * with a new key and the same amounts.
 */
export async function requestReturnRefund(
  ctx: PaymentContext,
  returnId: string,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const step1 = await inTransaction(ctx.prisma, (tx) => prepareReturnRefund(tx, returnId, actor));
  return 'outcome' in step1 ? step1.outcome : runReturnRefund(ctx, step1.call, actor);
}

async function lockReturn(tx: LedgerTx, returnId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${returnId}::uuid FOR UPDATE`,
  );
}

async function prepareReturnRefund(
  tx: LedgerTx,
  returnId: string,
  actor: PaymentActor,
): Promise<{ outcome: PaymentOutcome } | { call: RefundCall }> {
  // Lock order: return, then parcel and authorization (lockParcel).
  await lockReturn(tx, returnId);
  const ret = await tx.returnRequest.findUnique({
    where: { id: returnId },
    include: { lines: true },
  });
  if (!ret) throw new PaymentError('NOT_FOUND', `Return ${returnId} not found`);
  const locked = await lockParcel(tx, ret.subOrderId);
  if (!locked.isCard) return { outcome: { status: 'pending' } };
  if (ret.status === 'refunded') return { outcome: { status: 'succeeded' } };
  if (ret.status !== 'accepted') {
    throw new PaymentError('INVALID_STATE', `Return is ${ret.status}, not accepted`);
  }
  // Orders without a card payment record (before plan/42 payments) get no automatic refund.
  const authorization = locked.authorization;
  if (!authorization) return { outcome: { status: 'pending' } };

  const existing = ret.refundId
    ? await tx.paymentRefund.findUnique({ where: { id: ret.refundId } })
    : null;
  if (existing?.status === 'succeeded') return { outcome: { status: 'succeeded' } };
  if (existing?.status === 'pending') {
    return {
      call: {
        refundId: existing.id,
        subOrderId: ret.subOrderId,
        idempotencyKey: existing.idempotencyKey,
      },
    };
  }

  const capture = await tx.paymentCapture.findUnique({ where: { subOrderId: ret.subOrderId } });
  if (capture?.status !== 'succeeded') return { outcome: { status: 'pending' } };

  if (existing) {
    // A final refusal before: same amounts, new try, new key.
    await guardCaptured(tx, ret.subOrderId, existing.amountMinor, capture.amountMinor, existing.id);
    const tryNo = existing.tryNo + 1;
    const idempotencyKey = `refund:return:${ret.id}:${tryNo}`;
    await tx.paymentRefund.update({
      where: { id: existing.id },
      data: {
        status: 'pending',
        idempotencyKey,
        tryNo,
        attempts: 1,
        failureCode: null,
        nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
      },
    });
    return { call: { refundId: existing.id, subOrderId: ret.subOrderId, idempotencyKey } };
  }

  const amounts = await computeReturnRefund(tx, ret);
  await guardCaptured(tx, ret.subOrderId, amounts.totalMinor, capture.amountMinor, null);

  const tryNo = 1;
  const idempotencyKey = `refund:return:${ret.id}:${tryNo}`;
  const zero = amounts.totalMinor === 0n;
  const refund = await tx.paymentRefund.create({
    data: {
      subOrderId: ret.subOrderId,
      authorizationId: authorization.id,
      returnId: ret.id,
      amountMinor: amounts.totalMinor,
      itemsMinor: amounts.itemsMinor,
      itemTaxMinor: amounts.itemTaxMinor,
      shippingMinor: amounts.shippingMinor,
      shippingTaxMinor: amounts.shippingTaxMinor,
      pickupFeeMinor: amounts.buyerPickupFeeMinor + amounts.sellerPickupFeeMinor,
      platformDiscountMinor: amounts.platformDiscountMinor,
      pointsMinor: amounts.pointsMinor,
      commissionBackMinor: amounts.commissionBackMinor,
      adminFeeMinor: amounts.adminFeeMinor,
      currency: locked.currency,
      reason: RETURN_REFUND_REASON,
      idempotencyKey,
      tryNo,
      attempts: zero ? 0 : 1,
      status: 'pending',
      nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
    },
  });
  for (const line of amounts.lines) {
    const rl = ret.lines.find(
      (l) => l.orderLineId === line.orderLineId && isAccepted(l.inspection),
    );
    if (!rl) continue;
    await tx.returnLine.update({
      where: { id: rl.id },
      data: {
        refundGrossMinor: line.grossMinor,
        refundItemsMinor: line.itemsMinor,
        refundPlatformMinor: line.platformMinor,
        refundTaxMinor: line.taxMinor,
        refundCommissionMinor: line.commissionMinor,
        refundAdminFeeMinor: line.adminFeeMinor,
      },
    });
  }
  await tx.returnRequest.update({ where: { id: ret.id }, data: { refundId: refund.id } });

  if (zero) {
    // Nothing goes to the card (the pickup fee took it all); the ledger still moves.
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'succeeded', succeededAt: new Date() },
    });
    await applySucceeded(tx, locked, refund.id, actor);
    return { outcome: { status: 'succeeded' } };
  }
  return { call: { refundId: refund.id, subOrderId: ret.subOrderId, idempotencyKey } };
}

/** Sum of the parcel's succeeded and pending refunds + this one ≤ captured (RT-T8). */
async function guardCaptured(
  tx: LedgerTx,
  subOrderId: string,
  amountMinor: bigint,
  capturedMinor: bigint,
  exceptId: string | null,
): Promise<void> {
  const sums = await tx.paymentRefund.aggregate({
    where: {
      subOrderId,
      status: { in: ['succeeded', 'pending'] },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    _sum: { amountMinor: true },
  });
  if ((sums._sum.amountMinor ?? 0n) + amountMinor > capturedMinor) {
    throw new PaymentError(
      'REFUND_EXCEEDS_CAPTURED',
      'The refunds of this parcel would be more than was captured',
    );
  }
}

interface ReturnForRefund {
  id: string;
  subOrderId: string;
  reasonKind: 'seller_fault' | 'changed_mind';
  pickupFeeMinor: bigint;
  lines: { orderLineId: string; qty: number; inspection: string | null }[];
}

/** The refund of the accepted lines of a return, after what earlier return refunds took. */
export async function computeReturnRefund(
  tx: LedgerTx,
  ret: ReturnForRefund,
): Promise<ReturnRefundAmounts> {
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: ret.subOrderId },
    include: { lines: { orderBy: { id: 'asc' } } },
  });
  const earlierLines = await tx.returnLine.findMany({
    where: {
      returnRequest: { subOrderId: ret.subOrderId, id: { not: ret.id } },
      refundItemsMinor: { not: null },
    },
    select: { orderLineId: true, qty: true },
  });
  const alreadyQty = new Map<string, number>();
  for (const l of earlierLines) {
    alreadyQty.set(l.orderLineId, (alreadyQty.get(l.orderLineId) ?? 0) + l.qty);
  }
  const earlier = await tx.paymentRefund.aggregate({
    where: { subOrderId: ret.subOrderId, returnId: { not: null } },
    _sum: { platformDiscountMinor: true, pointsMinor: true },
  });

  const provShipTax = providerShippingTax(sub);
  const taxSplit = splitTax({
    itemsMinor: sub.itemsSubtotalMinor,
    platformDiscountMinor: sub.platformDiscountMinor,
    pointsDiscountMinor: sub.pointsDiscountMinor,
    sellerDiscountMinor: sub.sellerDiscountMinor,
    shippingMinor: sub.shippingMinor,
    platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
    sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
    taxMinor: sub.taxMinor,
    shippingTaxMinor: provShipTax,
    totalMinor: sub.totalMinor,
  });
  const itemTax = returnLineItemTaxes(
    {
      itemsSubtotalMinor: sub.itemsSubtotalMinor,
      itemsTaxMinor: taxSplit.itemsTaxMinor,
      shippingTaxMinor: taxSplit.shippingTaxMinor,
    },
    sub.lines.map((l) => ({
      id: l.id,
      lineTotalMinor: l.lineTotalMinor,
      netItemsMinor: l.lineTotalMinor - l.platformDiscountMinor - l.sellerDiscountMinor,
      taxMinor: l.taxMinor,
    })),
    provShipTax !== null,
  );
  const commission = lineCommissionShares(sub.commissionMinor ?? 0n, sub.lines);

  const acceptedQty = new Map<string, number>();
  for (const l of ret.lines) {
    if (!isAccepted(l.inspection)) continue;
    acceptedQty.set(l.orderLineId, (acceptedQty.get(l.orderLineId) ?? 0) + l.qty);
  }
  if (acceptedQty.size === 0) {
    throw new PaymentError('INVALID_STATE', 'The return has no accepted lines');
  }
  const isWholeParcel = sub.lines.every((l) => acceptedQty.get(l.id) === l.qty);
  const inputs = sub.lines
    .filter((l) => acceptedQty.has(l.id))
    .map((l) => ({
      orderLineId: l.id,
      qty: acceptedQty.get(l.id) ?? 0,
      alreadyQty: alreadyQty.get(l.id) ?? 0,
      lineQty: l.qty,
      lineTotalMinor: l.lineTotalMinor,
      platformDiscountMinor: l.platformDiscountMinor,
      sellerDiscountMinor: l.sellerDiscountMinor,
      itemTaxMinor: itemTax.get(l.id) ?? 0n,
      commissionMinor: commission.get(l.id) ?? 0n,
    }));
  return returnRefundAmounts(
    {
      shippingMinor: sub.shippingMinor,
      platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
      sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
      shippingTaxMinor: taxSplit.shippingTaxMinor,
      platformDiscountMinor: sub.platformDiscountMinor,
      pointsDiscountMinor: sub.pointsDiscountMinor,
      platformAlreadyMinor: earlier._sum.platformDiscountMinor ?? 0n,
      pointsAlreadyMinor: earlier._sum.pointsMinor ?? 0n,
    },
    inputs,
    ret.reasonKind,
    isWholeParcel,
    ret.pickupFeeMinor,
  );
}

/** Steps 2 and 3, for the request and for the sweeper (`runRefund` hands return refunds here). */
export async function runReturnRefund(
  ctx: PaymentContext,
  call: RefundCall,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<PaymentOutcome> {
  const refund = await ctx.prisma.paymentRefund.findUnique({ where: { id: call.refundId } });
  const capture = await ctx.prisma.paymentCapture.findUnique({
    where: { subOrderId: call.subOrderId },
    include: { authorization: { select: { provider: true } } },
  });
  const providerRef = capture?.chargeRef ?? capture?.providerRef;
  if (!refund || !providerRef) {
    ctx.logger.error({ ...call }, 'return refund without captured payment');
    return { status: 'pending' };
  }
  if (refund.status !== 'pending') {
    return refund.status === 'failed'
      ? { status: 'failed', code: refund.failureCode ?? 'unknown' }
      : { status: refund.status };
  }
  const authProvider = capture?.authorization?.provider ?? ctx.provider.name;
  const result = await callProvider(ctx, { ...call }, () =>
    resolveProvider(ctx, authProvider).refund({
      providerRef,
      amountMinor: refund.amountMinor,
      currency: refund.currency,
      idempotencyKey: call.idempotencyKey,
    }),
  );
  if (!result) return { status: 'pending' };
  return saveResult(ctx, { ...call }, (tx) => saveReturnRefund(tx, call, result, actor));
}

async function saveReturnRefund(
  tx: LedgerTx,
  call: RefundCall,
  result: OperationResult,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const pre = await tx.paymentRefund.findUniqueOrThrow({
    where: { id: call.refundId },
    select: { returnId: true },
  });
  if (pre.returnId) await lockReturn(tx, pre.returnId);
  const locked = await lockParcel(tx, call.subOrderId);
  const refund = await tx.paymentRefund.findUniqueOrThrow({ where: { id: call.refundId } });
  if (refund.status !== 'pending' || refund.idempotencyKey !== call.idempotencyKey) {
    return refund.status === 'failed'
      ? { status: 'failed', code: refund.failureCode ?? 'unknown' }
      : { status: refund.status };
  }
  const ret = refund.returnId
    ? await tx.returnRequest.findUnique({
        where: { id: refund.returnId },
        select: { id: true, returnNumber: true },
      })
    : null;

  if (result.status === 'failed') {
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'failed', failureCode: result.code.slice(0, 64) },
    });
    if (ret) {
      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.refund_failed',
          payload: { refundId: refund.id, code: result.code.slice(0, 64) },
          actorType: actor.type,
          actorAccountId: actor.accountId,
        },
      });
    }
    await recordResult(tx, locked, actor, {
      name: DomainEvent.PAYMENT_REFUND_FAILED,
      type: 'payment_refund_failed',
      amountMinor: refund.amountMinor,
      code: result.code,
      refundId: refund.id,
      ...(ret ? { returnId: ret.id, returnNumber: ret.returnNumber } : {}),
    });
    return { status: 'failed', code: result.code };
  }

  await tx.paymentRefund.update({
    where: { id: refund.id },
    data: { status: 'succeeded', succeededAt: new Date(), providerRef: result.providerRef },
  });
  await applySucceeded(tx, locked, refund.id, actor);
  return { status: 'succeeded' };
}

/** Rebuilds the amounts of a prepared return refund from its stored lines and columns. */
async function storedAmounts(tx: LedgerTx, refundId: string): Promise<ReturnRefundAmounts> {
  const refund = await tx.paymentRefund.findUniqueOrThrow({
    where: { id: refundId },
    include: {
      returnRequest: {
        select: { reasonKind: true, lines: true },
      },
    },
  });
  const ret = refund.returnRequest;
  if (!ret) throw new PaymentError('INVALID_STATE', 'Refund is not a return refund');
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: refund.subOrderId },
    select: {
      shippingMinor: true,
      platformShippingDiscountMinor: true,
      sellerShippingDiscountMinor: true,
    },
  });
  const lines = ret.lines
    .filter((l) => l.refundItemsMinor !== null)
    .map((l) => ({
      orderLineId: l.orderLineId,
      qty: l.qty,
      grossMinor: l.refundGrossMinor ?? 0n,
      itemsMinor: l.refundItemsMinor ?? 0n,
      platformMinor: l.refundPlatformMinor ?? 0n,
      taxMinor: l.refundTaxMinor ?? 0n,
      commissionMinor: l.refundCommissionMinor ?? 0n,
      adminFeeMinor: l.refundAdminFeeMinor ?? 0n,
    }));
  const shippingRefunded = refund.shippingMinor > 0n || refund.shippingTaxMinor > 0n;
  const sellerFault = ret.reasonKind === 'seller_fault';
  return {
    lines,
    itemsMinor: refund.itemsMinor,
    itemTaxMinor: refund.itemTaxMinor,
    shippingMinor: refund.shippingMinor,
    shippingTaxMinor: refund.shippingTaxMinor,
    shippingGrossMinor: shippingRefunded ? sub.shippingMinor : 0n,
    platformShippingDiscountMinor: shippingRefunded ? sub.platformShippingDiscountMinor : 0n,
    sellerShippingDiscountMinor: shippingRefunded ? sub.sellerShippingDiscountMinor : 0n,
    buyerPickupFeeMinor: sellerFault ? 0n : refund.pickupFeeMinor,
    sellerPickupFeeMinor: sellerFault ? refund.pickupFeeMinor : 0n,
    platformDiscountMinor: refund.platformDiscountMinor,
    pointsMinor: refund.pointsMinor,
    commissionMinor: refund.commissionBackMinor + refund.adminFeeMinor,
    adminFeeMinor: refund.adminFeeMinor,
    commissionBackMinor: refund.commissionBackMinor,
    totalMinor: refund.amountMinor,
  };
}

/**
 * The ledger, points and return status of a succeeded return refund (RT-T9, RT-T11), in the
 * transaction that records the success. Before release everything goes through escrow; after
 * release the commission comes back to seller available, then the refund takes from available
 * up to its balance and the rest becomes `seller_receivable` (owed, plan/45).
 */
async function applySucceeded(
  tx: LedgerTx,
  locked: LockedParcel,
  refundId: string,
  actor: PaymentActor,
): Promise<void> {
  const refund = await tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
  const ret = refund.returnId
    ? await tx.returnRequest.findUniqueOrThrow({
        where: { id: refund.returnId },
        select: { id: true, returnNumber: true, status: true },
      })
    : null;
  if (!ret) throw new PaymentError('INVALID_STATE', 'Refund is not a return refund');
  const a = await storedAmounts(tx, refundId);
  const { subOrderId, sellerId } = locked.parcel;

  const released =
    (await tx.ledgerJournal.count({
      where: { type: 'release', refType: 'sub_order', refId: subOrderId },
    })) > 0;
  const escrow = ledgerAccounts.escrow(sellerId);
  const available = ledgerAccounts.sellerAvailable(sellerId);
  const receivable = ledgerAccounts.sellerReceivable(sellerId);

  const commissionJournal = returnCommissionReversalJournal(
    refund.id,
    ret.returnNumber,
    a.commissionBackMinor,
    released ? available : escrow,
  );
  const sellerDebit = returnSellerDebitMinor(a);
  let sellerSide: SellerSidePart[];
  if (!released) {
    if (commissionJournal) await postJournal(tx, commissionJournal);
    sellerSide = [{ account: escrow, debitMinor: sellerDebit }];
  } else {
    // One seller balance change at a time (payout run, owed recovery).
    await lockSellerPayouts(tx, sellerId);
    if (commissionJournal) await postJournal(tx, commissionJournal);
    const bal = await accountBalance(tx, available.code);
    const availableMinor = bal.creditMinor - bal.debitMinor;
    if (sellerDebit <= 0n) {
      sellerSide = [{ account: available, debitMinor: sellerDebit }];
    } else {
      const fromAvailable =
        availableMinor <= 0n ? 0n : availableMinor < sellerDebit ? availableMinor : sellerDebit;
      sellerSide = [
        { account: available, debitMinor: fromAvailable },
        { account: receivable, debitMinor: sellerDebit - fromAvailable },
      ];
    }
  }
  await postJournal(tx, returnRefundJournal(refund.id, ret.returnNumber, a, sellerSide));
  if (released) await refreshOwedSince(tx, sellerId, new Date());

  // RT-T11: points in the same share as the returned items.
  await returnSpentPointsForRefund(tx, subOrderId, refund.id, Number(a.pointsMinor));
  const cumulative = await tx.paymentRefund.aggregate({
    where: { subOrderId, returnId: { not: null }, status: 'succeeded' },
    _sum: { itemsMinor: true },
  });
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    select: { itemsSubtotalMinor: true, platformDiscountMinor: true, sellerDiscountMinor: true },
  });
  await reverseEarnedPointsForRefund(
    tx,
    subOrderId,
    refund.id,
    cumulative._sum.itemsMinor ?? 0n,
    sub.itemsSubtotalMinor - sub.platformDiscountMinor - sub.sellerDiscountMinor,
  );

  if (ret.status === 'accepted') {
    await tx.returnRequest.update({ where: { id: ret.id }, data: { status: 'refunded' } });
  }
  // Refunded lines are done; the rest of the units of those lines can be returned later.
  // Rejected lines stay open (escalation, RT-P10).
  await tx.returnLine.updateMany({
    where: { returnId: ret.id, isOpen: true, refundItemsMinor: { not: null } },
    data: { isOpen: false },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.refunded',
      payload: { refundId: refund.id, amountMinor: Number(refund.amountMinor) },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_REFUNDED,
    type: 'payment_refunded',
    amountMinor: refund.amountMinor,
    refundId: refund.id,
    returnId: ret.id,
    returnNumber: ret.returnNumber,
  });
}

/**
 * What return refunds of a parcel took from escrow (net of the commission they gave back to
 * escrow), so the release pays out only the rest (RT-T9, RT-D2 timing unchanged).
 */
export async function escrowTakenByReturns(
  tx: LedgerTx,
  subOrderId: string,
  sellerId: string,
): Promise<bigint> {
  const refunds = await tx.paymentRefund.findMany({
    where: { subOrderId, returnId: { not: null }, status: 'succeeded' },
    select: { id: true },
  });
  if (refunds.length === 0) return 0n;
  const sums = await tx.ledgerEntry.aggregate({
    where: {
      account: { code: ledgerAccounts.escrow(sellerId).code },
      journal: { refType: 'refund', refId: { in: refunds.map((r) => r.id) } },
    },
    _sum: { debitMinor: true, creditMinor: true },
  });
  return (sums._sum.debitMinor ?? 0n) - (sums._sum.creditMinor ?? 0n);
}
