import { OPEN_LABEL_STATUSES, type LabelFailureCode } from '@shopnetic/contracts';
import { Prisma, type PrismaClient, type ShippingLabel } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import { dbTimeIn, inTransaction } from '../operations/common.js';
import { PaymentError, SYSTEM_ACTOR, type PaymentActor } from '../operations/types.js';
import {
  buyStoredLabel,
  carrierOf,
  fallbackRateSchema,
  lockReturnLabels,
  outcomeOf,
  PENDING_RETRY_SECONDS,
  quoteBox,
  type Quoted,
  type LabelContext,
  type LabelOutcome,
} from './labels.js';
import type { BoxSize } from './types.js';

/**
 * Carrier returns (plan/50 section 4.5c). The way of a return is fixed when it is made (SH-T71);
 * the return label is bought after the commit by `ensureReturnLabel`, which the API calls at once
 * and the label job calls again until it is bought (SH-T75).
 */

type Db = PrismaClient | LedgerTx;

/** After this long without a bought return label the return is on the "Needs attention" list. */
export const RETURN_LABEL_RETRY_HOURS = 24;

/**
 * SH-T71: `carrier` when every box that held the returned lines went by carrier and has its bought
 * box label (its size is the return box size), and a carrier service is set up. A mixed return,
 * or one whose boxes have no label, goes with own staff.
 */
export async function returnWayOf(
  db: Db,
  orderLineIds: readonly string[],
  carrierOn: boolean,
): Promise<'carrier' | 'own_staff'> {
  if (!carrierOn || orderLineIds.length === 0) return 'own_staff';
  const boxes = await db.parcel.findMany({
    where: { lines: { some: { orderLineId: { in: [...orderLineIds] } } } },
    select: { id: true, way: true },
  });
  if (boxes.length === 0 || boxes.some((b) => b.way !== 'carrier')) return 'own_staff';
  const labelled = await db.shippingLabel.findMany({
    where: { parcelId: { in: boxes.map((b) => b.id) }, kind: 'outbound', status: 'bought' },
    select: { parcelId: true },
  });
  const withLabel = new Set(labelled.map((l) => l.parcelId));
  return boxes.every((b) => withLabel.has(b.id)) ? 'carrier' : 'own_staff';
}

/**
 * SH-T75: the size of the return box: the largest bought box label of the boxes that held the
 * returned lines (by volume), with the heaviest weight of them. `null` when there is none.
 */
export async function returnBoxSize(db: Db, returnId: string): Promise<BoxSize | null> {
  const rows = await db.$queryRaw<
    { weightG: number; lengthMm: number; widthMm: number; heightMm: number }[]
  >(Prisma.sql`
    SELECT l."weight_g" AS "weightG", l."length_mm" AS "lengthMm",
           l."width_mm" AS "widthMm", l."height_mm" AS "heightMm"
    FROM "shipping"."label" l
    WHERE l."kind" = 'outbound' AND l."status" = 'bought'
      AND l."parcel_id" IN (
        SELECT pl."parcel_id" FROM "orders"."parcel_line" pl
        JOIN "orders"."return_line" rl ON rl."order_line_id" = pl."order_line_id"
        WHERE rl."return_id" = ${returnId}::uuid
      )`);
  if (rows.length === 0) return null;
  const volume = (r: BoxSize) => r.lengthMm * r.widthMm * r.heightMm;
  const largest = rows.reduce((a, b) => (volume(b) > volume(a) ? b : a));
  return {
    weightG: Math.max(...rows.map((r) => r.weightG)),
    lengthMm: largest.lengthMm,
    widthMm: largest.widthMm,
    heightMm: largest.heightMm,
  };
}

function isOpenReturnLabelConflict(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? {}).includes('return')
  );
}

/** Quote refusals of a return label and the code they leave on its `failed` row. */
const QUOTE_FAILURE: Partial<Record<PaymentError['code'], LabelFailureCode>> = {
  LABEL_NO_RATE: 'no_rate',
  LABEL_ADDRESS_INVALID: 'address_invalid',
  LABEL_SENDER_INVALID: 'sender_invalid',
  LABEL_PROVIDER_DOWN: 'provider_down',
};
const QUOTE_FAILURE_CODES: readonly string[] = [...Object.values(QUOTE_FAILURE), 'too_expensive'];

type QuoteFailure = Omit<Prisma.ShippingLabelUncheckedCreateInput, 'status' | 'failedAt'> & {
  failureCode: LabelFailureCode;
};

/** One row per run of refused quotes: the newest one is updated, not a new row every ten minutes. */
async function writeQuoteFailure(
  tx: LedgerTx,
  returnId: string,
  data: QuoteFailure,
): Promise<ShippingLabel> {
  const last = await tx.shippingLabel.findFirst({
    where: { returnId, kind: 'return' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, status: true, failureCode: true },
  });
  const row = { ...data, status: 'failed' as const, failedAt: new Date() };
  if (last?.status === 'failed' && QUOTE_FAILURE_CODES.includes(last.failureCode ?? '')) {
    return tx.shippingLabel.update({ where: { id: last.id }, data: row });
  }
  return tx.shippingLabel.create({ data: row });
}

async function saveQuoteFailure(
  ctx: LabelContext,
  returnId: string,
  data: QuoteFailure,
): Promise<void> {
  await inTransaction(ctx.prisma, async (tx) => {
    await lockReturnLabels(tx, returnId);
    const fresh = await tx.returnRequest.findUniqueOrThrow({
      where: { id: returnId },
      select: { status: true, way: true },
    });
    if (fresh.way !== 'carrier' || fresh.status !== 'approved') return;
    const open = await tx.shippingLabel.count({
      where: { returnId, kind: 'return', status: { in: [...OPEN_LABEL_STATUSES] } },
    });
    if (open === 0) await writeQuoteFailure(tx, returnId, data);
  });
}

/**
 * Buys the return label of an `approved` carrier return (SH-T75), or goes on with the open one.
 * From the seller's default warehouse to the buyer in the outbound direction, `isReturn` set; no
 * money is taken (paid only when used, SH-T76). `null`: the return no longer wants a label.
 * Quote problems answer with a `PaymentError` and leave one `failed` row, so the return can be on
 * the admin list (SH-T81); the label job asks again.
 */
export async function ensureReturnLabel(
  ctx: LabelContext,
  returnId: string,
  actor: PaymentActor = SYSTEM_ACTOR,
): Promise<LabelOutcome | null> {
  const carrier = carrierOf(ctx);
  const ret = await ctx.prisma.returnRequest.findUnique({
    where: { id: returnId },
    select: { id: true, subOrderId: true, sellerId: true, status: true, way: true },
  });
  if (!ret) throw new PaymentError('NOT_FOUND', `Return ${returnId} not found`);
  if (ret.way !== 'carrier' || ret.status !== 'approved') return null;
  const open = await ctx.prisma.shippingLabel.findFirst({
    where: { returnId, kind: 'return', status: { in: [...OPEN_LABEL_STATUSES] } },
  });
  if (open?.status === 'pending') return buyStoredLabel(ctx, open.id, actor);
  if (open) return outcomeOf(open);

  const size = await returnBoxSize(ctx.prisma, returnId);
  if (!size) throw new PaymentError('LABEL_NO_SIZE', 'No box label to take the size from');
  let quoted: Quoted;
  try {
    quoted = await quoteBox(
      ctx,
      carrier,
      { id: returnId, subOrderId: ret.subOrderId, warehouseId: null },
      size,
      true,
    );
  } catch (err: unknown) {
    const code = err instanceof PaymentError ? QUOTE_FAILURE[err.code] : undefined;
    if (code) {
      await saveQuoteFailure(ctx, returnId, {
        kind: 'return',
        returnId,
        subOrderId: ret.subOrderId,
        sellerId: ret.sellerId,
        provider: carrier.name,
        // Nothing was quoted, so there is no rate, service or price.
        rateRef: '-',
        carrier: 'USPS',
        service: '-',
        costMinor: 0n,
        ...size,
        createdBy: actor.accountId,
        failureCode: code,
      });
    }
    throw err;
  }
  const settings = await ctx.prisma.platformShipping.findUnique({
    where: { id: 1 },
    select: { labelMaxMinor: true },
  });
  const maxMinor = settings?.labelMaxMinor ?? 5000n;
  const base = {
    kind: 'return' as const,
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
  let labelId: string;
  try {
    const made = await inTransaction(ctx.prisma, async (tx) => {
      await lockReturnLabels(tx, returnId);
      const fresh = await tx.returnRequest.findUniqueOrThrow({
        where: { id: returnId },
        select: { status: true, way: true },
      });
      if (fresh.way !== 'carrier' || fresh.status !== 'approved') return null;
      const again = await tx.shippingLabel.findFirst({
        where: { returnId, kind: 'return', status: { in: [...OPEN_LABEL_STATUSES] } },
      });
      if (again) return { label: again, done: true };
      if (quoted.chosen.amountMinor > maxMinor) {
        // Nothing is bought; the return is on the admin list (SH-T81).
        const failed = await writeQuoteFailure(tx, returnId, {
          ...base,
          failureCode: 'too_expensive',
        });
        return { label: failed, done: true };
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
      return { label, done: false };
    });
    if (!made) return null;
    if (made.done) return outcomeOf(made.label);
    labelId = made.label.id;
  } catch (err: unknown) {
    if (isOpenReturnLabelConflict(err)) {
      throw new PaymentError('LABEL_PENDING', 'The return label is being bought');
    }
    throw err;
  }
  return buyStoredLabel(ctx, labelId, actor);
}

/**
 * The label job (SH-T75): carrier returns waiting for their label, inside the retry window, whose
 * last try is at least `spacingMinutes` old. Ids only, oldest first.
 */
export async function findReturnsWantingLabel(
  prisma: PrismaClient,
  now: Date,
  limit = 20,
  spacingMinutes = 10,
): Promise<string[]> {
  const since = new Date(now.getTime() - RETURN_LABEL_RETRY_HOURS * 3_600_000);
  const lastTry = new Date(now.getTime() - spacingMinutes * 60_000);
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r."id" FROM "orders"."return_request" r
    WHERE r."way" = 'carrier' AND r."status" = 'approved' AND r."approved_at" >= ${since}
      AND NOT EXISTS (
        SELECT 1 FROM "shipping"."label" l
        WHERE l."return_id" = r."id" AND l."kind" = 'return'
          AND (l."status" IN ('pending', 'buying', 'bought')
            OR COALESCE(l."failed_at", l."created_at") > ${lastTry})
      )
    ORDER BY r."approved_at" ASC
    LIMIT ${limit}`);
  return rows.map((r) => r.id);
}

// ─── Unused return labels and silent send-backs (SH-T80, SH-D9) ─────────────

/** SH-D9: the buyer is reminded on day 10 and the return is cancelled on day 14. */
export const RETURN_LABEL_REMIND_DAYS = 10;
export const RETURN_LABEL_KEEP_DAYS = 14;
/** SH-T80: a send-back label without a scan for this long reminds the seller. */
export const SEND_BACK_NO_SCAN_DAYS = 7;

const DAY_MS = 86_400_000;

interface UnsentRow {
  id: string;
  orderId: string;
  subOrderId: string;
  returnNumber: string;
  boughtAt: Date;
}

/** Carrier returns still waiting for the drop-off whose label was bought on or before `boughtBy`. */
async function unsentReturns(
  prisma: PrismaClient,
  boughtBy: Date,
  onlyNotReminded: boolean,
  limit: number,
): Promise<UnsentRow[]> {
  return prisma.$queryRaw<UnsentRow[]>(Prisma.sql`
    SELECT r."id", r."order_id" AS "orderId", r."sub_order_id" AS "subOrderId",
           r."return_number" AS "returnNumber", l."bought_at" AS "boughtAt"
    FROM "orders"."return_request" r
    JOIN "shipping"."label" l ON l."return_id" = r."id" AND l."kind" = 'return'
    WHERE r."way" = 'carrier' AND r."status" = 'approved'
      AND l."status" = 'bought' AND l."first_scan_at" IS NULL
      AND l."bought_at" <= ${boughtBy}
      ${onlyNotReminded ? Prisma.sql`AND r."label_reminded_at" IS NULL` : Prisma.empty}
    ORDER BY l."bought_at" ASC
    LIMIT ${limit}`);
}

/** Still approved and the label still unused, under the lock. */
async function stillUnsent(tx: LedgerTx, returnId: string): Promise<boolean> {
  await lockReturnLabels(tx, returnId);
  const ret = await tx.returnRequest.findUniqueOrThrow({
    where: { id: returnId },
    select: { status: true, way: true },
  });
  if (ret.status !== 'approved' || ret.way !== 'carrier') return false;
  const used = await tx.shippingLabel.count({
    where: { returnId, kind: 'return', firstScanAt: { not: null } },
  });
  return used === 0;
}

/**
 * Day 10 of an unused return label (SH-D9): one reminder to the buyer with the last day to drop the
 * box off. Returns how many were sent.
 */
export async function remindUnsentReturnLabels(
  prisma: PrismaClient,
  now: Date,
  limit = 200,
): Promise<number> {
  const rows = await unsentReturns(
    prisma,
    new Date(now.getTime() - RETURN_LABEL_REMIND_DAYS * DAY_MS),
    true,
    limit,
  );
  let sent = 0;
  for (const row of rows) {
    const lastDay = new Date(row.boughtAt.getTime() + RETURN_LABEL_KEEP_DAYS * DAY_MS);
    if (lastDay <= now) continue; // past day 14: the cancel step takes it
    const done = await inTransaction(prisma, async (tx) => {
      if (!(await stillUnsent(tx, row.id))) return false;
      const claimed = await tx.returnRequest.updateMany({
        where: { id: row.id, labelRemindedAt: null },
        data: { labelRemindedAt: now },
      });
      if (claimed.count === 0) return false;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: row.id,
          eventType: DomainEvent.RETURN_LABEL_REMINDER,
          payload: {
            orderId: row.orderId,
            subOrderId: row.subOrderId,
            returnId: row.id,
            returnNumber: row.returnNumber,
            lastDay: lastDay.toISOString(),
          },
        },
      });
      return true;
    });
    if (done) sent += 1;
  }
  return sent;
}

/**
 * Day 14 of an unused return label (SH-D9): the return is cancelled as "not sent". Nothing is
 * charged (the label is paid only when used); a scan after this flags `scan_after_close`. The buyer
 * can ask again while the return window is open. Returns how many were cancelled.
 */
export async function cancelUnsentReturns(
  prisma: PrismaClient,
  now: Date,
  limit = 200,
): Promise<number> {
  const rows = await unsentReturns(
    prisma,
    new Date(now.getTime() - RETURN_LABEL_KEEP_DAYS * DAY_MS),
    false,
    limit,
  );
  let cancelled = 0;
  for (const row of rows) {
    const done = await inTransaction(prisma, async (tx) => {
      if (!(await stillUnsent(tx, row.id))) return false;
      await tx.returnRequest.update({
        where: { id: row.id },
        data: { status: 'cancelled', cancelledAt: now },
      });
      await tx.returnLine.updateMany({
        where: { returnId: row.id, isOpen: true },
        data: { isOpen: false },
      });
      await tx.returnEvent.create({
        data: {
          returnId: row.id,
          type: 'return.cancelled',
          payload: { reason: 'not_sent' },
          actorType: 'system',
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: row.id,
          eventType: DomainEvent.RETURN_CANCELLED,
          payload: {
            orderId: row.orderId,
            subOrderId: row.subOrderId,
            returnId: row.id,
            returnNumber: row.returnNumber,
            reason: 'not_sent',
          },
        },
      });
      return true;
    });
    if (done) cancelled += 1;
  }
  return cancelled;
}

/**
 * A send-back label bought 7 days ago and never scanned (SH-T80): the seller is reminded once
 * (`no_scan_reminded_at`). The admin list shows it as `no_scan` (SH-T81). Returns how many.
 */
export async function remindSendBackNoScan(
  prisma: PrismaClient,
  now: Date,
  limit = 200,
): Promise<number> {
  const cutoff = new Date(now.getTime() - SEND_BACK_NO_SCAN_DAYS * DAY_MS);
  const rows = await prisma.$queryRaw<
    (UnsentRow & { labelId: string; sellerId: string })[]
  >(Prisma.sql`
    SELECT r."id", r."order_id" AS "orderId", r."sub_order_id" AS "subOrderId",
           r."return_number" AS "returnNumber", l."bought_at" AS "boughtAt",
           l."id" AS "labelId", r."seller_id" AS "sellerId"
    FROM "orders"."return_request" r
    JOIN "shipping"."label" l ON l."return_id" = r."id" AND l."kind" = 'send_back'
    WHERE r."way" = 'carrier' AND r."status" = 'sending_back'
      AND l."status" = 'bought' AND l."first_scan_at" IS NULL
      AND l."no_scan_reminded_at" IS NULL AND l."bought_at" <= ${cutoff}
    ORDER BY l."bought_at" ASC
    LIMIT ${limit}`);
  let sent = 0;
  for (const row of rows) {
    const done = await inTransaction(prisma, async (tx) => {
      await lockReturnLabels(tx, row.id);
      const claimed = await tx.shippingLabel.updateMany({
        where: { id: row.labelId, noScanRemindedAt: null, firstScanAt: null, status: 'bought' },
        data: { noScanRemindedAt: now },
      });
      if (claimed.count === 0) return false;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: row.id,
          eventType: DomainEvent.RETURN_SEND_BACK_NO_SCAN,
          payload: {
            orderId: row.orderId,
            subOrderId: row.subOrderId,
            returnId: row.id,
            returnNumber: row.returnNumber,
            sellerId: row.sellerId,
            labelId: row.labelId,
          },
        },
      });
      return true;
    });
    if (done) sent += 1;
  }
  return sent;
}
