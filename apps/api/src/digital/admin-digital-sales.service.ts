import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import type { Actor } from '@shopnetic/auth';
import {
  DIGITAL_DOWNLOADS_ADDED,
  DIGITAL_DOWNLOADS_PER_FILE,
  type AdminAccessBlockRequest,
  type AdminAddDownloadsRequest,
  type AdminDigitalEvent,
  type AdminDigitalSale,
  type AdminDigitalSaleDetail,
  type AdminDigitalSaleListQuery,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { lineTitle } from '../orders/line-title.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { downloadableFiles } from './buyer-digital.service.js';

const notFound = (): AppError =>
  new AppError('DIGITAL_ACCESS_NOT_FOUND', 404, { detail: 'item not found' });
const stale = (): AppError =>
  new AppError('CONFLICT', 409, { detail: 'the item changed; reload and try again' });
const wrongState = (status: string): AppError =>
  new AppError('DIGITAL_ACCESS_STATE', 409, {
    detail: 'this cannot be done for the item now',
    extra: { reason: status },
  });

const saleInclude = {
  buyer: { select: { email: true } },
  licenseKey: { select: { last4: true } },
  allowances: true,
  orderLine: {
    select: {
      offerId: true,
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
} satisfies Prisma.DigitalAccessInclude;
type SaleRow = Prisma.DigitalAccessGetPayload<{ include: typeof saleInclude }>;

/**
 * plan/51 DG5 (DG-T54 to DG-T56): staff look at digital sales, add downloads and block access.
 * Staff never see a key value; every change is in the access log and the audit log.
 */
@Injectable()
export class AdminDigitalSalesService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    audit: AuditService,
  ) {
    this.record = auditRecordFor(audit, 'digital_access');
  }

  async list(
    query: AdminDigitalSaleListQuery,
  ): Promise<{ items: AdminDigitalSale[]; nextCursor: string | null }> {
    const q = query.q?.trim();
    const where: Prisma.DigitalAccessWhereInput = {
      ...(query.status === 'all' ? {} : { status: query.status }),
      ...(q
        ? {
            OR: [
              {
                orderLine: {
                  subOrder: { order: { orderNumber: { contains: q, mode: 'insensitive' } } },
                },
              },
              { buyer: { email: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.digitalAccess.findMany({
      where,
      include: saleInclude,
      orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    return {
      items: await this.views(page),
      nextCursor: rows.length > query.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  }

  async detail(accessId: string): Promise<AdminDigitalSaleDetail> {
    const row = await this.prisma.digitalAccess.findUnique({
      where: { id: accessId },
      include: saleInclude,
    });
    if (!row) throw notFound();
    const [sale] = await this.views([row]);
    if (!sale) throw notFound();
    return { ...sale, events: await this.events(accessId) };
  }

  /** DG-T55: 10 more downloads of one file, or of every file of the item. */
  async addDownloads(
    accessId: string,
    body: AdminAddDownloadsRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<AdminDigitalSaleDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, accessId, body.expectedUpdatedAt);
      if (row.kind !== 'file' || row.status !== 'active') throw wrongState(row.status);
      const files = downloadableFiles(
        await tx.digitalFile.findMany({ where: { offerId: row.orderLine.offerId } }),
      );
      const targets = body.fileRootId ? files.filter((f) => f.rootId === body.fileRootId) : files;
      if (targets.length === 0) {
        throw new AppError('DIGITAL_FILE_NOT_FOUND', 404, { detail: 'file not found' });
      }
      const before: Record<string, number> = {};
      const after: Record<string, number> = {};
      for (const f of targets) {
        const current = row.allowances.find((a) => a.fileRootId === f.rootId);
        const left = current?.downloadsLeft ?? DIGITAL_DOWNLOADS_PER_FILE;
        before[f.rootId] = left;
        after[f.rootId] = left + DIGITAL_DOWNLOADS_ADDED;
        await tx.digitalDownloadAllowance.upsert({
          where: { accessId_fileRootId: { accessId, fileRootId: f.rootId } },
          create: {
            accessId,
            fileRootId: f.rootId,
            downloadsLeft: DIGITAL_DOWNLOADS_PER_FILE + DIGITAL_DOWNLOADS_ADDED,
          },
          update: { downloadsLeft: { increment: DIGITAL_DOWNLOADS_ADDED } },
        });
        await tx.digitalAccessEvent.create({
          data: {
            accessId,
            kind: 'downloads_added',
            fileId: f.id,
            actorType: 'staff',
            actorAccountId: actor.accountId,
            note: body.note,
          },
        });
      }
      await tx.digitalAccess.update({ where: { id: accessId }, data: { updatedAt: new Date() } });
      await this.record(
        actor,
        'digital.downloads_added',
        accessId,
        meta,
        { before: { downloadsLeft: before }, after: { downloadsLeft: after }, reason: body.note },
        tx,
      );
    });
    return this.detail(accessId);
  }

  /** DG-T56: staff block a unit with a note; the buyer sees "Not available". */
  async block(
    accessId: string,
    body: AdminAccessBlockRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<AdminDigitalSaleDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, accessId, body.expectedUpdatedAt);
      if (row.status !== 'active') throw wrongState(row.status);
      await tx.digitalAccess.update({
        where: { id: accessId },
        data: { status: 'blocked', statusNote: body.note },
      });
      await this.logChange(tx, accessId, 'blocked', actor, body.note);
      await this.record(
        actor,
        'digital.access_blocked',
        accessId,
        meta,
        { before: { status: 'active' }, after: { status: 'blocked' }, reason: body.note },
        tx,
      );
    });
    return this.detail(accessId);
  }

  /** DG-T56: open a blocked unit again; not while a chargeback is open (DG-T50). */
  async unblock(
    accessId: string,
    body: AdminAccessBlockRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<AdminDigitalSaleDetail> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, accessId, body.expectedUpdatedAt);
      if (row.status !== 'blocked') throw wrongState(row.status);
      const open = await tx.chargeback.count({
        where: { subOrderId: row.orderLine.subOrder.id, closedAt: null },
      });
      if (open > 0) {
        throw new AppError('DIGITAL_CHARGEBACK_OPEN', 409, {
          detail: 'a chargeback is open; the bank decides first',
        });
      }
      await tx.digitalAccess.update({
        where: { id: accessId },
        data: { status: 'active', statusNote: null },
      });
      await this.logChange(tx, accessId, 'unblocked', actor, body.note);
      await this.record(
        actor,
        'digital.access_unblocked',
        accessId,
        meta,
        {
          before: { status: 'blocked', note: row.statusNote },
          after: { status: 'active' },
          reason: body.note,
        },
        tx,
      );
    });
    return this.detail(accessId);
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /** Locks the unit (the buyer's link and refund lock it too) and checks it did not change. */
  private async lock(
    tx: Prisma.TransactionClient,
    accessId: string,
    expectedUpdatedAt: string,
  ): Promise<SaleRow> {
    await tx.$queryRaw`SELECT id FROM digital.access WHERE id = ${accessId}::uuid FOR UPDATE`;
    const row = await tx.digitalAccess.findUnique({
      where: { id: accessId },
      include: saleInclude,
    });
    if (!row) throw notFound();
    if (row.updatedAt.toISOString() !== expectedUpdatedAt) throw stale();
    return row;
  }

  private async logChange(
    tx: Prisma.TransactionClient,
    accessId: string,
    kind: 'blocked' | 'unblocked',
    actor: Actor,
    note: string,
  ): Promise<void> {
    await tx.digitalAccessEvent.create({
      data: { accessId, kind, actorType: 'staff', actorAccountId: actor.accountId, note },
    });
  }

  private async views(rows: readonly SaleRow[]): Promise<AdminDigitalSale[]> {
    if (rows.length === 0) return [];
    const offerIds = [
      ...new Set(rows.filter((r) => r.kind === 'file').map((r) => r.orderLine.offerId)),
    ];
    const versions =
      offerIds.length === 0
        ? []
        : await this.prisma.digitalFile.findMany({ where: { offerId: { in: offerIds } } });
    const filesByOffer = new Map<string, typeof versions>();
    for (const v of versions)
      filesByOffer.set(v.offerId, [...(filesByOffer.get(v.offerId) ?? []), v]);
    const subIds = [...new Set(rows.map((r) => r.orderLine.subOrder.id))];
    const open = await this.prisma.chargeback.findMany({
      where: { subOrderId: { in: subIds }, closedAt: null },
      select: { subOrderId: true },
    });
    const chargebacks = new Set(open.map((c) => c.subOrderId));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      statusNote: r.statusNote,
      chargebackOpen: chargebacks.has(r.orderLine.subOrder.id),
      orderId: r.orderLine.subOrder.order.id,
      orderNumber: r.orderLine.subOrder.order.orderNumber,
      subOrderId: r.orderLine.subOrder.id,
      unitNo: r.unitNo,
      title: lineTitle(r.orderLine.titleSnapshot),
      sellerName: r.orderLine.subOrder.sellerNameSnapshot,
      buyerEmail: r.buyer.email,
      releasedAt: r.releasedAt.toISOString(),
      endsAt: r.endsAt?.toISOString() ?? null,
      firstUsedAt: r.firstUsedAt?.toISOString() ?? null,
      refunded: r.refundId !== null || r.status === 'refunded',
      keyLast4: r.licenseKey?.last4 ?? null,
      files:
        r.kind === 'file'
          ? downloadableFiles(filesByOffer.get(r.orderLine.offerId) ?? []).map((f) => ({
              rootId: f.rootId,
              name: f.name,
              downloadsLeft:
                r.allowances.find((a) => a.fileRootId === f.rootId)?.downloadsLeft ??
                DIGITAL_DOWNLOADS_PER_FILE,
            }))
          : [],
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async events(accessId: string): Promise<AdminDigitalEvent[]> {
    const rows = await this.prisma.digitalAccessEvent.findMany({
      where: { accessId },
      include: { file: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const actorIds = [
      ...new Set(rows.flatMap((r) => (r.actorAccountId ? [r.actorAccountId] : []))),
    ];
    const accounts =
      actorIds.length === 0
        ? []
        : await this.prisma.account.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, email: true },
          });
    const emails = new Map(accounts.map((a) => [a.id, a.email]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      at: r.createdAt.toISOString(),
      actorType: r.actorType,
      actorEmail: r.actorAccountId ? (emails.get(r.actorAccountId) ?? null) : null,
      fileName: r.file?.name ?? null,
      note: r.note,
    }));
  }
}
