import { Prisma, type PrismaClient, type SubOrderStatus } from '@shopnetic/db';
import type { DomainEvent } from '@shopnetic/events';
import type {
  OperationResult,
  PaymentProvider,
  PaymentProviderName,
} from '../provider/provider.js';
import { providerShippingTax, type ParcelAmounts } from '../ledger/amounts.js';
import type { JournalDraft, ParcelRef } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { isOrderHeld } from './order-hold.js';
import {
  PaymentError,
  PROVIDER_TIMEOUT_MS,
  type PaymentActor,
  type PaymentContext,
  type PaymentOutcome,
} from './types.js';

const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

export function inTransaction<T>(
  prisma: PrismaClient,
  work: (tx: LedgerTx) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(work, TX_OPTIONS);
}

export interface LockedParcel {
  orderId: string;
  status: SubOrderStatus;
  isCard: boolean;
  parcel: ParcelRef;
  amounts: ParcelAmounts;
  commissionMinor: bigint | null;
  currency: string;
  /** plan/47 RT4: the buyer, and the part of the total paid with the wallet. */
  buyerAccountId: string;
  walletPaidMinor: bigint;
  /**
   * plan/47 RT5 (RT-P9): a replacement parcel (priced 0). Nothing is paid for it: no hold,
   * capture, cash, sale, commission or escrow; every money step skips it.
   */
  isReplacement: boolean;
  /** plan/51: a digital part; its refunds are per unit (DG-T46) and end the access. */
  isDigital: boolean;
  /** plan/55 FR-T1: waits for the payment check; nothing may be charged, sent or released. */
  isHeld: boolean;
  authorization: {
    id: string;
    provider: PaymentProviderName;
    providerRef: string;
    amountMinor: bigint;
    status: string;
    authExpiresAt: Date | null;
    voidTryNo: number;
  } | null;
}

/**
 * Locks the sub-order, then its authorization, always in this order. Every payment operation of
 * one parcel waits here, so the checks that follow cannot be overtaken.
 */
export async function lockParcel(tx: LedgerTx, subOrderId: string): Promise<LockedParcel> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "payment"."authorization" WHERE "sub_order_id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  const sub = await tx.subOrder.findUnique({
    where: { id: subOrderId },
    include: {
      order: {
        select: {
          paymentMethodType: true,
          currency: true,
          accountId: true,
          heldAt: true,
          holdReleasedAt: true,
        },
      },
    },
  });
  if (!sub) throw new PaymentError('NOT_FOUND', `Sub-order ${subOrderId} not found`);
  const authorization = await tx.paymentAuthorization.findUnique({ where: { subOrderId } });
  return {
    orderId: sub.orderId,
    status: sub.status,
    isCard: sub.order.paymentMethodType === 'card',
    parcel: { subOrderId, sellerId: sub.sellerId },
    amounts: {
      itemsMinor: sub.itemsSubtotalMinor,
      platformDiscountMinor: sub.platformDiscountMinor,
      pointsDiscountMinor: sub.pointsDiscountMinor,
      sellerDiscountMinor: sub.sellerDiscountMinor,
      shippingMinor: sub.shippingMinor,
      platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
      sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
      taxMinor: sub.taxMinor,
      shippingTaxMinor: providerShippingTax(sub),
      totalMinor: sub.totalMinor,
    },
    commissionMinor: sub.commissionMinor,
    currency: sub.order.currency,
    buyerAccountId: sub.order.accountId,
    walletPaidMinor: sub.walletPaidMinor,
    isReplacement: sub.replacementOfReturnId !== null,
    isDigital: sub.kind === 'digital',
    isHeld: isOrderHeld(sub.order),
    authorization,
  };
}

/** Picks the provider that created the authorization (plan/44 SP-T5). */
export function resolveProvider(ctx: PaymentContext, name: PaymentProviderName): PaymentProvider {
  if (ctx.providers) {
    try {
      return ctx.providers.for(name);
    } catch (err: unknown) {
      throw new PaymentError(
        'INVALID_STATE',
        err instanceof Error ? err.message : `Payment provider ${name} is not configured`,
      );
    }
  }
  if (ctx.provider.name === name) return ctx.provider;
  throw new PaymentError('INVALID_STATE', `Payment provider ${name} is not configured`);
}

/** The card authorization of a locked parcel, or an error for COD and old orders. */
export function cardAuthorization(
  locked: LockedParcel,
): NonNullable<LockedParcel['authorization']> {
  if (!locked.isCard || !locked.authorization) {
    throw new PaymentError('INVALID_STATE', 'This parcel has no card payment');
  }
  return locked.authorization;
}

/** First retry after a minute, then 2, 5, 15 and every 60 minutes. */
const BACKOFF_SECONDS = [60, 120, 300, 900, 3600];

export function backoffSeconds(attempts: number): number {
  return BACKOFF_SECONDS[Math.min(Math.max(attempts, 1), BACKOFF_SECONDS.length) - 1] ?? 3600;
}

/** Database time, so the API and the workers agree. */
export async function dbTimeIn(tx: LedgerTx, seconds: number): Promise<Date> {
  const rows = await tx.$queryRaw<{ at: Date }[]>(
    Prisma.sql`SELECT now() + make_interval(secs => ${seconds}) AS at`,
  );
  const at = rows[0]?.at;
  if (!at) throw new Error('Database time not available');
  return at;
}

/**
 * True when the hold has run out; the authorization is then marked `expired` in this transaction.
 * Nothing else marks it, so an `authorized` one may be past its time.
 */
export async function expireIfDue(
  tx: LedgerTx,
  authorization: NonNullable<LockedParcel['authorization']>,
): Promise<boolean> {
  if (authorization.status === 'expired') return true;
  if (authorization.status !== 'authorized' || !authorization.authExpiresAt) return false;
  if (authorization.authExpiresAt > (await dbTimeIn(tx, 0))) return false;
  await tx.paymentAuthorization.update({
    where: { id: authorization.id },
    data: { status: 'expired' },
  });
  return true;
}

/** `null`: the outcome is unknown (error or timeout). Never treated as a refusal. */
export async function callProvider(
  ctx: PaymentContext,
  info: Record<string, unknown>,
  call: () => Promise<OperationResult>,
): Promise<OperationResult | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Payment provider timeout')),
          ctx.timeoutMs ?? PROVIDER_TIMEOUT_MS,
        );
      }),
    ]);
  } catch (err: unknown) {
    ctx.logger.warn(
      { ...info, err: err instanceof Error ? err.message : String(err) },
      'payment outcome unknown, will be repeated',
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Step 3. When it fails nothing is written and the operation stays pending for the sweeper. */
export async function saveResult(
  ctx: PaymentContext,
  info: Record<string, unknown>,
  save: (tx: LedgerTx) => Promise<PaymentOutcome>,
): Promise<PaymentOutcome> {
  try {
    return await inTransaction(ctx.prisma, save);
  } catch (err: unknown) {
    ctx.logger.error(
      { ...info, err: err instanceof Error ? err.message : String(err) },
      'payment result could not be saved, stays pending',
    );
    return { status: 'pending' };
  }
}

export async function postAll(tx: LedgerTx, drafts: (JournalDraft | null)[]): Promise<void> {
  for (const draft of drafts) {
    if (draft) await postJournal(tx, draft);
  }
}

/** Order event, outbox and audit of one result. No provider reference leaves the payment tables. */
export async function recordResult(
  tx: LedgerTx,
  locked: LockedParcel,
  actor: PaymentActor,
  event: {
    name: DomainEvent;
    type: string;
    amountMinor?: bigint;
    code?: string;
    tryNo?: number;
    refundId?: string;
    /** plan/47 RT3: set on return refunds. */
    returnId?: string;
    returnNumber?: string;
    /** plan/47 RT4: the part of a refund that went to the buyer's wallet. */
    walletMinor?: bigint;
    /** plan/50 SH3: set on the refund of one box. */
    parcelId?: string;
    boxNo?: number;
    boxCount?: number;
  },
): Promise<void> {
  const payload = {
    ...(event.amountMinor !== undefined ? { amountMinor: Number(event.amountMinor) } : {}),
    ...(event.code !== undefined ? { code: event.code } : {}),
    ...(event.tryNo !== undefined ? { tryNo: event.tryNo } : {}),
    ...(event.refundId !== undefined ? { refundId: event.refundId } : {}),
    ...(event.returnId !== undefined ? { returnId: event.returnId } : {}),
    ...(event.returnNumber !== undefined ? { returnNumber: event.returnNumber } : {}),
    ...(event.walletMinor ? { walletMinor: Number(event.walletMinor) } : {}),
    ...(event.parcelId !== undefined ? { parcelId: event.parcelId } : {}),
    ...(event.boxNo !== undefined ? { boxNo: event.boxNo } : {}),
    ...(event.boxCount !== undefined ? { boxCount: event.boxCount } : {}),
  };
  const { subOrderId } = locked.parcel;
  await tx.orderEvent.create({
    data: {
      orderId: locked.orderId,
      subOrderId,
      type: event.type,
      payload,
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: subOrderId,
      eventType: event.name,
      payload: { orderId: locked.orderId, subOrderId, ...payload },
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: `orders.${event.type}`,
      targetType: 'sub_order',
      targetId: subOrderId,
      after: payload,
    },
  });
}
