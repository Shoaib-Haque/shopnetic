import { Inject, Injectable, Optional, forwardRef } from '@nestjs/common';
import { Prisma, restoreHealthCaseOffers } from '@shopnetic/db';
import { Permission, can, type Actor } from '@shopnetic/auth';
import {
  SELLER_APPEAL_FILE_MAX_BYTES,
  SELLER_HEALTH_STEP_DAYS,
  healthRatePct,
  sellerHealthMetricKeySchema,
  type AdminSellerAppealListQuery,
  type AdminSellerAppealRow,
  type AdminSellerHealthCase,
  type AdminSellerHealthDetail,
  type AdminSellerHealthList,
  type AdminSellerHealthListQuery,
  type AdminSellerHealthRow,
  type AdminSellerHealthTab,
  type CreateSellerAppealRequest,
  type DecideSellerAppealRequest,
  type SellerAppealFile,
  type SellerAppealKind,
  type SellerAppealUploadUrlRequest,
  type SellerAppealUploadUrlResponse,
  type SellerAppealView,
  type SellerHealthCaseAction,
  type SellerHealthMetricKey,
  type SellerHealthNoticePayload,
  type SellerHealthStanding,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { requestMeta } from '../common/request-meta.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isPdfMagicBytes } from '../storage/message-attachment.js';
import { StorageService } from '../storage/storage.service.js';
import { SellerHealthService } from './seller-health.service.js';
import { SellerService } from './seller.service.js';

type RequestMeta = ReturnType<typeof requestMeta>;
type Tx = Prisma.TransactionClient;
type CaseRow = Prisma.SellerHealthCaseGetPayload<{
  include: { _count: { select: { hiddenOffers: true } } };
}>;

const DAY = 86_400_000;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function metricKeys(raw: readonly string[]): SellerHealthMetricKey[] {
  return raw.flatMap((m) => {
    const r = sellerHealthMetricKeySchema.safeParse(m);
    return r.success ? [r.data] : [];
  });
}

function caseView(c: CaseRow): AdminSellerHealthCase {
  return {
    id: c.id,
    status: c.status,
    metrics: metricKeys(c.metrics),
    openedAt: c.openedAt.toISOString(),
    hiddenAt: iso(c.hiddenAt),
    suggestedAt: iso(c.suggestedAt),
    suspendedAt: iso(c.suspendedAt),
    goodSince: isoDay(c.goodSince),
    hiddenOfferCount: c._count.hiddenOffers,
    updatedAt: c.updatedAt.toISOString(),
  };
}

function storedFiles(raw: Prisma.JsonValue): SellerAppealFile[] {
  return Array.isArray(raw)
    ? raw.flatMap((f) => {
        if (!f || typeof f !== 'object' || Array.isArray(f)) return [];
        const { key, name, contentType, size } = f;
        if (typeof key !== 'string' || typeof name !== 'string' || typeof size !== 'number')
          return [];
        if (
          contentType !== 'application/pdf' &&
          contentType !== 'image/jpeg' &&
          contentType !== 'image/png'
        )
          return [];
        return [{ key, name, contentType, size }];
      })
    : [];
}

/** Real type from the first bytes: PDF, JPEG or PNG only (SD-P4). */
function sniff(bytes: Uint8Array): SellerAppealFile['contentType'] | null {
  if (isPdfMagicBytes(bytes)) return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  return null;
}

/**
 * plan/53 SD1: the seller's standing (case, appeal) and the staff side of the ladder
 * (SD-D2, SD-D9, SD-P3, SD-P4, SD-P10, SD-P12).
 */
@Injectable()
export class SellerHealthCaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly health: SellerHealthService,
    @Inject(forwardRef(() => SellerService)) private readonly sellers: SellerService,
    @Optional()
    @Inject(forwardRef(() => BuyboxService))
    private readonly buybox?: BuyboxService,
  ) {}

  // Seller side ------------------------------------------------------------------------------

  /** The action an appeal is about now, and its key (SD-D9: one appeal per action). */
  private async currentAction(
    sellerId: string,
  ): Promise<{ kind: SellerAppealKind; ref: string; caseId: string | null } | null> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { status: true, suspendedAt: true },
    });
    const open = await this.prisma.sellerHealthCase.findFirst({
      where: { sellerId, closedAt: null },
      select: { id: true, status: true },
    });
    if (seller?.status === 'suspended' && seller.suspendedAt) {
      return {
        kind: 'suspension',
        ref: `suspension:${seller.suspendedAt.toISOString()}`,
        caseId: open?.id ?? null,
      };
    }
    if (
      seller?.status === 'approved' &&
      open &&
      (open.status === 'offers_hidden' || open.status === 'suggested')
    ) {
      return { kind: 'offers_hidden', ref: open.id, caseId: open.id };
    }
    return null;
  }

  private appealView(a: {
    id: string;
    kind: SellerAppealKind;
    status: SellerAppealView['status'];
    text: string;
    files: Prisma.JsonValue;
    staffNote: string | null;
    createdAt: Date;
    decidedAt: Date | null;
  }): SellerAppealView {
    return {
      id: a.id,
      kind: a.kind,
      status: a.status,
      text: a.text,
      files: storedFiles(a.files).map(({ name, contentType, size }) => ({
        name,
        contentType,
        size,
      })),
      staffNote: a.staffNote,
      createdAt: a.createdAt.toISOString(),
      decidedAt: iso(a.decidedAt),
    };
  }

  async standing(sellerId: string): Promise<SellerHealthStanding> {
    const open = await this.prisma.sellerHealthCase.findFirst({
      where: { sellerId, closedAt: null },
      include: { _count: { select: { hiddenOffers: true } } },
    });
    const action = await this.currentAction(sellerId);
    const appeal = action
      ? await this.prisma.sellerAppeal.findUnique({
          where: {
            sellerId_kind_actionRef: { sellerId, kind: action.kind, actionRef: action.ref },
          },
        })
      : // The last answered appeal stays visible until a new action starts.
        await this.prisma.sellerAppeal.findFirst({
          where: { sellerId, createdAt: { gte: new Date(Date.now() - 30 * DAY) } },
          orderBy: { createdAt: 'desc' },
        });
    const step =
      open === null
        ? null
        : open.status === 'warning'
          ? 'warning'
          : open.status === 'suspended'
            ? 'suspended'
            : 'offers_hidden';
    return {
      case:
        open && step
          ? {
              id: open.id,
              step,
              metrics: metricKeys(open.metrics),
              openedAt: open.openedAt.toISOString(),
              hiddenAt: iso(open.hiddenAt),
              hideOn:
                open.status === 'warning'
                  ? isoDay(new Date(open.openedAt.getTime() + SELLER_HEALTH_STEP_DAYS * DAY))
                  : null,
              goodSince: isoDay(open.goodSince),
              hiddenOfferCount: open._count.hiddenOffers,
            }
          : null,
      appeal: appeal ? this.appealView(appeal) : null,
      appealable: action && !appeal ? action.kind : null,
    };
  }

  async appealUploadUrl(
    sellerId: string,
    req: SellerAppealUploadUrlRequest,
  ): Promise<SellerAppealUploadUrlResponse> {
    if (!(await this.currentAction(sellerId))) {
      throw new AppError('SELLER_APPEAL_NOT_ALLOWED', 409, { detail: 'Nothing to appeal now' });
    }
    const { uploadUrl, fileKey } = await this.storage.createUploadUrl({
      ownerType: 'appeal',
      ownerId: sellerId,
      fileName: req.fileName,
      contentType: req.contentType,
      isPrivate: true,
    });
    return { uploadUrl, fileKey };
  }

  async createAppeal(
    sellerId: string,
    input: CreateSellerAppealRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SellerHealthStanding> {
    const action = await this.currentAction(sellerId);
    if (!action || action.kind !== input.kind) {
      throw new AppError('SELLER_APPEAL_NOT_ALLOWED', 409, { detail: 'Nothing to appeal now' });
    }
    const files: SellerAppealFile[] = [];
    for (const f of input.files) {
      if (!f.key.startsWith(`appeal/${sellerId}/`)) {
        throw new AppError('SELLER_APPEAL_FILE_INVALID', 422, { detail: 'File is not yours' });
      }
      const size = await this.storage.fileSize(f.key);
      const head = await this.storage.readHeaderBytes(f.key, 16);
      const type = head ? sniff(head) : null;
      if (size === null || size === 0 || size > SELLER_APPEAL_FILE_MAX_BYTES || !type) {
        throw new AppError('SELLER_APPEAL_FILE_INVALID', 422, {
          detail: 'Each file must be a PDF, JPG or PNG up to 10 MB',
        });
      }
      files.push({ key: f.key, name: f.name, contentType: type, size });
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.sellerAppeal.create({
          data: {
            sellerId,
            caseId: action.caseId,
            kind: action.kind,
            actionRef: action.ref,
            text: input.text,
            files,
            createdBy: actor.accountId,
          },
        });
        await this.audit.record(
          {
            actorAccountId: actor.accountId,
            action: 'seller.appeal_sent',
            targetType: 'seller_appeal',
            targetId: created.id,
            after: { sellerId, kind: action.kind, files: files.length },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new AppError('SELLER_APPEAL_ALREADY_SENT', 409, {
          detail: 'An appeal for this action was already sent',
        });
      }
      throw err;
    }
    return this.standing(sellerId);
  }

  // Staff side -------------------------------------------------------------------------------

  async adminDetail(sellerId: string, actor: Actor): Promise<AdminSellerHealthDetail> {
    const base = await this.health.forSeller(sellerId);
    const open = await this.prisma.sellerHealthCase.findFirst({
      where: { sellerId, closedAt: null },
      include: { _count: { select: { hiddenOffers: true } } },
    });
    return {
      ...base,
      case: open ? caseView(open) : null,
      canManage: can(actor, Permission.SELLER_HEALTH_MANAGE),
    };
  }

  /**
   * "Seller health" list (SD-P10). Every seller that can still have orders, with its latest
   * day and open case; filtered, sorted and paged here (one row per seller, a few thousand).
   */
  async list(q: AdminSellerHealthListQuery): Promise<AdminSellerHealthList> {
    const sellers = await this.prisma.seller.findMany({
      where: { deletedAt: null, status: { in: ['approved', 'suspended', 'offboarding'] } },
      select: { id: true, legalName: true, status: true, shop: { select: { displayName: true } } },
    });
    const ids = sellers.map((s) => s.id);
    const latest =
      ids.length === 0
        ? []
        : await this.prisma.$queryRaw<
            Array<{
              seller_id: string;
              day: Date;
              level: AdminSellerHealthRow['level'];
              odr_defects: number;
              odr_orders: number;
              lsr_late: number;
              lsr_shipped: number;
              cr_cancelled: number;
              cr_orders: number;
              vtr_scanned: number;
              vtr_labels: number;
            }>
          >(Prisma.sql`
            SELECT DISTINCT ON (seller_id) seller_id, day, level, odr_defects, odr_orders,
              lsr_late, lsr_shipped, cr_cancelled, cr_orders, vtr_scanned, vtr_labels
            FROM seller.health_day
            WHERE seller_id = ANY(${ids}::uuid[])
            ORDER BY seller_id, day DESC`);
    const cases = await this.prisma.sellerHealthCase.findMany({
      where: { closedAt: null, sellerId: { in: ids } },
      include: { _count: { select: { hiddenOffers: true } } },
    });
    const appeals = await this.prisma.sellerAppeal.findMany({
      where: { status: 'open', sellerId: { in: ids } },
      select: { id: true, sellerId: true },
    });
    const dayOf = new Map(latest.map((r) => [r.seller_id, r]));
    const caseOf = new Map(cases.map((c) => [c.sellerId, c]));
    const appealOf = new Map(appeals.map((a) => [a.sellerId, a.id]));

    const all: AdminSellerHealthRow[] = sellers.map((s) => {
      const d = dayOf.get(s.id);
      const c = caseOf.get(s.id);
      return {
        sellerId: s.id,
        name: s.shop?.displayName?.trim() || s.legalName,
        sellerStatus: s.status,
        asOf: d ? isoDay(d.day) : null,
        level: d?.level ?? 'not_enough',
        odr: d ? healthRatePct(d.odr_defects, d.odr_orders) : null,
        lsr: d ? healthRatePct(d.lsr_late, d.lsr_shipped) : null,
        cr: d ? healthRatePct(d.cr_cancelled, d.cr_orders) : null,
        vtr: d ? healthRatePct(d.vtr_scanned, d.vtr_labels) : null,
        case: c ? caseView(c) : null,
        openAppealId: appealOf.get(s.id) ?? null,
      };
    });

    const inTab = (r: AdminSellerHealthRow, tab: AdminSellerHealthTab): boolean => {
      switch (tab) {
        case 'all':
          return true;
        case 'poor':
        case 'at_risk':
          return r.level === tab;
        case 'warning':
        case 'offers_hidden':
        case 'suggested':
          return r.case?.status === tab;
      }
    };
    const counts = {
      all: 0,
      poor: 0,
      at_risk: 0,
      warning: 0,
      offers_hidden: 0,
      suggested: 0,
    } satisfies Record<AdminSellerHealthTab, number>;
    for (const r of all) {
      for (const tab of Object.keys(counts) as AdminSellerHealthTab[]) {
        if (inTab(r, tab)) counts[tab] += 1;
      }
    }

    const needle = q.q?.toLowerCase();
    const rows = all.filter(
      (r) => inTab(r, q.tab) && (!needle || r.name.toLowerCase().includes(needle)),
    );
    const sortKey = q.sort;
    rows.sort((a, b) => {
      if (sortKey === 'name') return a.name.localeCompare(b.name);
      const av = a[sortKey];
      const bv = b[sortKey];
      if (av === null && bv === null) return a.name.localeCompare(b.name);
      if (av === null) return 1;
      if (bv === null) return -1;
      // VTR: worst (lowest) first; others: worst (highest) first.
      return sortKey === 'vtr' ? av - bv : bv - av;
    });
    const start = q.cursor ?? 0;
    const page = rows.slice(start, start + q.limit);
    return {
      rows: page,
      nextCursor: start + q.limit < rows.length ? start + q.limit : null,
      counts,
    };
  }

  private async notice(
    tx: Tx,
    sellerId: string,
    n: Pick<SellerHealthNoticePayload, 'kind'> & Partial<SellerHealthNoticePayload>,
  ): Promise<void> {
    const seller = await tx.seller.findUnique({
      where: { id: sellerId },
      select: { accountId: true },
    });
    if (!seller) return;
    const payload: SellerHealthNoticePayload = {
      sellerId,
      accountId: seller.accountId,
      kind: n.kind,
      metrics: n.metrics ?? [],
      hideOn: n.hideOn ?? null,
      hiddenOfferCount: n.hiddenOfferCount ?? 0,
      note: n.note ?? null,
      appealKind: n.appealKind ?? null,
    };
    await tx.sellerOutbox.create({
      data: {
        aggregateType: 'seller',
        aggregateId: sellerId,
        eventType: DomainEvent.SELLER_HEALTH_NOTICE,
        payload,
      },
    });
  }

  /** Locks the open case and checks the edit guard. */
  private async lockOpenCase(tx: Tx, caseId: string, expectedUpdatedAt: string) {
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM seller.health_case WHERE id = ${caseId}::uuid FOR UPDATE`,
    );
    const c = await tx.sellerHealthCase.findUnique({ where: { id: caseId } });
    if (!c) throw new AppError('NOT_FOUND', 404, { detail: 'Health case not found' });
    if (c.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'The case changed; reload and try again');
    }
    if (c.closedAt !== null) {
      throw new AppError('SELLER_HEALTH_CASE_STATE', 409, { detail: 'The case is closed' });
    }
    return c;
  }

  private async recalc(tx: Tx, variantIds: readonly string[]): Promise<void> {
    if (!this.buybox) return;
    for (const v of variantIds) await this.buybox.recalculate(v, tx);
  }

  async caseAction(
    caseId: string,
    input: SellerHealthCaseAction,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<AdminSellerHealthDetail> {
    const now = new Date();
    const auditBase = {
      actorAccountId: actor.accountId,
      targetType: 'seller_health_case',
      targetId: caseId,
      reason: input.reason,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    };

    if (input.action === 'suspend') {
      const c = await this.prisma.$transaction((tx) =>
        this.lockOpenCase(tx, caseId, input.expectedUpdatedAt),
      );
      if (c.status === 'suspended') {
        throw new AppError('SELLER_HEALTH_CASE_STATE', 409, { detail: 'Already suspended' });
      }
      // The seller status path moves the case to `suspended` in its own transaction.
      await this.sellers.updateStatus(
        c.sellerId,
        { status: 'suspended', reason: input.reason },
        actor,
        meta,
      );
      await this.audit.record({
        ...auditBase,
        action: 'seller.health_suspended',
        after: { status: 'suspended' },
      });
      return this.adminDetail(c.sellerId, actor);
    }

    const sellerId = await this.prisma.$transaction(async (tx) => {
      const c = await this.lockOpenCase(tx, caseId, input.expectedUpdatedAt);
      if (input.action === 'keep_watching') {
        if (c.status !== 'suggested') {
          throw new AppError('SELLER_HEALTH_CASE_STATE', 409, { detail: 'Not in the queue' });
        }
        await tx.sellerHealthCase.update({
          where: { id: caseId },
          data: {
            status: 'offers_hidden',
            hiddenAt: now,
            suggestedAt: null,
            staffNote: input.reason,
          },
        });
        await this.audit.record(
          {
            ...auditBase,
            action: 'seller.health_keep_watching',
            before: { status: c.status },
            after: { status: 'offers_hidden' },
          },
          tx,
        );
        return c.sellerId;
      }
      // restore
      if (c.status === 'suspended') {
        throw new AppError('SELLER_HEALTH_CASE_STATE', 409, {
          detail: 'Reinstate the seller instead',
        });
      }
      const res = await restoreHealthCaseOffers(tx, caseId, now);
      await tx.sellerHealthCase.update({
        where: { id: caseId },
        data: {
          status: 'closed',
          closedAt: now,
          closeReason: 'staff_restored',
          closedBy: actor.accountId,
          staffNote: input.reason,
        },
      });
      await this.recalc(tx, res.variantIds);
      if (c.hiddenAt !== null) {
        await this.notice(tx, c.sellerId, { kind: 'offers_restored', hiddenOfferCount: res.count });
      }
      await this.audit.record(
        {
          ...auditBase,
          action: 'seller.health_restored',
          before: { status: c.status },
          after: { status: 'closed', restored: res.count },
        },
        tx,
      );
      return c.sellerId;
    });
    return this.adminDetail(sellerId, actor);
  }

  // Appeals (staff) --------------------------------------------------------------------------

  async listAppeals(
    q: AdminSellerAppealListQuery,
  ): Promise<{ rows: AdminSellerAppealRow[]; nextCursor: string | null }> {
    const items = await this.prisma.sellerAppeal.findMany({
      where: { status: q.status },
      orderBy: [{ createdAt: q.status === 'open' ? 'asc' : 'desc' }, { id: 'asc' }],
      take: q.limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: { seller: { select: { legalName: true, shop: { select: { displayName: true } } } } },
    });
    const page = items.slice(0, q.limit);
    return {
      rows: page.map((a) => ({
        id: a.id,
        sellerId: a.sellerId,
        sellerName: a.seller.shop?.displayName?.trim() || a.seller.legalName,
        kind: a.kind,
        status: a.status,
        text: a.text,
        files: storedFiles(a.files).map(({ name, contentType, size }, index) => ({
          name,
          contentType,
          size,
          index,
        })),
        staffNote: a.staffNote,
        caseId: a.caseId,
        createdAt: a.createdAt.toISOString(),
        decidedAt: iso(a.decidedAt),
        updatedAt: a.updatedAt.toISOString(),
      })),
      nextCursor: items.length > q.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async appealFileUrl(appealId: string, index: number, actor: Actor): Promise<{ viewUrl: string }> {
    const a = await this.prisma.sellerAppeal.findUnique({ where: { id: appealId } });
    const file = a ? storedFiles(a.files)[index] : undefined;
    if (!a || !file) throw new AppError('NOT_FOUND', 404, { detail: 'File not found' });
    await this.audit.record({
      actorAccountId: actor.accountId,
      action: 'seller.appeal_file_viewed',
      targetType: 'seller_appeal',
      targetId: appealId,
      after: { index },
    });
    return { viewUrl: await this.storage.createViewUrl(file.key, 300, file.name) };
  }

  async decideAppeal(
    appealId: string,
    input: DecideSellerAppealRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<AdminSellerAppealRow> {
    const now = new Date();
    const a = await this.prisma.sellerAppeal.findUnique({ where: { id: appealId } });
    if (!a) throw new AppError('NOT_FOUND', 404, { detail: 'Appeal not found' });
    if (a.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'The appeal changed; reload and try again');
    }
    if (a.status !== 'open') {
      throw AppError.conflict('CONFLICT', 'This appeal is already answered');
    }
    const accept = input.decision === 'accept';

    // Accepting a suspension appeal reinstates the seller first (own transaction); the status
    // path closes the case and brings the hidden offers back.
    if (accept && a.kind === 'suspension') {
      const seller = await this.prisma.seller.findUnique({
        where: { id: a.sellerId },
        select: { status: true },
      });
      if (seller?.status === 'suspended') {
        await this.sellers.updateStatus(
          a.sellerId,
          { status: 'approved', reason: input.note },
          actor,
          meta,
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      const n = await tx.sellerAppeal.updateMany({
        where: { id: appealId, status: 'open', updatedAt: a.updatedAt },
        data: {
          status: accept ? 'accepted' : 'rejected',
          staffNote: input.note,
          decidedBy: actor.accountId,
          decidedAt: now,
        },
      });
      if (n.count === 0) throw AppError.conflict('CONFLICT', 'This appeal is already answered');
      if (accept && a.kind === 'offers_hidden' && a.caseId) {
        const c = await tx.sellerHealthCase.findUnique({ where: { id: a.caseId } });
        if (c && c.closedAt === null) {
          const res = await restoreHealthCaseOffers(tx, c.id, now);
          await tx.sellerHealthCase.update({
            where: { id: c.id },
            data: {
              status: 'closed',
              closedAt: now,
              closeReason: 'appeal_accepted',
              closedBy: actor.accountId,
            },
          });
          await this.recalc(tx, res.variantIds);
        }
      }
      await this.notice(tx, a.sellerId, {
        kind: accept ? 'appeal_accepted' : 'appeal_rejected',
        note: input.note,
        appealKind: a.kind,
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: accept ? 'seller.appeal_accepted' : 'seller.appeal_rejected',
          targetType: 'seller_appeal',
          targetId: appealId,
          before: { status: 'open' },
          after: { status: accept ? 'accepted' : 'rejected', kind: a.kind },
          reason: input.note,
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
    });
    const { rows } = await this.listAppeals({
      status: accept ? 'accepted' : 'rejected',
      limit: 100,
    });
    const row = rows.find((r) => r.id === appealId);
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'Appeal not found' });
    return row;
  }
}
