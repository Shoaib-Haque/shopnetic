import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  LABEL_ATTENTION_FAILED_HOURS,
  labelAttentionReasonSchema,
  labelFailureCodeSchema,
  trackingStatusSchema,
  type AdminLabelList,
  type AdminLabelListQuery,
  type AdminLabelRow,
  type CarrierBill,
  type LabelAttentionReason,
  type LabelCorrection,
  type LostByCarrier,
  type MarkLabelChecked,
  type SwitchToOwnStaff,
} from '@shopnetic/contracts';
import { carrierOwedMinor } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Admin "Labels" (plan/50 SH-T55): every label with its cost and the buyer's shipping fee, and
 * "Needs attention": failed for 24 hours with no newer label for the box, too expensive, a second
 * label of the same rate, void refused. Corrections, bills and "own staff" need `shipping:manage`.
 */
@Injectable()
export class LabelsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelOperationsService,
  ) {}

  async list(query: AdminLabelListQuery, now: Date = new Date()): Promise<AdminLabelList> {
    const cutoff24h = new Date(now.getTime() - LABEL_ATTENTION_FAILED_HOURS * 3_600_000);
    const cutoff7d = new Date(now.getTime() - 7 * 86_400_000);
    const where: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.cursor) where.push(Prisma.sql`l."id" < ${query.cursor}::uuid`);
    if (query.status) where.push(Prisma.sql`l."status"::text = ${query.status}`);
    if (query.carrier) where.push(Prisma.sql`l."carrier" = ${query.carrier}`);
    if (query.day) {
      const from = new Date(`${query.day}T00:00:00.000Z`);
      const to = new Date(from.getTime() + 86_400_000);
      where.push(Prisma.sql`l."created_at" >= ${from} AND l."created_at" < ${to}`);
    }
    if (query.attention) where.push(attentionSql(cutoff24h, cutoff7d));
    if (query.attentionReason) {
      where.push(Prisma.sql`${attentionReasonSql(cutoff24h, cutoff7d)} = ${query.attentionReason}`);
    }
    const ids = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT l."id" FROM "shipping"."label" l
      WHERE ${Prisma.join(where, ' AND ')}
      ORDER BY l."id" DESC
      LIMIT ${query.limit + 1}`);
    const page = ids.slice(0, query.limit).map((r) => r.id);
    const flagged = await this.prisma.$queryRaw<{ id: string; reason: string | null }[]>(Prisma.sql`
      SELECT l."id", ${attentionReasonSql(cutoff24h, cutoff7d)} AS "reason"
      FROM "shipping"."label" l
      WHERE l."id" = ANY(${page}::uuid[]) AND ${attentionSql(cutoff24h, cutoff7d)}`);
    const reasonOf = new Map<string, LabelAttentionReason>();
    for (const row of flagged) {
      const parsed = labelAttentionReasonSchema.safeParse(row.reason);
      if (parsed.success) reasonOf.set(row.id, parsed.data);
    }
    const rows = await this.prisma.shippingLabel.findMany({
      where: { id: { in: page } },
      orderBy: { id: 'desc' },
    });
    const [subs, boxes, returns] = await Promise.all([
      this.prisma.subOrder.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.subOrderId))] } },
        select: {
          id: true,
          orderId: true,
          shippingMinor: true,
          sellerNameSnapshot: true,
          order: { select: { orderNumber: true } },
        },
      }),
      this.prisma.parcel.findMany({
        where: { id: { in: rows.flatMap((r) => (r.parcelId === null ? [] : [r.parcelId])) } },
        select: { id: true, boxNo: true, status: true },
      }),
      this.prisma.returnRequest.findMany({
        where: { id: { in: rows.flatMap((r) => (r.returnId === null ? [] : [r.returnId])) } },
        select: { id: true, returnNumber: true },
      }),
    ]);
    const returnNumberOf = new Map(returns.map((r) => [r.id, r.returnNumber]));
    const subOf = new Map(subs.map((s) => [s.id, s]));
    const boxOf = new Map(boxes.map((b) => [b.id, b]));
    const items = rows.flatMap((r): AdminLabelRow[] => {
      const sub = subOf.get(r.subOrderId);
      if (!sub) return [];
      const box = r.parcelId === null ? undefined : boxOf.get(r.parcelId);
      const failure = labelFailureCodeSchema.safeParse(r.failureCode);
      const parsedTracking = r.trackingStatus
        ? trackingStatusSchema.safeParse(r.trackingStatus)
        : null;
      const attentionReason = reasonOf.get(r.id) ?? null;
      const isAtt = attentionReason !== null;
      return [
        {
          id: r.id,
          kind: r.kind,
          status: r.status,
          parcelId: r.parcelId,
          boxNo: box?.boxNo ?? null,
          returnNumber: r.returnId === null ? null : (returnNumberOf.get(r.returnId) ?? null),
          subOrderId: r.subOrderId,
          orderId: sub.orderId,
          orderNumber: sub.order.orderNumber,
          sellerId: r.sellerId,
          shopName: sub.sellerNameSnapshot,
          carrier: r.carrier,
          service: r.service,
          estDays: r.estDays,
          trackingNo: r.trackingNo,
          costMinor: Number(r.costMinor),
          shippingFeeMinor: Number(sub.shippingMinor),
          weightG: r.weightG,
          failureCode: failure.success ? failure.data : null,
          tries: r.tries,
          attention: isAtt,
          attentionReason,
          trackingStatus: parsedTracking?.success ? parsedTracking.data : null,
          trackingSubstatus: r.trackingSubstatus,
          firstScanAt: r.firstScanAt?.toISOString() ?? null,
          lastEventAt: r.lastEventAt?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString(),
          boughtAt: r.boughtAt?.toISOString() ?? null,
          failedAt: r.failedAt?.toISOString() ?? null,
          voidRequestedAt: r.voidRequestedAt?.toISOString() ?? null,
          voidedAt: r.voidedAt?.toISOString() ?? null,
        },
      ];
    });
    const [counted, owedMinor] = await Promise.all([
      this.prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
        SELECT count(*) AS n FROM "shipping"."label" l WHERE ${attentionSql(cutoff24h, cutoff7d)}`),
      carrierOwedMinor(this.prisma),
    ]);
    return {
      items,
      nextCursor: ids.length > query.limit ? (page.at(-1) ?? null) : null,
      attentionCount: Number(counted[0]?.n ?? 0n),
      owedMinor: Number(owedMinor),
    };
  }

  /** Admin void of a bought label whose box has not left (SH-T49). */
  async void(labelId: string, actor: Actor): Promise<void> {
    const label = await this.prisma.shippingLabel.findUnique({
      where: { id: labelId },
      select: { parcelId: true, status: true },
    });
    if (!label) throw new AppError('LABEL_NOT_FOUND', 404, { detail: 'label not found' });
    if (label.status !== 'bought' || label.parcelId === null) {
      throw AppError.conflict('CONFLICT', `the label is ${label.status}`);
    }
    await this.labels.void(label.parcelId, staff(actor));
  }

  async correction(labelId: string, body: LabelCorrection, actor: Actor): Promise<string> {
    return this.labels.correction(labelId, body, staff(actor));
  }

  async bill(body: CarrierBill, actor: Actor): Promise<string> {
    return this.labels.bill(body, staff(actor));
  }

  async ownStaff(boxId: string, body: SwitchToOwnStaff, actor: Actor): Promise<void> {
    await this.labels.switchToOwnStaff(boxId, staff(actor), body.note);
  }

  async lostByCarrier(
    boxId: string,
    body: LostByCarrier,
    actor: Actor,
    meta: { ip?: string; correlationId?: string } = {},
  ): Promise<{ boxId: string; sellerCompensationMinor: number }> {
    const res = await this.labels.lostByCarrier(boxId, body.note, body.expectedUpdatedAt, {
      type: 'staff',
      accountId: actor.accountId,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    });
    return {
      boxId: res.boxId,
      sellerCompensationMinor: Number(res.sellerCompensationMinor),
    };
  }

  async markChecked(
    labelId: string,
    body: MarkLabelChecked,
    actor: Actor,
    meta: { ip?: string; correlationId?: string } = {},
  ): Promise<{ labelId: string; clearedReason: string }> {
    return this.labels.markChecked(labelId, body.note, {
      type: 'staff',
      accountId: actor.accountId,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    });
  }
}

function staff(actor: Actor): { type: 'staff'; accountId: string } {
  return { type: 'staff', accountId: actor.accountId };
}

/**
 * Single SQL source of truth for "Needs attention" and its reason (SH-T55, SH-T62, SH-T65,
 * SH5a-fix L2). Priority order matches operational severity.
 */
export function attentionReasonSql(cutoff24h: Date, cutoff7d: Date): Prisma.Sql {
  return Prisma.sql`(
    CASE
      WHEN l."failure_code" = 'scan_after_void' THEN 'scan_after_void'
      WHEN l."failure_code" = 'scan_after_close' THEN 'scan_after_close'
      WHEN l."failure_code" = 'carrier_problem' THEN 'carrier_problem'
      WHEN l."status" = 'void_refused' THEN 'void_refused'
      WHEN l."failure_code" = 'duplicate' AND l."status" = 'void_pending' THEN 'duplicate'
      WHEN l."kind" = 'return'
        AND l."status" = 'failed'
        AND l."failure_code" NOT IN ('duplicate', 'cancelled')
        AND NOT EXISTS (
          SELECT 1 FROM "shipping"."label" n
          WHERE n."return_id" = l."return_id" AND n."kind" = 'return'
            AND n."created_at" > l."created_at"
        )
        AND EXISTS (
          SELECT 1 FROM "orders"."return_request" r
          WHERE r."id" = l."return_id" AND r."way" = 'carrier' AND r."status" = 'approved'
            AND r."approved_at" <= ${cutoff24h}
        ) THEN 'return_label_failed'
      WHEN l."status" = 'failed'
        AND l."kind" <> 'return'
        AND l."failure_code" = 'too_expensive'
        AND NOT EXISTS (
          SELECT 1 FROM "shipping"."label" n
          WHERE (n."parcel_id" = l."parcel_id" OR (n."return_id" = l."return_id" AND n."kind" = l."kind"))
            AND n."created_at" > l."created_at"
        ) THEN 'too_expensive'
      WHEN l."status" = 'failed'
        AND l."kind" <> 'return'
        AND l."failed_at" <= ${cutoff24h}
        AND NOT EXISTS (
          SELECT 1 FROM "shipping"."label" n
          WHERE (n."parcel_id" = l."parcel_id" OR (n."return_id" = l."return_id" AND n."kind" = l."kind"))
            AND n."created_at" > l."created_at"
        ) THEN 'failed_stale'
      WHEN l."status" = 'bought'
        AND EXISTS (
          SELECT 1 FROM "orders"."parcel" p
          WHERE p."id" = l."parcel_id"
            AND p."status" = 'packed'
            AND l."first_scan_at" IS NULL
            AND l."bought_at" <= ${cutoff7d}
        ) THEN 'no_scan'
      WHEN l."status" = 'bought'
        AND l."kind" = 'send_back'
        AND l."first_scan_at" IS NULL
        AND l."bought_at" <= ${cutoff7d}
        AND EXISTS (
          SELECT 1 FROM "orders"."return_request" r
          WHERE r."id" = l."return_id" AND r."status" = 'sending_back'
        ) THEN 'no_scan'
      WHEN l."status" = 'bought'
        AND EXISTS (
          SELECT 1 FROM "orders"."parcel" p
          WHERE p."id" = l."parcel_id"
            AND p."status" = 'picked_up'
            AND l."last_event_at" <= ${cutoff7d}
        ) THEN 'no_news'
      ELSE NULL
    END
  )`;
}

/** Boolean filter built directly from `attentionReasonSql` (one source of truth, SH5a-fix L2). */
export function attentionSql(cutoff24h: Date, cutoff7d: Date): Prisma.Sql {
  return Prisma.sql`(${attentionReasonSql(cutoff24h, cutoff7d)} IS NOT NULL)`;
}
