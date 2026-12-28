import { DomainEvent } from '@shopnetic/events';
import { cardFeeJournal, commissionJournal, saleJournal } from '../ledger/journals.js';
import type { LedgerTx } from '../ledger/ledger.js';
import type { OperationResult } from '../provider/provider.js';
import {
  backoffSeconds,
  callProvider,
  cardAuthorization,
  dbTimeIn,
  expireIfDue,
  inTransaction,
  lockParcel,
  postAll,
  recordResult,
  resolveProvider,
  saveResult,
} from './common.js';
import { releaseDigitalPart } from '../digital/release.js';
import { assertPartNotHeld } from './order-hold.js';
import { markPickedUp, unassignParcel } from './parcel.js';
import {
  CAPTURE_MAX_TRIES,
  PaymentError,
  SYSTEM_ACTOR,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

export interface CaptureCall {
  captureId: string;
  subOrderId: string;
  idempotencyKey: string;
}

/** Takes the money of one seller part. Only `requestPickup` may start it outside of tests. */
export async function requestCapture(
  ctx: PaymentContext,
  subOrderId: string,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const step1 = await inTransaction(ctx.prisma, (tx) => prepareCapture(tx, subOrderId));
  return 'outcome' in step1 ? step1.outcome : runCapture(ctx, step1.call, actor);
}

/**
 * `parcelId`: the box whose pickup this is; `saveCapture` marks it. For a carrier label it is the
 * carrier box, which `saveCapture` never marks (plan/50 SH-T38).
 */
export async function prepareCapture(
  tx: LedgerTx,
  subOrderId: string,
  parcelId: string | null = null,
): Promise<{ outcome: PaymentOutcome } | { call: CaptureCall }> {
  const locked = await lockParcel(tx, subOrderId);
  const authorization = cardAuthorization(locked);
  const existing = await tx.paymentCapture.findUnique({ where: { subOrderId } });

  if (existing?.status === 'succeeded') return { outcome: { status: 'succeeded' } };
  if (existing?.status === 'pending' || authorization.status === 'void_pending') {
    throw new PaymentError('PAYMENT_PENDING', 'Another payment operation is running');
  }
  if (locked.status === 'cancelled') {
    throw new PaymentError('INVALID_STATE', 'The parcel is cancelled');
  }
  assertPartNotHeld(locked);
  if (await expireIfDue(tx, authorization)) {
    await unassignParcel(tx, subOrderId);
    return { outcome: { status: 'failed', code: 'authorization_expired', final: true } };
  }
  if (authorization.status !== 'authorized') {
    throw new PaymentError('INVALID_STATE', `Authorization is ${authorization.status}`);
  }
  if (existing && existing.tryNo >= CAPTURE_MAX_TRIES) {
    throw new PaymentError('CAPTURE_LIMIT', `Declined ${CAPTURE_MAX_TRIES} times`);
  }
  // plan/47 RT4: the card holds the total less the wallet part.
  const cardMinor = locked.amounts.totalMinor - locked.walletPaidMinor;
  if (authorization.amountMinor !== cardMinor) {
    throw new PaymentError('AMOUNT_MISMATCH', 'Authorized amount is not the card part');
  }
  // Money that could not be posted afterwards must not be taken.
  saleJournal(locked.parcel, locked.amounts, locked.walletPaidMinor);
  commissionJournal(locked.parcel, locked.amounts, locked.commissionMinor);

  const tryNo = (existing?.tryNo ?? 0) + 1;
  const idempotencyKey = `capture:${subOrderId}:${tryNo}`;
  const data = {
    status: 'pending' as const,
    parcelId,
    authorizationId: authorization.id,
    amountMinor: cardMinor,
    currency: locked.currency,
    idempotencyKey,
    tryNo,
    attempts: 1,
    failureCode: null,
    nextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
  };
  const capture = await tx.paymentCapture.upsert({
    where: { subOrderId },
    create: { subOrderId, ...data },
    update: data,
  });
  return { call: { captureId: capture.id, subOrderId, idempotencyKey } };
}

/** Steps 2 and 3, for the request and for the sweeper. */
export async function runCapture(
  ctx: PaymentContext,
  call: CaptureCall,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<PaymentOutcome> {
  const capture = await ctx.prisma.paymentCapture.findUnique({
    where: { id: call.captureId },
    include: { authorization: { select: { providerRef: true, provider: true } } },
  });
  if (!capture?.authorization) {
    ctx.logger.error({ ...call }, 'capture without authorization');
    return { status: 'pending' };
  }
  const { providerRef, provider: authProvider } = capture.authorization;
  const result = await callProvider(ctx, { ...call }, () =>
    resolveProvider(ctx, authProvider).capture({
      providerRef,
      amountMinor: capture.amountMinor,
      currency: capture.currency,
      idempotencyKey: call.idempotencyKey,
    }),
  );
  if (!result) return { status: 'pending' };
  return saveResult(ctx, { ...call }, (tx) => saveCapture(tx, call, result, actor));
}

/** The only place where a capture result is written; the pickup is part of it. */
async function saveCapture(
  tx: LedgerTx,
  call: CaptureCall,
  result: OperationResult,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const locked = await lockParcel(tx, call.subOrderId);
  const authorization = cardAuthorization(locked);
  const capture = await tx.paymentCapture.findUniqueOrThrow({ where: { id: call.captureId } });

  if (capture.status !== 'pending' || capture.idempotencyKey !== call.idempotencyKey) {
    // Someone else already wrote this result.
    if (capture.status === 'failed') {
      return {
        status: 'failed',
        code: capture.failureCode ?? 'unknown',
        final: capture.tryNo >= CAPTURE_MAX_TRIES,
      };
    }
    return { status: capture.status };
  }

  if (result.status === 'failed') {
    await tx.paymentCapture.update({
      where: { id: capture.id },
      data: { status: 'failed', failureCode: result.code.slice(0, 64) },
    });
    await recordResult(tx, locked, actor, {
      name: DomainEvent.PAYMENT_CAPTURE_FAILED,
      type: 'payment_capture_failed',
      amountMinor: capture.amountMinor,
      code: result.code,
      tryNo: capture.tryNo,
    });
    const final = capture.tryNo >= CAPTURE_MAX_TRIES;
    // Owner decision 2026-11-25: it leaves the delivery lists and stays packed.
    if (final) await unassignParcel(tx, call.subOrderId);
    return { status: 'failed', code: result.code, final };
  }

  await tx.paymentCapture.update({
    where: { id: capture.id },
    data: {
      status: 'succeeded',
      succeededAt: new Date(),
      providerRef: result.providerRef,
      chargeRef: result.chargeRef ?? null,
      feeMinor: result.feeMinor ?? null,
    },
  });
  await tx.paymentAuthorization.update({
    where: { id: authorization.id },
    data: { status: 'captured' },
  });
  await postAll(tx, [
    saleJournal(locked.parcel, locked.amounts, locked.walletPaidMinor),
    commissionJournal(locked.parcel, locked.amounts, locked.commissionMinor),
    ...(result.feeMinor !== undefined && result.feeMinor !== null && result.feeMinor > 0n
      ? [cardFeeJournal(capture.id, result.feeMinor)]
      : []),
  ]);
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_CAPTURED,
    type: 'payment_captured',
    amountMinor: capture.amountMinor,
  });
  // plan/51 DG-T11: a digital part is released in the transaction that books its charge.
  if (await releaseDigitalPart(tx, call.subOrderId)) return { status: 'succeeded' };
  // Also when the settle job finishes it: the box is in the hands of the one it is assigned to. A
  // capture without a box was started before SH2, when a part had one. A carrier box leaves with
  // its carrier, never by a capture (plan/50 SH-T38): its label charged the card.
  const box = await tx.parcel.findFirst({
    where: {
      subOrderId: call.subOrderId,
      status: 'packed',
      way: 'own_staff',
      ...(capture.parcelId === null ? {} : { id: capture.parcelId }),
    },
    select: { id: true },
    orderBy: { boxNo: 'asc' },
  });
  if (box) await markPickedUp(tx, locked, box.id);
  return { status: 'succeeded' };
}
