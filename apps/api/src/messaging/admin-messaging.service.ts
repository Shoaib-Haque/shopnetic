import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { Permission, can, type Actor } from '@shopnetic/auth';
import {
  adminRestrictionLiftBodySchema,
  adminThreadLockBodySchema,
  adminThreadSearchQuerySchema,
  adminThreadViewBodySchema,
  adminThreadWarnBodySchema,
  createRestrictionBodySchema,
  type ActiveRestriction,
  type AdminAttachmentView,
  type AdminThreadDetail,
  type AdminThreadLockState,
  type AdminThreadSearchResponse,
  type AdminThreadSummary,
  type MessageView,
  type MessagingRestrictionView,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { throwZodValidation } from '../reviews/validation-helper.js';
import { StorageService } from '../storage/storage.service.js';
import { MessagingService, messageInclude, type ThreadWithMeta } from './messaging.service.js';
import {
  activeRestrictionWhere,
  lockThread,
  restrictAccount,
  warnInThread,
  type StaffMeta,
} from './messaging-moderation.js';

const uuidSchema = z.string().uuid();
const PAGE = 30;
const VIEW_URL_SECONDS = 300;

const notFound = (what: string) => new AppError('NOT_FOUND', 404, { detail: `${what} not found` });

/**
 * plan/48 MS-T9: staff read access and actions. `message:moderate` works only on threads that have
 * a report (anything else is 404); `message:investigate` can open any thread with a reason. Every
 * open of a thread, an older page or a file writes one audit row.
 */
@Injectable()
export class AdminMessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly storage: StorageService,
  ) {}

  // ── Access ───────────────────────────────────────────────────────────────

  private async loadThread(threadId: string): Promise<ThreadWithMeta> {
    const thread = uuidSchema.safeParse(threadId).success
      ? await this.messaging.findThread(threadId)
      : null;
    if (!thread) throw notFound('Thread');
    return thread;
  }

  /** Reports on messages of this thread, or on an account whose blocked tries were in it. */
  private async reportsOf(
    thread: ThreadWithMeta,
  ): Promise<{ hasReport: boolean; messageIds: string[] }> {
    const rows = await this.prisma.$queryRaw<Array<{ message_id: string | null }>>(Prisma.sql`
      SELECT m."id"::text AS message_id
        FROM "review"."misinformation_report" r
        JOIN "messaging"."message" m ON m."id" = r."target_id"
       WHERE r."target_type" = 'message' AND m."thread_id" = ${thread.id}::uuid
      UNION
      SELECT NULL AS message_id
        FROM "review"."misinformation_report" r
        JOIN "messaging"."blocked_attempt" a ON a."account_id" = r."target_id"
       WHERE r."target_type" = 'message' AND r."target_id" = r."reporter_account_id"
         AND a."thread_id" = ${thread.id}::uuid`);
    return {
      hasReport: rows.length > 0,
      messageIds: rows.flatMap((r) => (r.message_id ? [r.message_id] : [])),
    };
  }

  private async assertAccess(actor: Actor, threadId: string) {
    const thread = await this.loadThread(threadId);
    const reports = await this.reportsOf(thread);
    const investigate = can(actor, Permission.MESSAGE_INVESTIGATE);
    const moderate = can(actor, Permission.MESSAGE_MODERATE);
    // 404, not 403: a moderator must not learn that an unreported thread exists.
    if (!investigate && !(moderate && reports.hasReport)) throw notFound('Thread');
    return { thread, ...reports };
  }

  /** Access plus the reason rule (MS-D4) plus the audit row. */
  private async openForView(
    actor: Actor,
    threadId: string,
    reason: string | undefined,
    meta: StaffMeta,
    what: { page: 'first' | 'older' } | { attachmentId: string },
  ) {
    const access = await this.assertAccess(actor, threadId);
    if (!reason && !access.hasReport) {
      throw AppError.validation(
        [{ field: 'reason', rule: 'required', message: 'errors.field.required' }],
        'A reason is needed to open a thread nobody reported',
      );
    }
    await this.prisma.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'messaging.thread_viewed',
        targetType: 'messaging_thread',
        targetId: access.thread.id,
        after: { reported: access.hasReport, ...what },
        reason: reason ?? null,
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
    return access;
  }

  // ── Search and view ──────────────────────────────────────────────────────

  private async toSummaries(threads: ThreadWithMeta[]): Promise<AdminThreadSummary[]> {
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(threads.map((t) => t.buyerAccountId))] } },
      select: { id: true, email: true },
    });
    const emailById = new Map(accounts.map((a) => [a.id, a.email]));
    return Promise.all(
      threads.map(async (t) => ({
        id: t.id,
        kind: t.kind,
        buyerAccountId: t.buyerAccountId,
        buyerName: await this.messaging.buyerDisplayName(t),
        buyerEmail: emailById.get(t.buyerAccountId) ?? null,
        sellerId: t.sellerId,
        sellerAccountId: t.seller.accountId,
        shopName: t.seller.shop?.displayName ?? t.seller.legalName,
        orderNumber: t.subOrder?.order.orderNumber ?? null,
        lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
        lockedAt: t.lockedAt?.toISOString() ?? null,
        lockedReason: t.lockedReason,
      })),
    );
  }

  /** Finds threads by buyer email, shop or order number. Never shows message text. */
  async search(rawQuery: unknown): Promise<AdminThreadSearchResponse> {
    const parsed = adminThreadSearchQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) throwZodValidation(parsed.error, 'Invalid search query');
    const { q, cursor, limit } = parsed.data;
    if (!q) return { items: [], nextCursor: null };

    const has = { contains: q, mode: 'insensitive' } as const;
    const rows = await this.messaging.findThreads({
      where: {
        OR: [
          { buyerAccount: { email: has } },
          { seller: { legalName: has } },
          { seller: { shop: { displayName: has } } },
          { subOrder: { order: { orderNumber: has } } },
        ],
      },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.toSummaries(page),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /** Signed file links are left out: a file is opened through its own audited call. */
  private async toStaffView(
    msg: Parameters<MessagingService['mapMessageView']>[0],
    sellerId: string,
  ) {
    const view = await this.messaging.mapMessageView(msg, sellerId);
    return { ...view, attachments: view.attachments.map((a) => ({ ...a, viewUrl: '' })) };
  }

  async viewThread(
    actor: Actor,
    threadId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<AdminThreadDetail> {
    const parsed = adminThreadViewBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) throwZodValidation(parsed.error, 'Invalid request');
    const { reason, cursor } = parsed.data;
    const { thread, messageIds } = await this.openForView(actor, threadId, reason, meta, {
      page: cursor ? 'older' : 'first',
    });

    const rows = await this.prisma.message.findMany({
      where: { threadId: thread.id, ...(cursor ? { id: { lt: cursor } } : {}) },
      include: messageInclude,
      orderBy: { id: 'desc' },
      take: PAGE + 1,
    });
    const page = rows.slice(0, PAGE);
    const [messages, summaries, buyerRestriction, sellerRestriction] = await Promise.all([
      Promise.all(page.map((m) => this.toStaffView(m, thread.sellerId))),
      this.toSummaries([thread]),
      this.activeRestriction(thread.buyerAccountId),
      this.activeRestriction(thread.seller.accountId),
    ]);
    const summary = summaries[0];
    if (!summary) throw notFound('Thread');
    return {
      thread: summary,
      messages,
      nextCursor: rows.length > PAGE ? (page.at(-1)?.id ?? null) : null,
      buyerRestriction,
      sellerRestriction,
      reportedMessageIds: messageIds,
    };
  }

  async viewAttachment(
    actor: Actor,
    threadId: string,
    attachmentId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<AdminAttachmentView> {
    const parsed = adminThreadViewBodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) throwZodValidation(parsed.error, 'Invalid request');
    if (!uuidSchema.safeParse(attachmentId).success) throw notFound('Attachment');
    const { thread } = await this.assertAccess(actor, threadId);
    const att = await this.prisma.messageAttachment.findFirst({
      where: { id: attachmentId, message: { threadId: thread.id } },
    });
    if (!att) throw notFound('Attachment');
    await this.openForView(actor, threadId, parsed.data.reason, meta, { attachmentId });
    const url = await this.storage.createViewUrl(
      att.storageKey,
      VIEW_URL_SECONDS,
      att.mime === 'application/pdf' ? att.originalName : undefined,
    );
    return { url, mime: att.mime };
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  async lock(
    actor: Actor,
    threadId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<AdminThreadLockState> {
    const parsed = adminThreadLockBodySchema.safeParse(rawBody);
    if (!parsed.success) throwZodValidation(parsed.error, 'A lock reason is required');
    const { thread } = await this.assertAccess(actor, threadId);
    const { reason } = parsed.data;
    const at = await this.prisma.$transaction((tx) =>
      lockThread(tx, { threadId: thread.id, reason, staffAccountId: actor.accountId, meta }),
    );
    return { lockedAt: at.toISOString(), lockedReason: reason };
  }

  async unlock(
    actor: Actor,
    threadId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<AdminThreadLockState> {
    const parsed = adminThreadLockBodySchema.safeParse(rawBody);
    if (!parsed.success) throwZodValidation(parsed.error, 'An unlock reason is required');
    const { thread } = await this.assertAccess(actor, threadId);
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.messageThread.updateMany({
        where: { id: thread.id, lockedAt: { not: null } },
        data: { lockedAt: null, lockedReason: null },
      });
      if (res.count === 0) {
        throw new AppError('CONFLICT', 409, { detail: 'This conversation is not locked' });
      }
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'messaging.thread_unlocked',
          targetType: 'messaging_thread',
          targetId: thread.id,
          before: { locked: true },
          after: { locked: false },
          reason: parsed.data.reason,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return { lockedAt: null, lockedReason: null };
  }

  async warn(
    actor: Actor,
    threadId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<MessageView> {
    const parsed = adminThreadWarnBodySchema.safeParse(rawBody);
    if (!parsed.success) throwZodValidation(parsed.error, 'Invalid warning');
    const { thread } = await this.assertAccess(actor, threadId);
    const { targetSide, reason } = parsed.data;
    const { id } = await this.prisma.$transaction((tx) =>
      warnInThread(tx, {
        threadId: thread.id,
        side: targetSide,
        text: reason,
        staffAccountId: actor.accountId,
        meta,
      }),
    );
    return this.toStaffView(
      await this.prisma.message.findUniqueOrThrow({ where: { id }, include: messageInclude }),
      thread.sellerId,
    );
  }

  // ── Restrictions (MS-P9) ─────────────────────────────────────────────────

  private toRestrictionView(row: {
    id: string;
    accountId: string;
    reason: string;
    until: Date | null;
    createdAt: Date;
  }): MessagingRestrictionView {
    return {
      id: row.id,
      accountId: row.accountId,
      reason: row.reason,
      until: row.until?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async activeRestriction(accountId: string): Promise<MessagingRestrictionView | null> {
    const row = await this.prisma.messagingRestriction.findFirst({
      where: activeRestrictionWhere(accountId, new Date()),
      orderBy: { createdAt: 'desc' },
    });
    return row ? this.toRestrictionView(row) : null;
  }

  /** Only marketplace accounts can message, so only they can be restricted. */
  private async assertMarketplaceAccount(accountId: string): Promise<void> {
    const acct = uuidSchema.safeParse(accountId).success
      ? await this.prisma.account.findFirst({
          where: { id: accountId, plane: 'marketplace' },
          select: { id: true },
        })
      : null;
    if (!acct) throw notFound('Account');
  }

  async getRestriction(accountId: string): Promise<ActiveRestriction> {
    await this.assertMarketplaceAccount(accountId);
    return { active: await this.activeRestriction(accountId) };
  }

  async restrict(actor: Actor, rawBody: unknown, meta: StaffMeta): Promise<ActiveRestriction> {
    const parsed = createRestrictionBodySchema.safeParse(rawBody);
    if (!parsed.success) throwZodValidation(parsed.error, 'Invalid restriction');
    await this.assertMarketplaceAccount(parsed.data.accountId);
    const row = await this.prisma.$transaction((tx) =>
      restrictAccount(tx, { ...parsed.data, staffAccountId: actor.accountId, meta }),
    );
    return { active: this.toRestrictionView(row) };
  }

  async liftRestriction(
    actor: Actor,
    accountId: string,
    rawBody: unknown,
    meta: StaffMeta,
  ): Promise<ActiveRestriction> {
    const parsed = adminRestrictionLiftBodySchema.safeParse(rawBody);
    if (!parsed.success) throwZodValidation(parsed.error, 'A reason is required');
    await this.assertMarketplaceAccount(accountId);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const res = await tx.messagingRestriction.updateMany({
        where: activeRestrictionWhere(accountId, now),
        data: { liftedAt: now, liftedBy: actor.accountId },
      });
      if (res.count === 0) {
        throw new AppError('CONFLICT', 409, { detail: 'This account is not restricted' });
      }
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'messaging.restriction_lifted',
          targetType: 'account',
          targetId: accountId,
          reason: parsed.data.reason,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return { active: null };
  }
}
