import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  DIGITAL_ACCESS_REMINDER_DAYS,
  DIGITAL_FILE_KEEP_DAYS,
  DIGITAL_LOW_KEYS,
  type DigitalAccessEndingPayload,
  type DigitalLowKeysPayload,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import type { RemoveStoredFile } from './digital-storage.js';

export const DIGITAL_ACCESS_QUEUE_NAME = 'digital-access';
export const DIGITAL_ACCESS_SCHEDULER_ID = 'digital-access-hourly';

const DAY_MS = 86_400_000;
const BATCH = 500;
/** A 5-minute link given just before a file went away still works; one day is plenty. */
const LINK_GRACE_MS = DAY_MS;

export interface DigitalAccessSweepDeps {
  prisma: PrismaClient;
  removeFile: RemoveStoredFile;
  logger: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
  now?: Date;
}

export interface DigitalAccessSweepResult {
  ended: number;
  reminded: number;
  lowKeys: number;
  lowKeysCleared: number;
  filesDeleted: number;
}

/**
 * plan/51 DG-T20, every hour: end file access whose year is over, remind the buyer 30 days before,
 * tell the seller when an offer has 5 keys or fewer, and delete stored files no buyer can reach
 * any more (DG-P8). Each step is safe to run again.
 */
export async function sweepDigitalAccess(
  deps: DigitalAccessSweepDeps,
): Promise<DigitalAccessSweepResult> {
  const now = deps.now ?? new Date();
  const result: DigitalAccessSweepResult = {
    ended: await endAccess(deps.prisma, now),
    reminded: await remind(deps.prisma, now),
    ...(await lowKeys(deps.prisma, now)),
    filesDeleted: await deleteFiles(deps, now),
  };
  if (Object.values(result).some((n) => n > 0)) {
    deps.logger.info({ ...result }, 'digital access sweep finished a run');
  }
  return result;
}

/** A file's year is over: the access ends (DG-D6). Keys never end. */
async function endAccess(prisma: PrismaClient, now: Date): Promise<number> {
  const rows = await prisma.digitalAccess.findMany({
    where: { kind: 'file', status: 'active', endsAt: { lte: now } },
    select: { id: true },
    orderBy: { endsAt: 'asc' },
    take: BATCH,
  });
  let ended = 0;
  for (const r of rows) {
    ended += await prisma.$transaction(async (tx) => {
      const done = await tx.digitalAccess.updateMany({
        where: { id: r.id, status: 'active', endsAt: { lte: now } },
        data: { status: 'ended', endedAt: now },
      });
      if (done.count === 0) return 0;
      await tx.digitalAccessEvent.create({
        data: { accessId: r.id, kind: 'ended', actorType: 'system', actorAccountId: null },
      });
      return 1;
    });
  }
  return ended;
}

/** One notice per buyer and order part, 30 days before its files end. */
async function remind(prisma: PrismaClient, now: Date): Promise<number> {
  const until = new Date(now.getTime() + DIGITAL_ACCESS_REMINDER_DAYS * DAY_MS);
  const rows = await prisma.digitalAccess.findMany({
    where: {
      kind: 'file',
      status: 'active',
      remindedAt: null,
      endsAt: { gt: now, lte: until },
    },
    select: {
      id: true,
      buyerAccountId: true,
      endsAt: true,
      orderLine: {
        select: {
          titleSnapshot: true,
          subOrder: {
            select: {
              id: true,
              sellerNameSnapshot: true,
              order: { select: { id: true, orderNumber: true } },
            },
          },
        },
      },
    },
    orderBy: { endsAt: 'asc' },
    take: BATCH,
  });
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.buyerAccountId}:${r.orderLine.subOrder.id}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  let sent = 0;
  for (const group of groups.values()) {
    const first = group[0];
    if (!first?.endsAt) continue;
    const sub = first.orderLine.subOrder;
    const endsAt = group.reduce(
      (min, r) => (r.endsAt && r.endsAt < min ? r.endsAt : min),
      first.endsAt,
    );
    const payload: DigitalAccessEndingPayload = {
      buyerAccountId: first.buyerAccountId,
      orderId: sub.order.id,
      subOrderId: sub.id,
      orderNumber: sub.order.orderNumber,
      sellerName: sub.sellerNameSnapshot,
      titles: [...new Set(group.map((r) => titleOf(r.orderLine.titleSnapshot)))],
      endsAt: endsAt.toISOString(),
    };
    sent += await prisma.$transaction(async (tx) => {
      const done = await tx.digitalAccess.updateMany({
        where: { id: { in: group.map((r) => r.id) }, remindedAt: null },
        data: { remindedAt: now },
      });
      if (done.count === 0) return 0;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: sub.id,
          eventType: DomainEvent.DIGITAL_ACCESS_ENDING,
          payload,
        },
      });
      return 1;
    });
  }
  return sent;
}

/**
 * Key offers with 5 free keys or fewer get one notice; `digital_low_keys_at` marks it and is
 * cleared once the offer has more again, so the next drop tells the seller again.
 */
async function lowKeys(
  prisma: PrismaClient,
  now: Date,
): Promise<{ lowKeys: number; lowKeysCleared: number }> {
  const counts = await prisma.$queryRaw<
    { offerId: string; free: bigint; markedAt: Date | null }[]
  >(Prisma.sql`
    SELECT o."id" AS "offerId", o."digital_low_keys_at" AS "markedAt",
      (SELECT count(*) FROM "digital"."license_key" k
        WHERE k."offer_id" = o."id" AND k."status" = 'free') AS "free"
    FROM "inventory"."offer" o
    JOIN "catalog"."variant" v ON v."id" = o."variant_id"
    JOIN "catalog"."product" p ON p."id" = v."product_id"
    WHERE p."kind" = 'digital_key' AND o."deleted_at" IS NULL
      AND o."digital_approved_at" IS NOT NULL
      AND (o."digital_low_keys_at" IS NOT NULL OR EXISTS (
        SELECT 1 FROM "digital"."license_key" k2 WHERE k2."offer_id" = o."id"))
    LIMIT ${BATCH}`);
  let marked = 0;
  let cleared = 0;
  for (const c of counts) {
    const free = Number(c.free);
    if (free > DIGITAL_LOW_KEYS) {
      if (c.markedAt) {
        await prisma.offer.update({ where: { id: c.offerId }, data: { digitalLowKeysAt: null } });
        cleared += 1;
      }
      continue;
    }
    if (c.markedAt) continue;
    marked += await prisma.$transaction(async (tx) => {
      const done = await tx.offer.updateMany({
        where: { id: c.offerId, digitalLowKeysAt: null },
        data: { digitalLowKeysAt: now },
      });
      if (done.count === 0) return 0;
      const offer = await tx.offer.findUniqueOrThrow({
        where: { id: c.offerId },
        select: { sellerId: true, variantId: true },
      });
      const seller = await tx.seller.findUniqueOrThrow({
        where: { id: offer.sellerId },
        select: { accountId: true },
      });
      const variant = await tx.variant.findUniqueOrThrow({
        where: { id: offer.variantId },
        select: { product: { select: { titleI18n: true } } },
      });
      const payload: DigitalLowKeysPayload = {
        accountId: seller.accountId,
        sellerId: offer.sellerId,
        offerId: c.offerId,
        title: titleOf(variant.product.titleI18n),
        keysLeft: free,
      };
      await tx.sellerOutbox.create({
        data: {
          aggregateType: 'offer',
          aggregateId: c.offerId,
          eventType: DomainEvent.DIGITAL_LOW_KEYS,
          payload,
        },
      });
      return 1;
    });
  }
  return { lowKeys: marked, lowKeysCleared: cleared };
}

/**
 * DG-P8 / DG-T29: deletes the stored copy of a version no buyer can reach: removed by the seller,
 * replaced by a newer checked version, or on an offer the seller deleted once the last buyer's
 * year ended 30 days ago. The row stays (download log) with `deleted_at`.
 */
async function deleteFiles(deps: DigitalAccessSweepDeps, now: Date): Promise<number> {
  const graceEnd = new Date(now.getTime() - LINK_GRACE_MS);
  const keepUntil = new Date(now.getTime() - DIGITAL_FILE_KEEP_DAYS * DAY_MS);
  const rows = await deps.prisma.$queryRaw<{ id: string; storageKey: string }[]>(Prisma.sql`
    SELECT f."id", f."storage_key" AS "storageKey" FROM "digital"."file" f
    JOIN "inventory"."offer" o ON o."id" = f."offer_id"
    WHERE f."deleted_at" IS NULL AND (
      (f."delete_after" IS NOT NULL AND f."delete_after" <= ${graceEnd})
      OR (f."replaced_at" IS NOT NULL AND f."replaced_at" <= ${graceEnd} AND EXISTS (
        SELECT 1 FROM "digital"."file" n
        WHERE n."root_id" = f."root_id" AND n."version" > f."version" AND n."scan_status" = 'clean'))
      OR (o."deleted_at" IS NOT NULL AND o."deleted_at" <= ${graceEnd} AND NOT EXISTS (
        SELECT 1 FROM "digital"."access" a
        JOIN "orders"."order_line" l ON l."id" = a."order_line_id"
        WHERE l."offer_id" = o."id" AND a."kind" = 'file'
          AND (a."status" IN ('active', 'blocked') OR a."ends_at" > ${keepUntil})))
    )
    ORDER BY f."created_at" LIMIT ${BATCH}`);
  let deleted = 0;
  for (const f of rows) {
    if (!(await deps.removeFile(f.storageKey))) {
      deps.logger.warn({ fileId: f.id }, 'digital file could not be deleted; tried again next run');
      continue;
    }
    await deps.prisma.digitalFile.update({ where: { id: f.id }, data: { deletedAt: now } });
    deleted += 1;
  }
  return deleted;
}

function titleOf(snapshot: Prisma.JsonValue): string {
  if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
    const en = snapshot['en'];
    if (typeof en === 'string') return en;
  }
  return '';
}
