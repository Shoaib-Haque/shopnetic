import { OPEN_LABEL_STATUSES } from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { carrierReturnLossJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { dbTimeIn, inTransaction } from '../operations/common.js';
import { sellerTakenByRefund } from '../operations/return-refund.js';
import { PaymentError, type PaymentActor } from '../operations/types.js';
import {
  buyStoredLabel,
  carrierOf,
  fallbackRateSchema,
  lockReturnLabels,
  outcomeOf,
  PENDING_RETRY_SECONDS,
  quoteBox,
  sendLabelVoid,
  type LabelContext,
  type LabelOutcome,
} from './labels.js';
import type { BoxSize } from './types.js';

/**
 * Seller and admin actions on carrier returns (plan/50 section 4.5c): the send-back label
 * (SH-T73), "Switch to own staff" (SH-T77) and a return lost by the carrier (SH-T82, SH-D8).
 */

function isOpenReturnLabelConflict(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? {}).includes('return')
  );
}

/**
 * SH-T73: the seller's label for sending rejected items back to the buyer, from the seller's
 * default warehouse, in the size the seller packed. Paid by Shopnetic at once (a normal label,
 * voidable; booked when bought). Asking again goes on with the open label.
 */
export async function requestSendBackLabel(
  ctx: LabelContext,
  returnId: string,
  size: BoxSize,
  actor: PaymentActor,
): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  const ret = await ctx.prisma.returnRequest.findUnique({
    where: { id: returnId },
    select: { subOrderId: true, sellerId: true, status: true, way: true, sendBackPickedUpAt: true },
  });
  if (!ret) throw new PaymentError('NOT_FOUND', `Return ${returnId} not found`);
  if (ret.way !== 'carrier') throw new PaymentError('INVALID_STATE', 'The return is own staff');
  if (ret.status !== 'sending_back' || ret.sendBackPickedUpAt !== null) {
    throw new PaymentError('INVALID_STATE', `The return is ${ret.status}; nothing to send back`);
  }
  const open = await ctx.prisma.shippingLabel.findFirst({
    where: { returnId, kind: 'send_back', status: { in: [...OPEN_LABEL_STATUSES] } },
  });
  if (open?.status === 'bought') return outcomeOf(open);
  if (open) throw new PaymentError('LABEL_PENDING', 'The send-back label is being bought');

  const quoted = await quoteBox(
    ctx,
    carrier,
    { id: returnId, subOrderId: ret.subOrderId, warehouseId: null },
    size,
  );
  const settings = await ctx.prisma.platformShipping.findUnique({
    where: { id: 1 },
    select: { labelMaxMinor: true },
  });
  const maxMinor = settings?.labelMaxMinor ?? 5000n;
  const base = {
    kind: 'send_back' as const,
    returnId,
    subOrderId: ret.subOrderId,
    sellerId: ret.sellerId,
    provider: carrier.name,
    shipmentRef: quoted.shipmentRef,
    rateRef: quoted.chosen.rateRef,
    carrier: quoted.chosen.carrier.slice(0, 40),
    service: quoted.chosen.service.slice(0, 80),
    estDays: quoted.chosen.estDays,
    costMinor: quoted.chosen.amountMinor,
    weightG: size.weightG,
    lengthMm: size.lengthMm,
    widthMm: size.widthMm,
    heightMm: size.heightMm,
    createdBy: actor.accountId,
  };
  if (quoted.chosen.amountMinor > maxMinor) {
    // Nothing is bought; the label is on the admin list (SH-T43).
    await inTransaction(ctx.prisma, async (tx) => {
      await lockReturnLabels(tx, returnId);
      await tx.shippingLabel.create({
        data: { ...base, status: 'failed', failureCode: 'too_expensive', failedAt: new Date() },
      });
    });
    throw new PaymentError('LABEL_TOO_EXPENSIVE', 'The label costs more than the limit');
  }
  let labelId: string;
  try {
    labelId = await inTransaction(ctx.prisma, async (tx) => {
      await lockReturnLabels(tx, returnId);
      const fresh = await tx.returnRequest.findUniqueOrThrow({
        where: { id: returnId },
        select: { status: true, way: true, sendBackPickedUpAt: true },
      });
      if (
        fresh.way !== 'carrier' ||
        fresh.status !== 'sending_back' ||
        fresh.sendBackPickedUpAt !== null
      ) {
        throw new PaymentError('INVALID_STATE', `The return is ${fresh.status}`);
      }
      const label = await tx.shippingLabel.create({
        data: {
          ...base,
          status: 'pending',
          fallbackRates: fallbackRateSchema.write(
            quoted.fallbacks.filter((r) => r.amountMinor <= maxMinor),
          ),
          nextTryAt: await dbTimeIn(tx, PENDING_RETRY_SECONDS),
        },
      });
      return label.id;
    });
  } catch (err: unknown) {
    if (isOpenReturnLabelConflict(err)) {
      throw new PaymentError('LABEL_PENDING', 'The send-back label is being bought');
    }
    throw err;
  }
  return buyStoredLabel(ctx, labelId, actor);
}

/** SH-T73: the seller voids a send-back label the carrier has not scanned, to get another one. */
export async function requestSendBackVoid(
  ctx: LabelContext,
  returnId: string,
  actor: PaymentActor,
): Promise<LabelOutcome> {
  carrierOf(ctx);
  const labelId = await inTransaction(ctx.prisma, async (tx) => {
    await lockReturnLabels(tx, returnId);
    const label = await tx.shippingLabel.findFirst({
      where: { returnId, kind: 'send_back', status: 'bought' },
    });
    if (!label) throw new PaymentError('NOT_FOUND', 'The return has no bought send-back label');
    if (label.firstScanAt !== null) {
      throw new PaymentError('LABEL_ALREADY_SCANNED', 'The carrier has scanned the label');
    }
    await tx.shippingLabel.update({
      where: { id: label.id },
      data: { status: 'void_pending', voidRequestedAt: new Date(), nextTryAt: null },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'shipping.label_void_requested',
        targetType: 'label',
        targetId: label.id,
        before: { status: 'bought', kind: 'send_back' },
        after: { status: 'void_pending' },
      },
    });
    return label.id;
  });
  await sendLabelVoid(ctx, labelId);
  return outcomeOf(await ctx.prisma.shippingLabel.findUniqueOrThrow({ where: { id: labelId } }));
}

/**
 * SH-T77 admin "Switch to own staff": a carrier return waiting for the drop-off, or a carrier
 * send-back not yet scanned, goes to the delivery pool. An unused return label is left alone
 * (paid only when used); a bought send-back label is voided; one being bought must finish first.
 * `returnCodeHash` is the encrypted buyer code for the driver (a return waiting for pickup only).
 * The caller writes the audit row.
 */
export async function switchReturnToOwnStaff(
  tx: LedgerTx,
  returnId: string,
  actor: PaymentActor,
  note: string,
  returnCodeHash: string,
): Promise<'approved' | 'sending_back'> {
  await lockReturnLabels(tx, returnId);
  const ret = await tx.returnRequest.findUnique({
    where: { id: returnId },
    select: { status: true, way: true, sendBackPickedUpAt: true },
  });
  if (!ret) throw new PaymentError('NOT_FOUND', `Return ${returnId} not found`);
  if (ret.way !== 'carrier') throw new PaymentError('INVALID_STATE', 'The return is own staff');
  const leg =
    ret.status === 'approved'
      ? 'return'
      : ret.status === 'sending_back' && ret.sendBackPickedUpAt === null
        ? 'send_back'
        : null;
  if (!leg) throw new PaymentError('INVALID_STATE', `The return is ${ret.status}`);
  const labels = await tx.shippingLabel.findMany({ where: { returnId, kind: leg } });
  if (labels.some((l) => l.firstScanAt !== null)) {
    throw new PaymentError('LABEL_ALREADY_SCANNED', 'The carrier has scanned the label');
  }
  if (labels.some((l) => l.status === 'buying')) {
    throw new PaymentError('LABEL_PENDING', 'A label is being bought; try again in a minute');
  }
  const now = new Date();
  for (const l of labels) {
    if (l.status === 'pending') {
      await tx.shippingLabel.update({
        where: { id: l.id },
        data: { status: 'failed', failureCode: 'cancelled', failedAt: now, nextTryAt: null },
      });
    } else if (l.status === 'bought' && leg === 'send_back') {
      await tx.shippingLabel.update({
        where: { id: l.id },
        data: { status: 'void_pending', voidRequestedAt: now, nextTryAt: null },
      });
    }
  }
  await tx.returnRequest.update({
    where: { id: returnId },
    data: {
      way: 'own_staff',
      ...(leg === 'return' ? { returnCodeHash } : {}),
    },
  });
  await tx.returnEvent.create({
    data: {
      returnId,
      type: 'return.way_changed',
      payload: { way: 'own_staff', note },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  return leg === 'return' ? 'approved' : 'sending_back';
}

/**
 * SH-D8, before the lost return is settled: refunded with seller-fault rules and no pickup fee
 * (nobody pays for a pickup the carrier lost); always a refund, never a replacement.
 */
export async function prepareLostCarrierReturn(tx: LedgerTx, returnId: string): Promise<void> {
  await tx.returnRequest.update({
    where: { id: returnId },
    data: {
      reasonKind: 'seller_fault',
      pickupFeeMinor: 0n,
      pickupFeePayer: null,
      resolution: 'refund',
    },
  });
}

/**
 * SH-D8, after the lost return is settled (its refund prepared): Shopnetic pays the seller what the
 * refund takes from them (`carrier_loss` to seller available). Once per return. Returns the amount.
 */
export async function compensateLostCarrierReturn(tx: LedgerTx, returnId: string): Promise<bigint> {
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    select: { sellerId: true, returnNumber: true, refundId: true },
  });
  if (!ret.refundId) return 0n;
  const done = await tx.ledgerJournal.count({
    where: { type: 'carrier_loss', refType: 'return_request', refId: returnId },
  });
  if (done > 0) return 0n;
  const taken = await sellerTakenByRefund(tx, ret.refundId);
  if (taken <= 0n) return 0n;
  await postJournal(
    tx,
    carrierReturnLossJournal(
      returnId,
      ret.sellerId,
      taken,
      `Carrier lost return ${ret.returnNumber}`,
    ),
  );
  return taken;
}
