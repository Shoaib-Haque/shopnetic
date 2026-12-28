import {
  addressViewSchema,
  OPEN_LABEL_STATUSES,
  warehouseAddressSchema,
  type LabelFailureCode,
  type LabelStatus,
} from '@shopnetic/contracts';
import { Prisma, type ShippingLabel } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { z } from 'zod';
import { boxOfPart, moveBoxes, unpackBox } from '../boxes/boxes.js';
import {
  carrierAdjustmentJournal,
  carrierBillPaidJournal,
  carrierLabelJournal,
  carrierLabelVoidJournal,
  LABEL_REF,
} from '../ledger/journals.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import { accountBalance, postJournal, type LedgerTx } from '../ledger/ledger.js';
import { prepareCapture, runCapture } from '../operations/capture.js';
import { dbTimeIn, inTransaction, lockParcel, type LockedParcel } from '../operations/common.js';
import { assertPartNotHeld } from '../operations/order-hold.js';
import { syncOrderStatus } from '../operations/parcel.js';
import { partPaymentOf, payWalletOnly } from '../operations/part-payment.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type PaymentActor,
  type PaymentContext,
} from '../operations/types.js';
import type { CarrierSender } from './config.js';
import { chooseRate } from './rates.js';
import type {
  BoughtLabel,
  BoxSize,
  CarrierAddress,
  CarrierProvider,
  CarrierRate,
  CarrierResult,
} from './types.js';

/**
 * Carrier labels (plan/50 section 4.5a). "Get label" in the order of SH-T37: (1) quote without a
 * lock or money; (2) lock the seller part, check again, write the label `pending`, start the
 * capture, commit; (3) capture; (4) `buying`, buy the stored rate; (5) save the label, box `packed`,
 * ledger, event; the file is copied after the commit. No network call inside a transaction. Locks:
 * seller part, then its labels, then the authorization. The label job (`apps/workers`) goes on
 * with every step that was left open.
 */

/** Private storage for label files (SH-T44); the API and the workers each give their own. */
export interface LabelFileStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface LabelContext extends PaymentContext {
  /** `null`: `CARRIER_PROVIDER=none` (SH-T32). */
  carrier: CarrierProvider | null;
  sender: CarrierSender | null;
  files: LabelFileStore;
}

export interface LabelOutcome {
  labelId: string;
  status: LabelStatus;
  failureCode: string | null;
}

/** SH-T42a: the chosen carrier and at most two more. */
export const MAX_LABEL_CARRIERS = 3;
/** A label waiting for the card is looked at again after this long. */
export const PENDING_RETRY_SECONDS = 60;
/** SH-T39: two looks at least 10 minutes apart. */
export const LABEL_LOOKUP_SECONDS = 600;
export const LABEL_LOOKUPS_BEFORE_FAILED = 2;
/** A void without an answer is sent again after this long. */
const VOID_RETRY_SECONDS = 600;

/** Key of the copied label file. */
export function labelFileKey(labelId: string): string {
  return `carrier-labels/${labelId}.pdf`;
}

export function outcomeOf(
  label: Pick<ShippingLabel, 'id' | 'status' | 'failureCode'>,
): LabelOutcome {
  return { labelId: label.id, status: label.status, failureCode: label.failureCode };
}

/** A carrier call that should never throw; anything thrown counts as "no answer". */
async function ask<T>(
  ctx: PaymentContext,
  info: Record<string, unknown>,
  call: () => Promise<CarrierResult<T>>,
): Promise<CarrierResult<T>> {
  try {
    return await call();
  } catch (err: unknown) {
    ctx.logger.warn(
      { ...info, err: err instanceof Error ? err.name : 'unknown' },
      'carrier call threw',
    );
    return { status: 'unknown', reason: 'thrown' };
  }
}

export function carrierOf(ctx: LabelContext): CarrierProvider {
  if (!ctx.carrier || !ctx.sender) {
    throw new PaymentError('CARRIER_NOT_AVAILABLE', 'No carrier service is set up');
  }
  return ctx.carrier;
}

/**
 * Seller part, then its labels, then (inside `lockParcel`) the authorization. Every label change
 * waits here, so its checks cannot be overtaken.
 */
export async function lockLabelPart(tx: LedgerTx, subOrderId: string): Promise<LockedParcel> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "shipping"."label" WHERE "sub_order_id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  return lockParcel(tx, subOrderId);
}

/**
 * A return or send-back label (plan/50 SH-T74): the return, then its labels. Return code paths
 * lock the return first too, so the order is the same everywhere.
 */
export async function lockReturnLabels(tx: LedgerTx, returnId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${returnId}::uuid FOR UPDATE`,
  );
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "shipping"."label" WHERE "return_id" = ${returnId}::uuid FOR UPDATE`,
  );
}

/** The locks of one label: its return for a return or send-back label, else its seller part. */
async function lockLabelOf(tx: LedgerTx, labelId: string): Promise<void> {
  const found = await tx.shippingLabel.findUnique({
    where: { id: labelId },
    select: { subOrderId: true, returnId: true },
  });
  if (!found) throw new PaymentError('NOT_FOUND', `Label ${labelId} not found`);
  if (found.returnId) await lockReturnLabels(tx, found.returnId);
  else await lockLabelPart(tx, found.subOrderId);
}

/**
 * Whether a return or send-back label is still wanted (SH-T75, SH-T73): a carrier return waiting
 * for the buyer's drop-off, or a carrier send-back not yet on its way.
 */
async function returnLabelWanted(
  tx: LedgerTx,
  label: Pick<ShippingLabel, 'kind' | 'returnId'>,
): Promise<boolean> {
  if (!label.returnId) return false;
  const ret = await tx.returnRequest.findUnique({
    where: { id: label.returnId },
    select: { status: true, way: true, sendBackPickedUpAt: true },
  });
  if (!ret || ret.way !== 'carrier') return false;
  if (label.kind === 'return') return ret.status === 'approved';
  return ret.status === 'sending_back' && ret.sendBackPickedUpAt === null;
}

// ─── Step 1: quote ──────────────────────────────────────────────────────────

const buyerAddressSchema = addressViewSchema.pick({
  fullName: true,
  line1: true,
  line2: true,
  city: true,
  state: true,
  postalCode: true,
  phone: true,
  country: true,
});

export interface Quoted {
  shipmentRef: string;
  chosen: CarrierRate;
  fallbacks: CarrierRate[];
}

/** The chosen rate and the next choices of other carriers (SH-T42, SH-T42a). */
export function rateChoices(rates: readonly CarrierRate[], zoneDaysMax: number): CarrierRate[] {
  const choices: CarrierRate[] = [];
  let pool = [...rates];
  while (choices.length < MAX_LABEL_CARRIERS) {
    const next = chooseRate(pool, zoneDaysMax);
    if (!next) break;
    choices.push(next);
    pool = pool.filter((r) => r.carrier !== next.carrier);
  }
  return choices;
}

const storedRatesSchema = z.array(
  z.object({
    rateRef: z.string(),
    carrier: z.string(),
    service: z.string(),
    amountMinor: z.string().regex(/^\d{1,12}$/),
    estDays: z.number().int().nullable(),
  }),
);

/** The next choices kept on the label (SH-T42a): cents as text in JSON. */
export const fallbackRateSchema = {
  parse(raw: unknown): CarrierRate[] {
    const parsed = storedRatesSchema.safeParse(raw);
    if (!parsed.success) return [];
    return parsed.data.map((r) => ({ ...r, amountMinor: BigInt(r.amountMinor) }));
  },
  write(rates: readonly CarrierRate[]): Prisma.InputJsonValue {
    return rates.map((r) => ({
      rateRef: r.rateRef,
      carrier: r.carrier,
      service: r.service,
      amountMinor: r.amountMinor.toString(),
      estDays: r.estDays,
    }));
  },
};

export async function quoteBox(
  ctx: LabelContext,
  carrier: CarrierProvider,
  box: { id: string; subOrderId: string; warehouseId: string | null },
  size: BoxSize,
  isReturn = false,
): Promise<Quoted> {
  const sub = await ctx.prisma.subOrder.findUniqueOrThrow({
    where: { id: box.subOrderId },
    select: { sellerId: true, daysMax: true, order: { select: { shippingAddress: true } } },
  });
  const to = buyerAddressSchema.safeParse(sub.order.shippingAddress);
  if (!to.success) {
    throw new PaymentError('LABEL_ADDRESS_INVALID', 'The buyer address cannot be read');
  }
  const warehouse = await ctx.prisma.warehouse.findFirst({
    where:
      box.warehouseId === null
        ? { sellerId: sub.sellerId, deletedAt: null }
        : { id: box.warehouseId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    select: { address: true },
  });
  const from = warehouseAddressSchema.safeParse(warehouse?.address);
  if (!from.success || from.data.country !== 'US' || !from.data.state) {
    throw new PaymentError('LABEL_SENDER_INVALID', 'The warehouse is not a US address');
  }
  const shop = await ctx.prisma.shop.findUnique({
    where: { sellerId: sub.sellerId },
    select: { displayName: true },
  });
  const sender = ctx.sender;
  if (!sender) throw new PaymentError('CARRIER_NOT_AVAILABLE', 'No carrier service is set up');
  const shopName = shop?.displayName ?? 'Shopnetic seller';
  const fromAddress: CarrierAddress = {
    name: shopName,
    company: shopName,
    street1: from.data.line1,
    street2: from.data.line2 ?? null,
    city: from.data.city,
    state: from.data.state,
    zip: from.data.postalCode,
    country: 'US',
    phone: sender.phone,
    email: sender.email,
  };
  // SH-T34: the buyer's name, address and phone; never the buyer's email.
  const toAddress: CarrierAddress = {
    name: to.data.fullName,
    street1: to.data.line1,
    street2: to.data.line2,
    city: to.data.city,
    state: to.data.state,
    zip: to.data.postalCode,
    country: 'US',
    phone: to.data.phone,
  };
  const quote = await ask(ctx, { parcelId: box.id }, () =>
    carrier.quote({ from: fromAddress, to: toAddress, box: size, isReturn }),
  );
  if (quote.status === 'unknown') {
    throw new PaymentError('LABEL_PROVIDER_DOWN', 'The carrier service did not answer');
  }
  if (quote.status === 'refused') {
    if (quote.code === 'address_invalid') {
      throw new PaymentError('LABEL_ADDRESS_INVALID', 'The carrier did not find the address');
    }
    if (quote.code === 'no_rate') throw new PaymentError('LABEL_NO_RATE', 'No carrier rate');
    ctx.logger.error({ parcelId: box.id, code: quote.code }, 'carrier quote refused');
    throw new PaymentError('LABEL_PROVIDER_DOWN', 'The carrier service refused the quote');
  }
  // Orders before SH1 have no zone days: the cheapest rate with days.
  const [chosen, ...fallbacks] = rateChoices(
    quote.value.rates,
    sub.daysMax ?? Number.MAX_SAFE_INTEGER,
  );
  if (!chosen) throw new PaymentError('LABEL_NO_RATE', 'No carrier rate');
  return { shipmentRef: quote.value.shipmentRef, chosen, fallbacks };
}

// ─── Steps 2 to 5 ───────────────────────────────────────────────────────────

export interface LabelRequest {
  parcelId: string;
  size: BoxSize;
  actor: PaymentActor;
}

function isOpenLabelConflict(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? {}).includes('parcel')
  );
}

async function openLabelOf(tx: LedgerTx, parcelId: string): Promise<ShippingLabel | null> {
  return tx.shippingLabel.findFirst({
    where: { parcelId, status: { in: [...OPEN_LABEL_STATUSES] } },
  });
}

/**
 * "Get label" of a waiting carrier box (SH-T37). Pre-checks and the quote answer with a
 * `PaymentError` and change nothing, except "too expensive", which leaves a failed label for the
 * admin list (SH-T43). A declined card gives a `failed` label; a bank without an answer a `pending`
 * one; a carrier without an answer a `buying` one. The jobs go on with both.
 */
export async function requestLabel(
  ctx: LabelContext,
  request: LabelRequest,
): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  const { parcelId, size, actor } = request;
  const box = await ctx.prisma.parcel.findUnique({
    where: { id: parcelId },
    select: { id: true, subOrderId: true, warehouseId: true, way: true, status: true },
  });
  if (!box) throw new PaymentError('NOT_FOUND', `Box ${parcelId} not found`);
  if (box.way !== 'carrier') throw new PaymentError('INVALID_STATE', 'The box is not by carrier');
  const open = await openLabelOf(ctx.prisma, parcelId);
  if (open?.status === 'bought') return outcomeOf(open);
  if (open) throw new PaymentError('LABEL_PENDING', 'A label of this box is being bought');
  if (box.status !== 'waiting') throw new PaymentError('INVALID_STATE', `The box is ${box.status}`);

  const quoted = await quoteBox(ctx, carrier, box, size);
  const settings = await ctx.prisma.platformShipping.findUnique({
    where: { id: 1 },
    select: { labelMaxMinor: true },
  });
  const maxMinor = settings?.labelMaxMinor ?? 5000n;
  const base = {
    kind: 'outbound' as const,
    parcelId,
    subOrderId: box.subOrderId,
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
    // Nothing is charged; the box is on the admin list (SH-T43).
    await inTransaction(ctx.prisma, async (tx) => {
      const locked = await lockLabelPart(tx, box.subOrderId);
      await tx.shippingLabel.create({
        data: {
          ...base,
          sellerId: locked.parcel.sellerId,
          status: 'failed',
          failureCode: 'too_expensive',
          failedAt: new Date(),
        },
      });
    });
    throw new PaymentError('LABEL_TOO_EXPENSIVE', 'The label costs more than the limit');
  }

  let step2: {
    label: ShippingLabel;
    capture: { captureId: string; idempotencyKey: string } | null;
  };
  try {
    step2 = await inTransaction(ctx.prisma, async (tx) => {
      const locked = await lockLabelPart(tx, box.subOrderId);
      const fresh = await tx.parcel.findUniqueOrThrow({
        where: { id: parcelId },
        select: { status: true, way: true },
      });
      if (fresh.way !== 'carrier') {
        throw new PaymentError('INVALID_STATE', 'The box is not by carrier');
      }
      if (fresh.status !== 'waiting') {
        throw new PaymentError('INVALID_STATE', `The box is ${fresh.status}`);
      }
      if (locked.status !== 'confirmed' && locked.status !== 'picked_up') {
        throw new PaymentError('INVALID_STATE', `The order is ${locked.status}`);
      }
      assertPartNotHeld(locked);
      if (await openLabelOf(tx, parcelId)) {
        throw new PaymentError('LABEL_PENDING', 'A label of this box is being bought');
      }
      const capture = await tx.paymentCapture.findUnique({
        where: { subOrderId: box.subOrderId },
        select: { status: true },
      });
      const payment = partPaymentOf(locked, capture?.status);
      if (payment === 'cod') {
        throw new PaymentError('INVALID_STATE', 'Cash on delivery has no carrier labels');
      }
      const label = await tx.shippingLabel.create({
        data: {
          ...base,
          sellerId: locked.parcel.sellerId,
          status: 'pending',
          fallbackRates: fallbackRateSchema.write(
            quoted.fallbacks.filter((r) => r.amountMinor <= maxMinor),
          ),
          nextTryAt: await dbTimeIn(tx, PENDING_RETRY_SECONDS),
        },
      });
      if (payment === 'nothing') return { label, capture: null };
      if (payment === 'wallet_only') {
        await payWalletOnly(tx, locked, parcelId, actor);
        const paid = await tx.paymentCapture.findUniqueOrThrow({
          where: { subOrderId: box.subOrderId },
          select: { id: true },
        });
        const updated = await tx.shippingLabel.update({
          where: { id: label.id },
          data: { captureId: paid.id },
        });
        return { label: updated, capture: null };
      }
      // The capture names the carrier box, which it never marks picked up (SH-T38).
      const started = await prepareCapture(tx, box.subOrderId, parcelId);
      if ('outcome' in started) {
        // The hold had run out; the expiry is kept, the label fails.
        const code: LabelFailureCode =
          started.outcome.status === 'failed' && started.outcome.code === 'authorization_expired'
            ? 'authorization_expired'
            : 'payment_declined';
        const failed = await tx.shippingLabel.update({
          where: { id: label.id },
          data: { status: 'failed', failureCode: code, failedAt: new Date(), nextTryAt: null },
        });
        return { label: failed, capture: null };
      }
      const updated = await tx.shippingLabel.update({
        where: { id: label.id },
        data: { captureId: started.call.captureId },
      });
      return { label: updated, capture: started.call };
    });
  } catch (err: unknown) {
    if (isOpenLabelConflict(err)) {
      throw new PaymentError('LABEL_PENDING', 'A label of this box is being bought');
    }
    throw err;
  }
  const { label } = step2;
  if (label.status === 'failed') return outcomeOf(label);
  if (step2.capture) {
    const paid = await runCapture(ctx, { ...step2.capture, subOrderId: box.subOrderId }, actor);
    if (paid.status === 'pending') return outcomeOf(label);
  }
  return buyStoredLabel(ctx, label.id, actor);
}

type StartBuying = { outcome: LabelOutcome } | { rateRef: string };

/** Step 4 under the lock: only after the money is in (SH-T37), and only once (SH-T39). */
async function startBuying(tx: LedgerTx, labelId: string): Promise<StartBuying> {
  const found = await tx.shippingLabel.findUnique({
    where: { id: labelId },
    select: { subOrderId: true, returnId: true },
  });
  if (!found) throw new PaymentError('NOT_FOUND', `Label ${labelId} not found`);
  if (found.returnId) {
    // SH-T75, SH-T73: no money is taken first; only the return must still want the label.
    await lockReturnLabels(tx, found.returnId);
    const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    if (label.status !== 'pending') return { outcome: outcomeOf(label) };
    if (!(await returnLabelWanted(tx, label))) {
      return { outcome: outcomeOf(await failLabel(tx, label.id, 'cancelled')) };
    }
    return markBuying(tx, label);
  }
  const locked = await lockLabelPart(tx, found.subOrderId);
  const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  if (label.status !== 'pending') return { outcome: outcomeOf(label) };
  const box = label.parcelId
    ? await tx.parcel.findUnique({
        where: { id: label.parcelId },
        select: { status: true, way: true },
      })
    : null;
  if (!box || box.status !== 'waiting' || box.way !== 'carrier' || locked.status === 'cancelled') {
    return { outcome: outcomeOf(await failLabel(tx, label.id, 'cancelled')) };
  }
  if (label.captureId) {
    const capture = await tx.paymentCapture.findUnique({
      where: { id: label.captureId },
      select: { status: true, failureCode: true },
    });
    if (capture?.status === 'pending') {
      const waiting = await tx.shippingLabel.update({
        where: { id: label.id },
        data: { nextTryAt: await dbTimeIn(tx, PENDING_RETRY_SECONDS) },
      });
      return { outcome: outcomeOf(waiting) };
    }
    if (capture?.status !== 'succeeded') {
      const code: LabelFailureCode =
        capture?.failureCode === 'authorization_expired'
          ? 'authorization_expired'
          : 'payment_declined';
      return { outcome: outcomeOf(await failLabel(tx, label.id, code)) };
    }
  }
  return markBuying(tx, label);
}

/** Step 4 under the lock: only the one that moves the label to `buying` calls the carrier. */
async function markBuying(tx: LedgerTx, label: ShippingLabel): Promise<StartBuying> {
  await tx.shippingLabel.update({
    where: { id: label.id },
    data: {
      status: 'buying',
      tries: { increment: 1 },
      lookups: 0,
      nextTryAt: await dbTimeIn(tx, LABEL_LOOKUP_SECONDS),
    },
  });
  return { rateRef: label.rateRef };
}

async function failLabel(
  tx: LedgerTx,
  labelId: string,
  code: LabelFailureCode,
): Promise<ShippingLabel> {
  return tx.shippingLabel.update({
    where: { id: labelId },
    data: { status: 'failed', failureCode: code, failedAt: new Date(), nextTryAt: null },
  });
}

/**
 * The carrier account refused (SH-T42a): the next stored choice of another carrier, with no new
 * quote. `null` when it was switched and can be bought; otherwise the final outcome.
 */
async function nextCarrier(
  tx: LedgerTx,
  labelId: string,
  refusedRateRef: string,
): Promise<LabelOutcome | null> {
  await lockLabelOf(tx, labelId);
  const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  if (label.status !== 'buying' || label.rateRef !== refusedRateRef) return outcomeOf(label);
  const [next, ...rest] = fallbackRateSchema.parse(label.fallbackRates);
  if (!next) return outcomeOf(await failLabel(tx, label.id, 'carrier_account'));
  await tx.shippingLabel.update({
    where: { id: label.id },
    data: {
      status: 'pending',
      rateRef: next.rateRef,
      carrier: next.carrier.slice(0, 40),
      service: next.service.slice(0, 80),
      estDays: next.estDays,
      costMinor: next.amountMinor,
      fallbackRates: fallbackRateSchema.write(rest),
      nextTryAt: await dbTimeIn(tx, PENDING_RETRY_SECONDS),
    },
  });
  return null;
}

/**
 * Steps 4 and 5 of a `pending` label, for the request and the label job. Never buys while an
 * earlier answer is unknown: only the one that moves the label to `buying` calls the carrier.
 */
export async function buyStoredLabel(
  ctx: LabelContext,
  labelId: string,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  for (let i = 0; i < MAX_LABEL_CARRIERS; i += 1) {
    const step = await inTransaction(ctx.prisma, (tx) => startBuying(tx, labelId));
    if ('outcome' in step) return step.outcome;
    const bought = await ask(ctx, { labelId }, () =>
      carrier.buyLabel({ rateRef: step.rateRef, labelId }),
    );
    if (bought.status === 'ok') return finishLabel(ctx, labelId, bought.value, actor);
    if (bought.status === 'unknown') {
      // SH-T39: the label job looks it up by its rate; it is never bought a second time.
      ctx.logger.warn({ labelId, reason: bought.reason }, 'label purchase outcome unknown');
      return { labelId, status: 'buying', failureCode: null };
    }
    if (bought.code === 'carrier_account') {
      const done = await inTransaction(ctx.prisma, (tx) => nextCarrier(tx, labelId, step.rateRef));
      if (done) return done;
      continue;
    }
    ctx.logger.warn({ labelId, code: bought.code }, 'label purchase refused');
    const code: LabelFailureCode = bought.code === 'not_found' ? 'rate_gone' : 'purchase_refused';
    return inTransaction(ctx.prisma, async (tx) => {
      await lockLabelOf(tx, labelId);
      const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
      if (label.status !== 'buying') return outcomeOf(label);
      return outcomeOf(await failLabel(tx, labelId, code));
    });
  }
  const label = await ctx.prisma.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  return outcomeOf(label);
}

/** A label we did not ask for (a second one of the same rate): voided, on the admin list. */
async function recordExtraLabel(
  tx: LedgerTx,
  ours: ShippingLabel,
  bought: BoughtLabel,
): Promise<void> {
  const known = await tx.shippingLabel.findFirst({
    where: { provider: ours.provider, transactionRef: bought.transactionRef },
    select: { id: true },
  });
  if (known) return;
  const now = new Date();
  // A second return label costs nothing until used and cannot be voided: kept as a failed row.
  const payOnUse = ours.kind === 'return';
  const extra = await tx.shippingLabel.create({
    data: {
      kind: ours.kind,
      parcelId: ours.parcelId,
      returnId: ours.returnId,
      subOrderId: ours.subOrderId,
      sellerId: ours.sellerId,
      status: payOnUse ? 'failed' : 'void_pending',
      provider: ours.provider,
      shipmentRef: ours.shipmentRef,
      rateRef: bought.rateRef,
      transactionRef: bought.transactionRef,
      carrier: ours.carrier,
      service: ours.service,
      estDays: ours.estDays,
      trackingNo: bought.trackingNo.slice(0, 64),
      costMinor: ours.costMinor,
      weightG: ours.weightG,
      lengthMm: ours.lengthMm,
      widthMm: ours.widthMm,
      heightMm: ours.heightMm,
      failureCode: 'duplicate',
      boughtAt: now,
      ...(payOnUse ? { failedAt: now } : { voidRequestedAt: now }),
    },
  });
  if (!payOnUse && extra.costMinor > 0n) {
    await postJournal(tx, carrierLabelJournal(extra.id, extra.costMinor));
  }
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: 'shipping.label_duplicate',
      targetType: 'label',
      targetId: extra.id,
      after: { ofLabel: ours.id, status: 'void_pending' },
    },
  });
}

/**
 * Step 5, for the request and the label job: the label is saved, the box packed, the cost in the
 * ledger. A box that was cancelled meanwhile keeps the label only to void it. The file is copied
 * after the commit; the job copies what is missing.
 */
export async function finishLabel(
  ctx: LabelContext,
  labelId: string,
  bought: BoughtLabel,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<LabelOutcome> {
  const outcome = await inTransaction(ctx.prisma, async (tx) => {
    const found = await tx.shippingLabel.findUniqueOrThrow({
      where: { id: labelId },
      select: { subOrderId: true, returnId: true },
    });
    if (found.returnId) return finishReturnLabel(tx, found.returnId, labelId, bought, actor);
    const locked = await lockLabelPart(tx, found.subOrderId);
    const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    if (label.transactionRef === bought.transactionRef) return outcomeOf(label);
    if (label.status !== 'buying') {
      await recordExtraLabel(tx, label, bought);
      return outcomeOf(label);
    }
    const box = label.parcelId
      ? await tx.parcel.findUnique({
          where: { id: label.parcelId },
          select: { id: true, boxNo: true, status: true, way: true },
        })
      : null;
    const ready =
      box !== null &&
      box.status === 'waiting' &&
      box.way === 'carrier' &&
      locked.status !== 'cancelled';
    const now = new Date();
    const saved = await tx.shippingLabel.update({
      where: { id: label.id },
      data: {
        status: ready ? 'bought' : 'void_pending',
        transactionRef: bought.transactionRef,
        trackingNo: bought.trackingNo.slice(0, 64),
        trackingUrl: bought.trackingUrl?.slice(0, 500) ?? null,
        providerFileUrl: bought.fileUrl.slice(0, 1000),
        boughtAt: now,
        nextTryAt: null,
        failureCode: ready ? null : 'cancelled',
        ...(ready ? {} : { voidRequestedAt: now }),
      },
    });
    if (saved.costMinor > 0n) await postJournal(tx, carrierLabelJournal(saved.id, saved.costMinor));
    if (!ready || !box) {
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'shipping.label_void_requested',
          targetType: 'label',
          targetId: saved.id,
          after: { status: 'void_pending', reason: 'cancelled' },
        },
      });
      return outcomeOf(saved);
    }
    const { subOrderId, sellerId } = locked.parcel;
    await moveBoxes(tx, { subOrderId, id: box.id, from: ['waiting'] }, 'packed', now);
    await syncOrderStatus(tx, locked.orderId);
    const boxCount = await tx.parcel.count({ where: { subOrderId } });
    const payload = { ...boxOfPart(box.boxNo, boxCount), parcelId: box.id };
    await tx.orderEvent.create({
      data: {
        orderId: locked.orderId,
        subOrderId,
        type: 'packed',
        payload: { ...payload, carrier: saved.carrier, service: saved.service },
        actorType: actor.type,
        actorAccountId: actor.accountId,
      },
    });
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'sub_order',
        aggregateId: subOrderId,
        eventType: DomainEvent.SUBORDER_PACKED,
        payload: { orderId: locked.orderId, subOrderId, sellerId, ...payload },
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'shipping.label_bought',
        targetType: 'label',
        targetId: saved.id,
        after: {
          parcelId: box.id,
          carrier: saved.carrier,
          service: saved.service,
          costMinor: Number(saved.costMinor),
        },
      },
    });
    return outcomeOf(saved);
  });
  await copyLabelFile(ctx, labelId);
  return outcome;
}

/**
 * Step 5 of a return or send-back label (SH-T75, SH-T73, SH-T76). A return label is paid only when
 * used: no cost now (it is booked at the first scan), and it stays `bought` even when the return
 * moved on meanwhile (nothing to void). A send-back label is paid at once, like a box label, and
 * is voided when the send-back no longer wants it.
 */
async function finishReturnLabel(
  tx: LedgerTx,
  returnId: string,
  labelId: string,
  bought: BoughtLabel,
  actor: PaymentActor,
): Promise<LabelOutcome> {
  await lockReturnLabels(tx, returnId);
  const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  if (label.transactionRef === bought.transactionRef) return outcomeOf(label);
  if (label.status !== 'buying') {
    await recordExtraLabel(tx, label, bought);
    return outcomeOf(label);
  }
  const wanted = await returnLabelWanted(tx, label);
  const payOnUse = label.kind === 'return';
  const keep = wanted || payOnUse;
  const now = new Date();
  const saved = await tx.shippingLabel.update({
    where: { id: label.id },
    data: {
      status: keep ? 'bought' : 'void_pending',
      transactionRef: bought.transactionRef,
      trackingNo: bought.trackingNo.slice(0, 64),
      trackingUrl: bought.trackingUrl?.slice(0, 500) ?? null,
      providerFileUrl: bought.fileUrl.slice(0, 1000),
      boughtAt: now,
      nextTryAt: null,
      failureCode: keep ? null : 'cancelled',
      ...(keep ? {} : { voidRequestedAt: now }),
    },
  });
  if (!payOnUse && saved.costMinor > 0n) {
    await postJournal(tx, carrierLabelJournal(saved.id, saved.costMinor));
  }
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: keep ? 'shipping.label_bought' : 'shipping.label_void_requested',
      targetType: 'label',
      targetId: saved.id,
      after: keep
        ? {
            returnId,
            kind: saved.kind,
            carrier: saved.carrier,
            service: saved.service,
            costMinor: Number(saved.costMinor),
          }
        : { status: 'void_pending', reason: 'cancelled' },
    },
  });
  if (!wanted) return outcomeOf(saved);
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    select: { orderId: true, subOrderId: true, returnNumber: true },
  });
  await tx.returnEvent.create({
    data: {
      returnId,
      type: 'return.label_ready',
      payload: { kind: saved.kind, carrier: saved.carrier, service: saved.service },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: returnId,
      eventType: DomainEvent.RETURN_LABEL_READY,
      payload: {
        orderId: ret.orderId,
        subOrderId: ret.subOrderId,
        returnId,
        returnNumber: ret.returnNumber,
        kind: saved.kind,
      },
    },
  });
  return outcomeOf(saved);
}

/** Copies the provider's file to private storage (SH-T44). `false`: left for the label job. */
export async function copyLabelFile(ctx: LabelContext, labelId: string): Promise<boolean> {
  const label = await ctx.prisma.shippingLabel.findUnique({
    where: { id: labelId },
    select: { fileKey: true, providerFileUrl: true, status: true },
  });
  if (!label || label.fileKey !== null || !label.providerFileUrl || !ctx.carrier) return false;
  if (label.status !== 'bought') return false;
  const { carrier } = ctx;
  const fileUrl = label.providerFileUrl;
  const file = await ask(ctx, { labelId }, () => carrier.downloadFile(fileUrl));
  if (file.status !== 'ok') {
    ctx.logger.warn({ labelId, status: file.status }, 'label file not copied yet');
    return false;
  }
  const key = labelFileKey(labelId);
  try {
    await ctx.files.put(key, file.value.bytes, file.value.contentType);
  } catch (err: unknown) {
    ctx.logger.warn(
      { labelId, err: err instanceof Error ? err.message : 'unknown' },
      'label file not stored',
    );
    return false;
  }
  await ctx.prisma.shippingLabel.updateMany({
    where: { id: labelId, fileKey: null },
    data: { fileKey: key, providerFileUrl: null },
  });
  return true;
}

// ─── The label job (SH-T39, SH-T40) ─────────────────────────────────────────

/**
 * A `buying` label whose answer was lost: its rate is looked up in the provider's label list. Ours
 * (our label id in the metadata) is taken over; any other label of the rate is voided. Not found in
 * two looks at least 10 minutes apart: `failed`, and the seller can try again.
 */
export async function lookUpBuyingLabel(ctx: LabelContext, labelId: string): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  const claimed = await inTransaction(ctx.prisma, async (tx) => {
    await lockLabelOf(tx, labelId);
    const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    const due = label.nextTryAt === null || label.nextTryAt <= (await dbTimeIn(tx, 0));
    if (label.status !== 'buying' || !due) return { outcome: outcomeOf(label) };
    // No other process looks at the same time.
    await tx.shippingLabel.update({
      where: { id: label.id },
      data: { nextTryAt: await dbTimeIn(tx, LABEL_LOOKUP_SECONDS) },
    });
    return { label };
  });
  if ('outcome' in claimed) return claimed.outcome;
  const { label } = claimed;
  const found = await ask(ctx, { labelId }, () => carrier.findLabelsByRate(label.rateRef));
  if (found.status !== 'ok') {
    ctx.logger.warn({ labelId, status: found.status }, 'label lookup without an answer');
    return outcomeOf(label);
  }
  const ours = found.value.find((l) => l.labelId === label.id);
  const others = found.value.filter((l) => l !== ours);
  if (others.length > 0) {
    await inTransaction(ctx.prisma, async (tx) => {
      await lockLabelOf(tx, labelId);
      for (const other of others) await recordExtraLabel(tx, label, other);
    });
    ctx.logger.warn({ labelId, extra: others.length }, 'label of the same rate bought twice');
  }
  if (ours) return finishLabel(ctx, labelId, ours);
  return inTransaction(ctx.prisma, async (tx) => {
    await lockLabelOf(tx, labelId);
    const fresh = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    if (fresh.status !== 'buying') return outcomeOf(fresh);
    const lookups = fresh.lookups + 1;
    if (lookups >= LABEL_LOOKUPS_BEFORE_FAILED) {
      return outcomeOf(
        await tx.shippingLabel.update({
          where: { id: labelId },
          data: {
            status: 'failed',
            failureCode: 'not_bought',
            failedAt: new Date(),
            lookups,
            nextTryAt: null,
          },
        }),
      );
    }
    return outcomeOf(await tx.shippingLabel.update({ where: { id: labelId }, data: { lookups } }));
  });
}

// ─── Void (SH-T49) ──────────────────────────────────────────────────────────

/**
 * Seller or admin void the label of a packed carrier box that has no scan: the box waits again, the
 * money stays captured, the label is `void_pending` and the void is sent at once (the label job
 * sends it again when that fails). A new label later charges nothing.
 */
export async function requestLabelVoid(
  ctx: LabelContext,
  parcelId: string,
  actor: PaymentActor,
): Promise<LabelOutcome> {
  carrierOf(ctx);
  const box = await ctx.prisma.parcel.findUnique({
    where: { id: parcelId },
    select: { subOrderId: true },
  });
  if (!box) throw new PaymentError('NOT_FOUND', `Box ${parcelId} not found`);
  const labelId = await inTransaction(ctx.prisma, async (tx) => {
    const locked = await lockLabelPart(tx, box.subOrderId);
    const label = await tx.shippingLabel.findFirst({ where: { parcelId, status: 'bought' } });
    if (!label) throw new PaymentError('NOT_FOUND', 'The box has no bought label');
    const fresh = await tx.parcel.findUniqueOrThrow({
      where: { id: parcelId },
      select: { status: true, boxNo: true },
    });
    if (fresh.status !== 'packed') {
      throw new PaymentError('LABEL_ALREADY_SCANNED', `The box is ${fresh.status}`);
    }
    await unpackBox(tx, box.subOrderId, parcelId);
    await syncOrderStatus(tx, locked.orderId);
    await tx.shippingLabel.update({
      where: { id: label.id },
      data: { status: 'void_pending', voidRequestedAt: new Date(), nextTryAt: null },
    });
    const boxCount = await tx.parcel.count({ where: { subOrderId: box.subOrderId } });
    await tx.orderEvent.create({
      data: {
        orderId: locked.orderId,
        subOrderId: box.subOrderId,
        type: 'label_voided',
        payload: { ...boxOfPart(fresh.boxNo, boxCount), parcelId },
        actorType: actor.type,
        actorAccountId: actor.accountId,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'shipping.label_void_requested',
        targetType: 'label',
        targetId: label.id,
        before: { status: 'bought', boxStatus: 'packed' },
        after: { status: 'void_pending', boxStatus: 'waiting' },
      },
    });
    return label.id;
  });
  await sendLabelVoid(ctx, labelId);
  const label = await ctx.prisma.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  return outcomeOf(label);
}

type VoidState = 'pending' | 'voided' | 'refused';

/** The only place where a void answer is written; the reversal only on success. */
async function saveVoidAnswer(
  tx: LedgerTx,
  labelId: string,
  answer: { voidRef: string | null; state: VoidState },
): Promise<ShippingLabel> {
  await lockLabelOf(tx, labelId);
  const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  if (label.status !== 'void_pending') return label;
  const voidRef = answer.voidRef?.slice(0, 64) ?? label.voidRef;
  if (answer.state === 'pending') {
    return tx.shippingLabel.update({ where: { id: labelId }, data: { voidRef } });
  }
  if (answer.state === 'refused') {
    await tx.auditEvent.create({
      data: {
        actorAccountId: null,
        action: 'shipping.label_void_refused',
        targetType: 'label',
        targetId: labelId,
        after: { status: 'void_refused' },
      },
    });
    return tx.shippingLabel.update({
      where: { id: labelId },
      data: { status: 'void_refused', voidRef, nextTryAt: null },
    });
  }
  const bought = await tx.ledgerJournal.count({
    where: { type: 'carrier_label', refType: LABEL_REF, refId: labelId },
  });
  if (bought > 0) await postJournal(tx, carrierLabelVoidJournal(labelId, label.costMinor));
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: 'shipping.label_voided',
      targetType: 'label',
      targetId: labelId,
      after: { status: 'voided', costMinor: Number(label.costMinor) },
    },
  });
  return tx.shippingLabel.update({
    where: { id: labelId },
    data: { status: 'voided', voidRef, voidedAt: new Date(), nextTryAt: null },
  });
}

/** Sends the void of a `void_pending` label that has none yet. For the request and the job. */
export async function sendLabelVoid(ctx: LabelContext, labelId: string): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  const claimed = await inTransaction(ctx.prisma, async (tx) => {
    await lockLabelOf(tx, labelId);
    const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    const due = label.nextTryAt === null || label.nextTryAt <= (await dbTimeIn(tx, 0));
    if (label.status !== 'void_pending' || label.voidRef !== null || !due) {
      return { outcome: outcomeOf(label) };
    }
    if (!label.transactionRef) return { outcome: outcomeOf(label) };
    await tx.shippingLabel.update({
      where: { id: labelId },
      data: { nextTryAt: await dbTimeIn(tx, VOID_RETRY_SECONDS) },
    });
    return { transactionRef: label.transactionRef };
  });
  if ('outcome' in claimed) return claimed.outcome;
  const answer = await ask(ctx, { labelId }, () => carrier.voidLabel(claimed.transactionRef));
  if (answer.status === 'unknown') {
    ctx.logger.warn({ labelId, reason: answer.reason }, 'label void without an answer');
    const label = await ctx.prisma.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    return outcomeOf(label);
  }
  const saved = await inTransaction(ctx.prisma, (tx) =>
    saveVoidAnswer(
      tx,
      labelId,
      answer.status === 'ok' ? answer.value : { voidRef: null, state: 'refused' },
    ),
  );
  return outcomeOf(saved);
}

/** Daily: asks for the result of a void that was accepted but not finished (SH-T49). */
export async function checkLabelVoid(ctx: LabelContext, labelId: string): Promise<LabelOutcome> {
  const carrier = carrierOf(ctx);
  const label = await ctx.prisma.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
  if (label.status !== 'void_pending' || !label.voidRef) return outcomeOf(label);
  const voidRef = label.voidRef;
  const answer = await ask(ctx, { labelId }, () => carrier.voidStatus(voidRef));
  if (answer.status === 'unknown') return outcomeOf(label);
  const saved = await inTransaction(ctx.prisma, (tx) =>
    saveVoidAnswer(
      tx,
      labelId,
      answer.status === 'ok' ? answer.value : { voidRef, state: 'refused' },
    ),
  );
  return outcomeOf(saved);
}

// ─── Cancel, own staff, corrections ─────────────────────────────────────────

/**
 * Closes the open labels of a part, or of one box, that is being cancelled (SH-T45, SH-T47), under
 * the caller's lock of the seller part: waiting for the card → `failed`; bought → `void_pending`
 * (the label job sends the void). A label being bought refuses the cancel (`LABEL_PENDING`).
 */
export async function closeLabelsForCancel(
  tx: LedgerTx,
  subOrderId: string,
  parcelId?: string,
): Promise<number> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "shipping"."label" WHERE "sub_order_id" = ${subOrderId}::uuid FOR UPDATE`,
  );
  const open = await tx.shippingLabel.findMany({
    where: {
      subOrderId,
      kind: 'outbound',
      ...(parcelId === undefined ? {} : { parcelId }),
      status: { in: [...OPEN_LABEL_STATUSES] },
    },
    select: { id: true, status: true },
  });
  if (open.some((l) => l.status === 'buying')) {
    throw new PaymentError('LABEL_PENDING', 'A label is being bought; try again in a minute');
  }
  const now = new Date();
  let voids = 0;
  for (const label of open) {
    if (label.status === 'pending') {
      await tx.shippingLabel.update({
        where: { id: label.id },
        data: { status: 'failed', failureCode: 'cancelled', failedAt: now, nextTryAt: null },
      });
      continue;
    }
    await tx.shippingLabel.update({
      where: { id: label.id },
      data: { status: 'void_pending', voidRequestedAt: now, nextTryAt: null },
    });
    voids += 1;
  }
  return voids;
}

/**
 * Admin "Switch to own staff" (SH-T53): a waiting carrier box without an open label goes with own
 * delivery staff. The way out when no label can be bought; the other direction does not exist.
 */
export async function switchToOwnStaff(
  tx: LedgerTx,
  parcelId: string,
  actor: PaymentActor,
  note: string,
): Promise<void> {
  const box = await tx.parcel.findUnique({
    where: { id: parcelId },
    select: { subOrderId: true },
  });
  if (!box) throw new PaymentError('NOT_FOUND', `Box ${parcelId} not found`);
  const locked = await lockLabelPart(tx, box.subOrderId);
  const fresh = await tx.parcel.findUniqueOrThrow({
    where: { id: parcelId },
    select: { status: true, way: true, boxNo: true },
  });
  if (fresh.way !== 'carrier') throw new PaymentError('INVALID_STATE', 'The box is own staff');
  if (fresh.status !== 'waiting') {
    throw new PaymentError('INVALID_STATE', `The box is ${fresh.status}`);
  }
  if (await openLabelOf(tx, parcelId)) {
    throw new PaymentError('LABEL_PENDING', 'The box has an open label');
  }
  await tx.parcel.update({ where: { id: parcelId }, data: { way: 'own_staff' } });
  // Every open screen of the part sees the change.
  await tx.subOrder.update({ where: { id: box.subOrderId }, data: { updatedAt: new Date() } });
  const boxCount = await tx.parcel.count({ where: { subOrderId: box.subOrderId } });
  await tx.orderEvent.create({
    data: {
      orderId: locked.orderId,
      subOrderId: box.subOrderId,
      type: 'way_changed',
      payload: { ...boxOfPart(fresh.boxNo, boxCount), parcelId, way: 'own_staff', note },
      actorType: actor.type,
      actorAccountId: actor.accountId,
    },
  });
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: 'shipping.box_own_staff',
      targetType: 'parcel',
      targetId: parcelId,
      before: { way: 'carrier' },
      after: { way: 'own_staff', note },
    },
  });
}

/** A weight correction by hand (SH-T51), on a bought label. Returns the journal id. */
export async function recordLabelCorrection(
  tx: LedgerTx,
  labelId: string,
  correction: { adjustmentId: string; amountMinor: bigint; reference: string; note: string },
  actor: PaymentActor,
): Promise<string> {
  const label = await tx.shippingLabel.findUnique({
    where: { id: labelId },
    select: { status: true },
  });
  if (!label) throw new PaymentError('NOT_FOUND', `Label ${labelId} not found`);
  if (label.status === 'pending' || label.status === 'buying' || label.status === 'failed') {
    throw new PaymentError('INVALID_STATE', `The label is ${label.status}`);
  }
  const posted = await postJournal(
    tx,
    carrierAdjustmentJournal(
      correction.adjustmentId,
      correction.amountMinor,
      `label:${labelId} ref:${correction.reference}`.slice(0, 200),
    ),
  );
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: 'shipping.label_correction',
      targetType: 'label',
      targetId: labelId,
      after: {
        journalId: posted.journalId,
        amountMinor: Number(correction.amountMinor),
        reference: correction.reference,
        note: correction.note,
      },
    },
  });
  return posted.journalId;
}

/** A carrier bill paid outside Shopnetic (SH-T51). Returns the journal id. */
/** What Shopnetic still owes the carrier: the balance of `carrier_payable` (SH-T51). */
export async function carrierOwedMinor(tx: LedgerTx): Promise<bigint> {
  const { debitMinor, creditMinor } = await accountBalance(tx, ledgerAccounts.carrierPayable.code);
  return creditMinor - debitMinor;
}

export async function recordCarrierBill(
  tx: LedgerTx,
  bill: { billId: string; amountMinor: bigint; reference: string; note: string },
  actor: PaymentActor,
): Promise<string> {
  // One bill at a time, so two staff paying at once cannot both pass the check below.
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('carrier.bill'))) AS l`;
  if (bill.amountMinor > (await carrierOwedMinor(tx))) {
    throw new PaymentError('BILL_ABOVE_OWED', 'the bill is more than is owed to the carrier');
  }
  const posted = await postJournal(
    tx,
    carrierBillPaidJournal(bill.billId, bill.amountMinor, `ref:${bill.reference}`.slice(0, 200)),
  );
  await tx.auditEvent.create({
    data: {
      actorAccountId: actor.accountId,
      action: 'shipping.carrier_bill_paid',
      targetType: 'carrier_bill',
      targetId: bill.billId,
      after: {
        journalId: posted.journalId,
        amountMinor: Number(bill.amountMinor),
        reference: bill.reference,
        note: bill.note,
      },
    },
  });
  return posted.journalId;
}
