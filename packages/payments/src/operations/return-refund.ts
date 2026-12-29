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
  type ReturnRefundLineInput,
  type ReturnRefundParcelInput,
} from '../ledger/return-amounts.js';
import { refreshOwedSince } from '../payouts/owed.js';
import { lockSellerPayouts } from '../payouts/state.js';
import { returnSpentPointsForRefund, reverseEarnedPointsForRefund } from '../points/points.js';
import type { OperationResult } from '../provider/provider.js';
import { creditWalletForRefund, walletShareUpTo } from '../wallet/wallet.js';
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
import {
  BOX_REFUND_REASON,
  DIGITAL_REFUND_REASON,
  PARTIAL_REFUND,
  refundedUnits,
  unitsNotArrived,
} from './partial-refund.js';
import type { RefundCall } from './refund.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type OnRefundTry,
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
 * Refund of an accepted return (plan/47 RT-T8), step 1 inside the caller's transaction (the one
 * that accepts the return). After the commit call `runReturnRefund`; if that never happens the
 * settle sweeper does it. `null`: nothing to pay to the card now: COD and wallet-only parcels are
 * paid back to the wallet at once (RT-D4, RT4), or the refund exists already.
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
  onNewTry?: OnRefundTry,
): Promise<PaymentOutcome> {
  const step1 = await inTransaction(ctx.prisma, (tx) =>
    prepareReturnRefund(tx, returnId, actor, onNewTry),
  );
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
  onNewTry?: OnRefundTry,
): Promise<{ outcome: PaymentOutcome } | { call: RefundCall }> {
  // Lock order: return, then parcel and authorization (lockParcel).
  await lockReturn(tx, returnId);
  const ret = await tx.returnRequest.findUnique({
    where: { id: returnId },
    include: { lines: true },
  });
  if (!ret) throw new PaymentError('NOT_FOUND', `Return ${returnId} not found`);
  // plan/47 RT5 (RT-D9): a return of a replacement parcel is paid from the original parcel.
  const money = await moneyParcelOf(tx, ret.subOrderId);
  const locked = await lockParcel(tx, money.subOrderId);
  if (ret.status === 'refunded') return { outcome: { status: 'succeeded' } };
  if (ret.status !== 'accepted') {
    throw new PaymentError('INVALID_STATE', `Return is ${ret.status}, not accepted`);
  }
  const { totalMinor: parcelTotal } = locked.amounts;
  // plan/47 RT4: COD (RT-D4) and card parcels paid wholly with the wallet go back to the wallet.
  const toWallet =
    !locked.isCard || (locked.walletPaidMinor > 0n && locked.walletPaidMinor === parcelTotal);
  const authorization = locked.authorization;
  // Orders without a card payment record (before plan/42 payments) get no automatic refund.
  if (!toWallet && !authorization) return { outcome: { status: 'pending' } };

  const existing = ret.refundId
    ? await tx.paymentRefund.findUnique({ where: { id: ret.refundId } })
    : null;
  if (existing?.status === 'succeeded') return { outcome: { status: 'succeeded' } };
  if (existing?.status === 'pending') {
    return {
      call: {
        refundId: existing.id,
        subOrderId: money.subOrderId,
        idempotencyKey: existing.idempotencyKey,
      },
    };
  }

  const capture = await tx.paymentCapture.findUnique({ where: { subOrderId: money.subOrderId } });
  const paid = toWallet
    ? (await tx.ledgerJournal.count({
        where: {
          type: { in: ['sale', 'cod_sale'] },
          refType: 'sub_order',
          refId: money.subOrderId,
        },
      })) > 0
    : capture?.status === 'succeeded';
  if (!paid) return { outcome: { status: 'pending' } };
  const capturedCard = capture?.status === 'succeeded' ? capture.amountMinor : 0n;
  const limits = { capturedCard, paidTotal: parcelTotal };

  if (existing) {
    // A final refusal before: same amounts, new try, new key.
    await guardCaptured(tx, money.subOrderId, existing, limits, existing.id);
    const tryNo = existing.tryNo + 1;
    const idempotencyKey = `${refundKeyBase(ret.id, existing.idempotencyKey)}:${tryNo}`;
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
    await onNewTry?.(tx);
    return { call: { refundId: existing.id, subOrderId: money.subOrderId, idempotencyKey } };
  }

  // plan/47 RT5: a second refund of this return (rejected lines refunded after an escalation).
  const earlierOfReturn = await tx.paymentRefund.count({
    where: { returnId: ret.id, status: { in: ['succeeded', 'pending'] } },
  });
  const amounts = await computeReturnRefund(tx, ret, money, earlierOfReturn > 0);
  const walletPartMinor = toWallet
    ? amounts.totalMinor
    : await walletPartOfRefund(tx, locked, amounts.totalMinor);
  await guardCaptured(
    tx,
    money.subOrderId,
    { amountMinor: amounts.totalMinor, walletPartMinor },
    limits,
    null,
  );

  const tryNo = 1;
  // The first refund of a return keeps the RT3 key; a second one gets its own.
  const idempotencyKey =
    earlierOfReturn > 0
      ? `refund:return:${ret.id}:r${earlierOfReturn + 1}:${tryNo}`
      : `refund:return:${ret.id}:${tryNo}`;
  // Nothing goes to the card: all to the wallet, or the pickup fee took it all.
  const zero = amounts.totalMinor === walletPartMinor;
  const refund = await tx.paymentRefund.create({
    data: {
      subOrderId: money.subOrderId,
      authorizationId: authorization?.id ?? null,
      returnId: ret.id,
      amountMinor: amounts.totalMinor,
      walletPartMinor,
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
      (l) =>
        money.paidLineOf(l.orderLineId) === line.orderLineId &&
        isAccepted(l.inspection) &&
        l.refundItemsMinor === null,
    );
    if (!rl) continue;
    await tx.returnLine.update({
      where: { id: rl.id },
      data: {
        refundId: refund.id,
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
    // Nothing goes to the card; the ledger and the wallet still move.
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'succeeded', succeededAt: new Date() },
    });
    await applyPartialRefund(tx, locked, refund.id, actor);
    return { outcome: { status: 'succeeded' } };
  }
  return { call: { refundId: refund.id, subOrderId: money.subOrderId, idempotencyKey } };
}

/** `refund:return:<id>` for the first refund of a return, `refund:return:<id>:rN` after. */
function refundKeyBase(returnId: string, lastKey: string): string {
  const second = new RegExp(`^refund:return:${returnId}:(r\\d+):`).exec(lastKey);
  return second ? `refund:return:${returnId}:${second[1]}` : `refund:return:${returnId}`;
}

/**
 * The parcel that was paid for the items of a return (plan/47 RT5, RT-D9). A replacement parcel
 * was never paid: its return is refunded from the original parcel, line by line from the paid
 * line each replacement line stands for.
 */
export interface MoneyParcel {
  subOrderId: string;
  paidLineOf: (orderLineId: string) => string;
}

export async function moneyParcelOf(tx: LedgerTx, subOrderId: string): Promise<MoneyParcel> {
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    select: {
      replacementOf: { select: { subOrderId: true } },
      lines: { select: { id: true, replacementOfLineId: true } },
    },
  });
  if (!sub.replacementOf) return { subOrderId, paidLineOf: (id) => id };
  const map = new Map(sub.lines.map((l) => [l.id, l.replacementOfLineId ?? l.id]));
  return {
    subOrderId: sub.replacementOf.subOrderId,
    paidLineOf: (id) => map.get(id) ?? id,
  };
}

/**
 * RT-P5: the wallet share of this refund, pro rata over all refunds of the parcel so far, so the
 * card parts never pass what was captured and the wallet parts add up to what the wallet paid.
 */
export async function walletPartOfRefund(
  tx: LedgerTx,
  locked: LockedParcel,
  totalMinor: bigint,
): Promise<bigint> {
  if (locked.walletPaidMinor === 0n) return 0n;
  const before = await tx.paymentRefund.aggregate({
    where: { subOrderId: locked.parcel.subOrderId, status: { in: ['succeeded', 'pending'] } },
    _sum: { amountMinor: true, walletPartMinor: true },
  });
  const upTo = walletShareUpTo(
    (before._sum.amountMinor ?? 0n) + totalMinor,
    locked.walletPaidMinor,
    locked.amounts.totalMinor,
  );
  const part = upTo - (before._sum.walletPartMinor ?? 0n);
  return part < 0n ? 0n : part > totalMinor ? totalMinor : part;
}

/**
 * Sum of the parcel's succeeded and pending refunds + this one: card parts ≤ captured, and all of
 * them ≤ what the buyer paid (RT-T8, RT4).
 */
export async function guardCaptured(
  tx: LedgerTx,
  subOrderId: string,
  refund: { amountMinor: bigint; walletPartMinor: bigint },
  limits: { capturedCard: bigint; paidTotal: bigint },
  exceptId: string | null,
): Promise<void> {
  const sums = await tx.paymentRefund.aggregate({
    where: {
      subOrderId,
      status: { in: ['succeeded', 'pending'] },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    _sum: { amountMinor: true, walletPartMinor: true },
  });
  const all = (sums._sum.amountMinor ?? 0n) + refund.amountMinor;
  const card = all - (sums._sum.walletPartMinor ?? 0n) - refund.walletPartMinor;
  if (card > limits.capturedCard || all > limits.paidTotal) {
    throw new PaymentError(
      'REFUND_EXCEEDS_CAPTURED',
      'The refunds of this parcel would be more than was captured',
    );
  }
}

interface ReturnForRefund {
  id: string;
  subOrderId: string;
  /** plan/47 RT5: lines replaced by this parcel are settled; they are never refunded too. */
  replacementSubOrderId: string | null;
  reasonKind: 'seller_fault' | 'changed_mind';
  pickupFeeMinor: bigint;
  lines: {
    orderLineId: string;
    qty: number;
    inspection: string | null;
    refundItemsMinor: bigint | null;
  }[];
}

/**
 * The refund of the accepted, not yet refunded lines of a return, after what earlier return
 * refunds took. `second`: a later refund of the same return (RT5 escalation); its pickup fee was
 * settled by the first one.
 */
export async function computeReturnRefund(
  tx: LedgerTx,
  ret: ReturnForRefund,
  money: MoneyParcel,
  second: boolean,
): Promise<ReturnRefundAmounts> {
  const basis = await refundBasis(tx, money.subOrderId);

  const replaced = new Set(
    ret.replacementSubOrderId
      ? (
          await tx.orderLine.findMany({
            where: { subOrderId: ret.replacementSubOrderId },
            select: { replacementOfLineId: true },
          })
        ).map((l) => l.replacementOfLineId)
      : [],
  );
  const acceptedQty = new Map<string, number>();
  // Whole parcel: every accepted line of this return, refunded now or before.
  const returnQty = new Map<string, number>();
  for (const l of ret.lines) {
    if (!isAccepted(l.inspection) || replaced.has(l.orderLineId)) continue;
    const paid = money.paidLineOf(l.orderLineId);
    returnQty.set(paid, (returnQty.get(paid) ?? 0) + l.qty);
    if (l.refundItemsMinor !== null) continue;
    acceptedQty.set(paid, (acceptedQty.get(paid) ?? 0) + l.qty);
  }
  if (acceptedQty.size === 0) {
    throw new PaymentError('INVALID_STATE', 'The return has no accepted lines');
  }
  // Items of a box that never arrived are refunded already; with them the buyer keeps nothing.
  const notArrived = await unitsNotArrived(tx, money.subOrderId);
  const isWholeParcel = basis.lines.every(
    (l) => (returnQty.get(l.id) ?? 0) + (notArrived.get(l.id) ?? 0) === l.qty,
  );
  return returnRefundAmounts(
    basis.parcel,
    basis.inputs(acceptedQty),
    ret.reasonKind,
    isWholeParcel,
    second ? 0n : ret.pickupFeeMinor,
  );
}

/** What every partial refund of a seller part is worked out from, after the refunds so far. */
export interface RefundBasis {
  lines: readonly { id: string; qty: number }[];
  parcel: ReturnRefundParcelInput;
  /** Units per line covered already. */
  alreadyQty: ReadonlyMap<string, number>;
  inputs: (units: ReadonlyMap<string, number>) => ReturnRefundLineInput[];
}

export async function refundBasis(tx: LedgerTx, subOrderId: string): Promise<RefundBasis> {
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: subOrderId },
    include: { lines: { orderBy: { id: 'asc' } } },
  });
  const alreadyQty = await refundedUnits(tx, subOrderId);
  const earlier = await tx.paymentRefund.aggregate({
    where: { subOrderId, ...PARTIAL_REFUND },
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
  return {
    lines: sub.lines,
    alreadyQty,
    parcel: {
      shippingMinor: sub.shippingMinor,
      platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
      sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
      shippingTaxMinor: taxSplit.shippingTaxMinor,
      platformDiscountMinor: sub.platformDiscountMinor,
      pointsDiscountMinor: sub.pointsDiscountMinor,
      platformAlreadyMinor: earlier._sum.platformDiscountMinor ?? 0n,
      pointsAlreadyMinor: earlier._sum.pointsMinor ?? 0n,
    },
    inputs: (units) =>
      sub.lines
        .filter((l) => units.has(l.id))
        .map((l) => ({
          orderLineId: l.id,
          qty: units.get(l.id) ?? 0,
          alreadyQty: alreadyQty.get(l.id) ?? 0,
          lineQty: l.qty,
          lineTotalMinor: l.lineTotalMinor,
          platformDiscountMinor: l.platformDiscountMinor,
          sellerDiscountMinor: l.sellerDiscountMinor,
          itemTaxMinor: itemTax.get(l.id) ?? 0n,
          commissionMinor: commission.get(l.id) ?? 0n,
        })),
  };
}

/** Steps 2 and 3 of a return or box refund, for the request and for the sweeper. */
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
    ctx.logger.error({ ...call }, 'partial refund without captured payment');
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
      // RT4: the wallet part is not the card's.
      amountMinor: refund.amountMinor - refund.walletPartMinor,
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
      ...(await boxOfRefund(tx, refund.parcelId)),
    });
    return { status: 'failed', code: result.code };
  }

  await tx.paymentRefund.update({
    where: { id: refund.id },
    data: { status: 'succeeded', succeededAt: new Date(), providerRef: result.providerRef },
  });
  await applyPartialRefund(tx, locked, refund.id, actor);
  return { status: 'succeeded' };
}

/** The box of a box refund, for its events; nothing for a return refund. */
async function boxOfRefund(
  tx: LedgerTx,
  parcelId: string | null,
): Promise<{ parcelId?: string; boxNo?: number; boxCount?: number }> {
  if (parcelId === null) return {};
  const box = await tx.parcel.findUniqueOrThrow({
    where: { id: parcelId },
    select: { boxNo: true, subOrder: { select: { _count: { select: { parcels: true } } } } },
  });
  return { parcelId, boxNo: box.boxNo, boxCount: box.subOrder._count.parcels };
}

/** Rebuilds the amounts of a prepared partial refund from its stored lines and columns. */
/**
 * What a return refund takes from the seller, net of the commission it gives back (plan/50 SH-D8).
 */
export async function sellerTakenByRefund(tx: LedgerTx, refundId: string): Promise<bigint> {
  const a = await storedAmounts(tx, refundId);
  return returnSellerDebitMinor(a) - a.commissionBackMinor;
}

async function storedAmounts(tx: LedgerTx, refundId: string): Promise<ReturnRefundAmounts> {
  const refund = await tx.paymentRefund.findUniqueOrThrow({
    where: { id: refundId },
    include: {
      lines: true,
      returnRequest: {
        select: { reasonKind: true, lines: true },
      },
    },
  });
  const ret = refund.returnRequest;
  if (!ret && refund.reason !== BOX_REFUND_REASON && refund.reason !== DIGITAL_REFUND_REASON) {
    throw new PaymentError('INVALID_STATE', 'Refund is not a return, box or digital refund');
  }
  const sub = await tx.subOrder.findUniqueOrThrow({
    where: { id: refund.subOrderId },
    select: {
      shippingMinor: true,
      platformShippingDiscountMinor: true,
      sellerShippingDiscountMinor: true,
    },
  });
  const boxLines = refund.lines.map((l) => ({
    orderLineId: l.orderLineId,
    qty: l.qty,
    grossMinor: l.grossMinor,
    itemsMinor: l.itemsMinor,
    platformMinor: l.platformMinor,
    taxMinor: l.taxMinor,
    commissionMinor: l.commissionMinor,
    adminFeeMinor: 0n,
  }));
  const returnLines = (ret?.lines ?? [])
    .filter((l) => l.refundId === refund.id)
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
  const sellerFault = ret?.reasonKind !== 'changed_mind';
  return {
    lines: ret ? returnLines : boxLines,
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
 * The ledger, points and return status of a succeeded partial refund (RT-T9, RT-T11), in the
 * transaction that records the success. Before release everything goes through escrow; after
 * release the commission comes back to seller available, then the refund takes from available
 * up to its balance and the rest becomes `seller_receivable` (owed, plan/45).
 */
export async function applyPartialRefund(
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
  const box = await boxOfRefund(tx, refund.parcelId);
  const source = ret
    ? `return:${ret.returnNumber}`
    : refund.digital
      ? 'digital'
      : `box:${box.boxNo ?? ''}`;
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
    source,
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
  await postJournal(
    tx,
    returnRefundJournal(refund.id, source, a, sellerSide, {
      buyerAccountId: locked.buyerAccountId,
      minor: refund.walletPartMinor,
    }),
  );
  if (released) await refreshOwedSince(tx, sellerId, new Date());
  // RT4: the wallet part (all of it for COD) is on the wallet now.
  const walletEntryId = await creditWalletForRefund(
    tx,
    locked.buyerAccountId,
    refund.id,
    refund.walletPartMinor,
  );
  if (walletEntryId && ret) {
    await tx.returnRequest.update({ where: { id: ret.id }, data: { walletEntryId } });
  }

  // RT-T11: points in the same share as the returned items.
  await returnSpentPointsForRefund(tx, subOrderId, refund.id, Number(a.pointsMinor));
  // plan/51: digital units were in the buyer's hands, like returned items.
  if (ret || refund.digital) await reverseEarnedPointsForRefund(tx, subOrderId, refund.id);
  if (ret) {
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
  }
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_REFUNDED,
    type: 'payment_refunded',
    amountMinor: refund.amountMinor,
    refundId: refund.id,
    ...(ret ? { returnId: ret.id, returnNumber: ret.returnNumber } : {}),
    ...box,
    walletMinor: refund.walletPartMinor,
  });
}

/** What lost chargebacks of the parcel already took from escrow; more is left when a part was paid
 * from the wallet (RV-8). */
export async function escrowTakenByChargebacks(
  tx: LedgerTx,
  chargebackIds: readonly string[],
  sellerId: string,
): Promise<bigint> {
  const sums = await tx.ledgerEntry.aggregate({
    where: {
      account: { code: ledgerAccounts.escrow(sellerId).code },
      journal: {
        type: 'chargeback_lost',
        refType: 'chargeback',
        refId: { in: [...chargebackIds] },
      },
    },
    _sum: { debitMinor: true, creditMinor: true },
  });
  return (sums._sum.debitMinor ?? 0n) - (sums._sum.creditMinor ?? 0n);
}

/**
 * What return and box refunds of a part took from escrow (net of the commission they gave back to
 * escrow), so the release pays out only the rest (RT-T9, RT-D2 timing unchanged).
 */
export async function escrowTakenByReturns(
  tx: LedgerTx,
  subOrderId: string,
  sellerId: string,
): Promise<bigint> {
  const refunds = await tx.paymentRefund.findMany({
    where: { subOrderId, ...PARTIAL_REFUND, status: 'succeeded' },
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
