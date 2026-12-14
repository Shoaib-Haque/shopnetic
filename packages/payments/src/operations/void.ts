import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import { releaseParcelWallet } from '../wallet/wallet.js';
import { failReplacementParcel } from './return-replacement.js';
import { runReturnRefund } from './return-refund.js';
import type { OperationResult, PaymentProviderName } from '../provider/provider.js';
import {
  backoffSeconds,
  callProvider,
  cardAuthorization,
  dbTimeIn,
  expireIfDue,
  inTransaction,
  lockParcel,
  recordResult,
  resolveProvider,
  saveResult,
} from './common.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

export interface VoidCall {
  authorizationId: string;
  subOrderId: string;
  tryNo: number;
  providerRef: string;
  provider?: PaymentProviderName;
}

function voidKey(call: VoidCall): string {
  return `void:${call.authorizationId}:${call.tryNo}`;
}

/** Gives the hold back (called when a parcel is cancelled before pickup, OL-3). No ledger entry. */
export async function requestVoid(
  ctx: PaymentContext,
  subOrderId: string,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const step1 = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockParcel(tx, subOrderId);
    // plan/47 RT4: the reserved wallet part goes back with the cancellation (as in beginVoid).
    await releaseParcelWallet(tx, {
      subOrderId,
      buyerAccountId: locked.buyerAccountId,
      walletPaidMinor: locked.walletPaidMinor,
    });
    // plan/47 RT5: a replacement parcel has no hold; its return is refunded instead.
    if (locked.isReplacement) {
      const refund = await failReplacementParcel(tx, subOrderId, 'cancelled');
      return { outcome: { status: 'succeeded' } as const, refund };
    }
    const walletOnly =
      locked.isCard &&
      !locked.authorization &&
      locked.walletPaidMinor === locked.amounts.totalMinor;
    if (walletOnly) return { outcome: { status: 'succeeded' } as const };
    return prepare(tx, subOrderId);
  });
  if ('outcome' in step1) {
    if ('refund' in step1 && step1.refund) await runReturnRefund(ctx, step1.refund, actor);
    return step1.outcome;
  }
  return runVoid(ctx, step1.call, actor);
}

/**
 * Step 1 inside the caller's transaction, for a cancellation: the parcel is cancelled and the hold
 * marked `void_pending` together. After the commit call `finishVoid`; if that never happens the
 * sweeper does it. `null`: there is no hold to give back (COD, already voided, run out, wallet only).
 * The parcel's reserved wallet money goes back here too.
 */
export async function beginVoid(tx: LedgerTx, subOrderId: string): Promise<VoidCall | null> {
  const locked = await lockParcel(tx, subOrderId);
  // plan/47 RT4: the wallet part reserved at placement goes back to the wallet.
  await releaseParcelWallet(tx, {
    subOrderId,
    buyerAccountId: locked.buyerAccountId,
    walletPaidMinor: locked.walletPaidMinor,
  });
  // plan/47 RT5: a cancelled replacement parcel has no hold; its return is refunded instead (the
  // card part after the commit by the settle sweeper, the wallet part at once).
  if (locked.isReplacement) {
    await failReplacementParcel(tx, subOrderId, 'cancelled');
    return null;
  }
  if (!locked.isCard || !locked.authorization) return null;
  const step1 = await prepare(tx, subOrderId);
  return 'call' in step1 ? step1.call : null;
}

async function prepare(
  tx: LedgerTx,
  subOrderId: string,
): Promise<{ outcome: PaymentOutcome } | { call: VoidCall }> {
  const locked = await lockParcel(tx, subOrderId);
  const authorization = cardAuthorization(locked);
  const capture = await tx.paymentCapture.findUnique({ where: { subOrderId } });

  if (authorization.status === 'voided' || authorization.status === 'expired') {
    return { outcome: { status: 'succeeded' } };
  }
  if (capture?.status === 'pending' || authorization.status === 'void_pending') {
    throw new PaymentError('PAYMENT_PENDING', 'Another payment operation is running');
  }
  // An expired hold is already free; a provider would refuse to void it.
  if (await expireIfDue(tx, authorization)) return { outcome: { status: 'succeeded' } };
  if (capture?.status === 'succeeded' || authorization.status !== 'authorized') {
    throw new PaymentError('INVALID_STATE', `Authorization is ${authorization.status}`);
  }

  const tryNo = authorization.voidTryNo + 1;
  await tx.paymentAuthorization.update({
    where: { id: authorization.id },
    data: {
      status: 'void_pending',
      voidTryNo: tryNo,
      voidAttempts: 1,
      voidNextAttemptAt: await dbTimeIn(tx, backoffSeconds(1)),
    },
  });
  return {
    call: {
      authorizationId: authorization.id,
      subOrderId,
      tryNo,
      providerRef: authorization.providerRef,
      provider: authorization.provider,
    },
  };
}

/** Steps 2 and 3, for the request and for the sweeper. */
export async function runVoid(
  ctx: PaymentContext,
  call: VoidCall,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<PaymentOutcome> {
  const info = { authorizationId: call.authorizationId, subOrderId: call.subOrderId };
  const result = await callProvider(ctx, info, () =>
    resolveProvider(ctx, call.provider ?? ctx.provider.name).void({
      providerRef: call.providerRef,
      idempotencyKey: voidKey(call),
    }),
  );
  if (!result) return { status: 'pending' };
  return saveResult(ctx, info, (tx) => saveVoid(ctx, tx, call, result, actor));
}

/** The only place where a void result is written. A refusal never un-cancels a parcel. */
async function saveVoid(
  ctx: PaymentContext,
  tx: LedgerTx,
  call: VoidCall,
  result: OperationResult,
  actor: PaymentActor,
): Promise<PaymentOutcome> {
  const locked = await lockParcel(tx, call.subOrderId);
  const authorization = cardAuthorization(locked);

  if (authorization.status !== 'void_pending' || authorization.voidTryNo !== call.tryNo) {
    if (authorization.status === 'voided') return { status: 'succeeded' };
    if (authorization.status === 'void_pending') return { status: 'pending' };
    return { status: 'failed', code: 'void_refused' };
  }

  if (result.status === 'failed') {
    // Never shown as voided: the hold is still there.
    await tx.paymentAuthorization.update({
      where: { id: authorization.id },
      data: { status: 'authorized', voidNextAttemptAt: null },
    });
    await recordResult(tx, locked, actor, {
      name: DomainEvent.PAYMENT_VOID_FAILED,
      type: 'payment_void_failed',
      code: result.code,
    });
    ctx.logger.error(
      { subOrderId: call.subOrderId, code: result.code },
      'payment void refused by the provider',
    );
    return { status: 'failed', code: result.code };
  }

  await tx.paymentAuthorization.update({
    where: { id: authorization.id },
    data: { status: 'voided', voidNextAttemptAt: null },
  });
  await recordResult(tx, locked, actor, {
    name: DomainEvent.PAYMENT_VOIDED,
    type: 'payment_voided',
    amountMinor: authorization.amountMinor,
  });
  return { status: 'succeeded' };
}
