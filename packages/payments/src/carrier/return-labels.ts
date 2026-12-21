import { OPEN_LABEL_STATUSES } from '@shopnetic/contracts';
import { Prisma, type PrismaClient } from '@shopnetic/db';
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

/**
 * Buys the return label of an `approved` carrier return (SH-T75), or goes on with the open one.
 * From the seller's default warehouse to the buyer in the outbound direction, `isReturn` set; no
 * money is taken (paid only when used, SH-T76). `null`: the return no longer wants a label.
 * Quote problems answer with a `PaymentError` and leave nothing behind; the label job asks again.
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
  const quoted = await quoteBox(
    ctx,
    carrier,
    { id: returnId, subOrderId: ret.subOrderId, warehouseId: null },
    size,
    true,
  );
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
        const failed = await tx.shippingLabel.create({
          data: { ...base, status: 'failed', failureCode: 'too_expensive', failedAt: new Date() },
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
          AND (l."status" IN ('pending', 'buying', 'bought') OR l."created_at" > ${lastTry})
      )
    ORDER BY r."approved_at" ASC
    LIMIT ${limit}`);
  return rows.map((r) => r.id);
}
