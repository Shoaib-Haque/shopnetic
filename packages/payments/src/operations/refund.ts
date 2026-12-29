import { DomainEvent } from '@shopnetic/events';
import { refundAmounts, type RefundKind } from '../ledger/amounts.js';
import { commissionReversalJournal, refundJournal } from '../ledger/journals.js';
import type { LedgerTx } from '../ledger/ledger.js';
import { returnSpentPoints, reverseEarnedPoints } from '../points/points.js';
import { creditWalletForRefund, releaseParcelWallet, walletShareUpTo } from '../wallet/wallet.js';
import type { OperationResult } from '../provider/provider.js';
import {
  backoffSeconds,
  callProvider,
  cardAuthorization,
  dbTimeIn,
  inTransaction,
  lockParcel,
  type LockedParcel,
  postAll,
  recordResult,
  resolveProvider,
  saveResult,
} from './common.js';
import { beginRestRefund } from './box-refund.js';
import { beginDigitalRestRefund, endDigitalAccessForRefund } from '../digital/refund.js';
import {
  BOX_REFUND_REASON,
  DIGITAL_REFUND_REASON,
  PARTIAL_REFUND,
  WHOLE_PART_REFUND,
} from './partial-refund.js';
import { RETURN_REFUND_REASON, runReturnRefund } from './return-refund.js';
import { failReplacementParcel } from './return-replacement.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type OnRefundTry,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

export interface RefundCall {
  refundId: string;
  subOrderId: string;
  idempotencyKey: string;
}

/**
 * Pays a captured parcel back (called when it goes back to the seller, OL-4). One per parcel in
 * this phase. A refund that was refused for good stays `failed` until someone asks again.
 */
export async function requestRefund(
  ctx: PaymentContext,
  subOrderId: string,
  kind: RefundKind,
  actor: PaymentActor,
  onNewTry?: OnRefundTry,
): Promise<PaymentOutcome> {
  const step1 = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockParcel(tx, subOrderId);
    // plan/47 RT5: a replacement parcel was never paid; its return is refunded instead.
    if (locked.isReplacement) {
      const refund = await failReplacementParcel(tx, subOrderId, 'not_delivered');
      return { outcome: { status: 'succeeded' } as const, refund };
    }
    // plan/51 DG-T16: a digital part ends its access and may have had units refunded before.
    if (locked.isDigital) {
      const call = await beginRefund(tx, subOrderId, kind);
      if (call) await onNewTry?.(tx);
      return call ? { call } : { outcome: { status: 'succeeded' } as const };
    }
    const started = await prepare(tx, subOrderId, kind);
    if ('call' in started) await onNewTry?.(tx);
    return started;
  });
  if ('outcome' in step1) {
    if ('refund' in step1 && step1.refund) await runReturnRefund(ctx, step1.refund, actor);
    return step1.outcome;
  }
  return runRefund(ctx, step1.call, actor);
}

/**
 * Step 1 inside the caller's transaction: the parcel goes back and the refund is written together.
 * After the commit call `runRefund`; if that never happens the sweeper does it. `null`: nothing to
 * pay back (COD, already refunded).
 */
export async function beginRefund(
  tx: LedgerTx,
  subOrderId: string,
  kind: RefundKind,
): Promise<RefundCall | null> {
  const locked = await lockParcel(tx, subOrderId);
  // plan/47 RT5: a replacement parcel was never paid; its return is refunded instead (the card
  // part after the commit by the settle sweeper, the wallet part at once).
  if (locked.isReplacement) {
    await failReplacementParcel(tx, subOrderId, 'not_delivered');
    return null;
  }
  if (!locked.isCard) {
    // plan/47 RT4: cash was never taken (refused at the door); the reserved wallet part goes back.
    await releaseParcelWallet(tx, {
      subOrderId,
      buyerAccountId: locked.buyerAccountId,
      walletPaidMinor: locked.walletPaidMinor,
    });
    return null;
  }
  // plan/50 SH3: a box was refunded before, so only what is left can be.
  // plan/51 DG-T16: a refund of a digital part ends its access; after a refund of some units
  // only the rest is paid back.
  if (locked.isDigital) {
    await endDigitalAccessForRefund(tx, subOrderId, SYSTEM_ACTOR);
    const unitRefunds = await tx.paymentRefund.count({ where: { subOrderId, digital: true } });
    if (unitRefunds > 0) return beginDigitalRestRefund(tx, locked, kind);
  }
  const boxRefunds = await tx.paymentRefund.count({
    where: { subOrderId, parcelId: { not: null } },
  });
  if (boxRefunds > 0) return beginRestRefund(tx, locked, kind);
  const step1 = await prepare(tx, subOrderId, kind);
  return 'call' in step1 ? step1.call : null;
}

async function prepare(
  tx: LedgerTx,
  subOrderId: string,
  kind: RefundKind,
): Promise<{ outcome: PaymentOutcome } | { call: RefundCall }> {
  const locked = await lockParcel(tx, subOrderId);
  // plan/47 RT4: a card parcel paid wholly with the wallet has no hold and no capture.
  const walletOnly =
    locked.walletPaidMinor > 0n && locked.walletPaidMinor === locked.amounts.totalMinor;
  const authorization = walletOnly ? null : cardAuthorization(locked);
  const capture = await tx.paymentCapture.findUnique({ where: { subOrderId } });
  const existing = await tx.paymentRefund.findFirst({
    where: { subOrderId, ...WHOLE_PART_REFUND },
  });
  // plan/47 RT3: after a return or box refund the part can no longer be refunded whole.
  const partialRefunds = await tx.paymentRefund.count({
    where: { subOrderId, ...PARTIAL_REFUND, status: { in: ['succeeded', 'pending'] } },
  });
  if (partialRefunds > 0) {
    throw new PaymentError('INVALID_STATE', 'Part of the parcel was refunded before');
  }

  if (capture?.status === 'pending' || existing?.status === 'pending') {
    throw new PaymentError('PAYMENT_PENDING', 'Another payment operation is running');
  }
  if (existing?.status === 'succeeded') {
    if (existing.reason !== kind) {
      throw new PaymentError('INVALID_STATE', 'The parcel was refunded in another way');
    }
    return { outcome: { status: 'succeeded' } };
  }
  const paid = walletOnly
    ? (await tx.ledgerJournal.count({
        where: { type: 'sale', refType: 'sub_order', refId: subOrderId },
      })) > 0
    : capture?.status === 'succeeded';
  if (!paid) {
    throw new PaymentError('INVALID_STATE', 'Nothing was captured for this parcel');
  }
  const released = await tx.ledgerJournal.count({
    where: { type: 'release', refType: 'sub_order', refId: subOrderId },
  });
  if (released > 0) {
    throw new PaymentError('INVALID_STATE', 'The money was already released to the seller');
  }
  const { totalMinor } = refundAmounts(locked.amounts, kind);
  // RT-P5: back the way it came, pro rata; a full refund gives the whole wallet part back.
  const walletPartMinor = walletShareUpTo(
    totalMinor,
    locked.walletPaidMinor,
    locked.amounts.totalMinor,
  );
  if (totalMinor - walletPartMinor > (capture?.status === 'succeeded' ? capture.amountMinor : 0n)) {
    throw new PaymentError('AMOUNT_MISMATCH', 'Refund is more than the captured amount');
  }
  commissionReversalJournal(locked.parcel, locked.amounts, locked.commissionMinor);

  const tryNo = (existing?.tryNo ?? 0) + 1;
  const idempotencyKey = `refund:${subOrderId}:${tryNo}`;
  const data = {
    status: 'pending' as const,
    authorizationId: authorization?.id ?? null,
    amountMinor: totalMinor,
    walletPartMinor,
    currency: locked.currency,
    reason: kind,
    idempotencyKey,
    tryNo,
    attempts: 1,
    failureCode: null,
    nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
  };
  const refund = existing
    ? await tx.paymentRefund.update({ where: { id: existing.id }, data })
    : await tx.paymentRefund.create({ data: { subOrderId, ...data } });
  const call = { refundId: refund.id, subOrderId, idempotencyKey };
  // Nothing goes to the card: the wallet part is paid back now.
  if (totalMinor === walletPartMinor) {
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'succeeded', succeededAt: new Date() },
    });
    await applySucceeded(tx, locked, refund.id, SYSTEM_ACTOR);
    return { outcome: { status: 'succeeded' } };
  }
  return { call };
}

/** Steps 2 and 3, for the request and for the sweeper. */
export async function runRefund(
  ctx: PaymentContext,
  call: RefundCall,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<PaymentOutcome> {
  const refund = await ctx.prisma.paymentRefund.findUnique({ where: { id: call.refundId } });
  // Return and box refunds have their own steps; the settle sweeper comes through here.
  if (
    refund?.reason === RETURN_REFUND_REASON ||
    refund?.reason === BOX_REFUND_REASON ||
    refund?.reason === DIGITAL_REFUND_REASON
  ) {
    return runReturnRefund(ctx, call, actor);
  }
  const capture = await ctx.prisma.paymentCapture.findUnique({
    where: { subOrderId: call.subOrderId },
    include: { authorization: { select: { provider: true } } },
  });
  const providerRef = capture?.chargeRef ?? capture?.providerRef;
  if (!refund || !providerRef) {
    ctx.logger.error({ ...call }, 'refund without captured payment');
    return { status: 'pending' };
  }
  const authProvider = capture?.authorization?.provider ?? ctx.provider.name;
  const result = await callProvider(ctx, { ...call }, () =>
    resolveProvider(ctx, authProvider).refund({
      providerRef,
      // plan/47 RT4: the wallet part is not the card's.
      amountMinor: refund.amountMinor - refund.walletPartMinor,
      currency: refund.currency,
      idempotencyKey: call.idempotencyKey,
    }),
  );
  if (!result) return { status: 'pending' };
  return saveResult(ctx, { ...call }, (tx) => saveRefund(ctx, tx, call, result, actor));
}

function refundKind(reason: string | null): RefundKind {
  if (reason === 'full' || reason === 'buyer_refused') return reason;
  throw new PaymentError('INVALID_STATE', `Unknown refund kind ${reason}`);
}

/** The only place where a refund result is written; the parcel status is not part of it. */
async function saveRefund(
  ctx: PaymentContext,
  tx: LedgerTx,
  call: RefundCall,
  result: OperationResult,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const locked = await lockParcel(tx, call.subOrderId);
  const refund = await tx.paymentRefund.findUniqueOrThrow({ where: { id: call.refundId } });

  if (refund.status !== 'pending' || refund.idempotencyKey !== call.idempotencyKey) {
    if (refund.status === 'failed') {
      return { status: 'failed', code: refund.failureCode ?? 'unknown' };
    }
    return { status: refund.status };
  }

  if (result.status === 'failed') {
    await tx.paymentRefund.update({
      where: { id: refund.id },
      data: { status: 'failed', failureCode: result.code.slice(0, 64) },
    });
    await recordResult(tx, locked, actor, {
      name: DomainEvent.PAYMENT_REFUND_FAILED,
      type: 'payment_refund_failed',
      amountMinor: refund.amountMinor,
      code: result.code,
    });
    ctx.logger.error(
      { subOrderId: call.subOrderId, code: result.code },
      'payment refund refused by the provider, needs an admin',
    );
    return { status: 'failed', code: result.code };
  }

  await tx.paymentRefund.update({
    where: { id: refund.id },
    data: { status: 'succeeded', succeededAt: new Date(), providerRef: result.providerRef },
  });
  await applySucceeded(tx, locked, refund.id, actor);
  return { status: 'succeeded' };
}

/** Money of a succeeded whole-parcel refund: journals, wallet part, points, event. */
async function applySucceeded(
  tx: LedgerTx,
  locked: LockedParcel,
  refundId: string,
  actor: PaymentActor,
): Promise<void> {
  const refund = await tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId } });
  const wallet = { buyerAccountId: locked.buyerAccountId, minor: refund.walletPartMinor };
  await postAll(tx, [
    refundJournal(locked.parcel, locked.amounts, refundKind(refund.reason), wallet),
    commissionReversalJournal(locked.parcel, locked.amounts, locked.commissionMinor),
  ]);
  await creditWalletForRefund(tx, locked.buyerAccountId, refund.id, refund.walletPartMinor);
  // CP-D49 and CP-D48: points used on the parcel come back, points it earned go.
  await returnSpentPoints(tx, locked.parcel.subOrderId);
  await reverseEarnedPoints(tx, locked.parcel.subOrderId);
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_REFUNDED,
    type: 'payment_refunded',
    amountMinor: refund.amountMinor,
    refundId: refund.id,
    walletMinor: refund.walletPartMinor,
  });
}
