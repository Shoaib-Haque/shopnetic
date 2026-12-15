import { Prisma } from '@shopnetic/db';
import { STAFF_WARNING_KINDS, type RestrictionDuration } from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';

/**
 * plan/48 MS4: the staff steps shared by the messaging pages (AdminMessagingService) and the
 * Reports tab (ReportsDisputesService). Every function runs in the caller's transaction and writes
 * its own audit row, so an action never commits without one.
 */

type Tx = Prisma.TransactionClient;
type Side = 'buyer' | 'seller';

export interface StaffMeta {
  ip?: string;
  correlationId?: string;
}

const DAY_MS = 86_400_000;

function auditMeta(staffAccountId: string, meta: StaffMeta) {
  return {
    actorAccountId: staffAccountId,
    ip: meta.ip ?? null,
    correlationId: meta.correlationId ?? null,
  };
}

/**
 * After 3 blocked contact-detail tries the send pipeline files a report about the account itself:
 * target, reporter and account are the same id. No user report can look like that.
 */
export function isContactAttemptsReport(row: {
  targetType: string;
  targetId: string;
  reporterAccountId: string;
}): boolean {
  return row.targetType === 'message' && row.targetId === row.reporterAccountId;
}

export interface MessageReportTarget {
  threadId: string;
  accountId: string;
  side: Side;
}

/** The thread and the account a message report is about; null when the thread is gone. */
export async function resolveMessageReportTarget(
  tx: Tx,
  report: { targetType: string; targetId: string; reporterAccountId: string },
): Promise<MessageReportTarget | null> {
  if (isContactAttemptsReport(report)) {
    const attempt = await tx.messagingBlockedAttempt.findFirst({
      where: { accountId: report.targetId },
      orderBy: { createdAt: 'desc' },
      select: { threadId: true, thread: { select: { buyerAccountId: true } } },
    });
    if (!attempt) return null;
    return {
      threadId: attempt.threadId,
      accountId: report.targetId,
      side: attempt.thread.buyerAccountId === report.targetId ? 'buyer' : 'seller',
    };
  }
  const msg = await tx.message.findUnique({
    where: { id: report.targetId },
    select: {
      threadId: true,
      senderKind: true,
      thread: { select: { buyerAccountId: true, seller: { select: { accountId: true } } } },
    },
  });
  if (!msg || msg.senderKind === 'system') return null;
  return {
    threadId: msg.threadId,
    accountId: msg.senderKind === 'buyer' ? msg.thread.buyerAccountId : msg.thread.seller.accountId,
    side: msg.senderKind,
  };
}

/** A system line that only the warned side sees (no bell: MS-D7 bells are for chat messages). */
export async function warnInThread(
  tx: Tx,
  args: { threadId: string; side: Side; text: string; staffAccountId: string; meta: StaffMeta },
) {
  // The thread's last_message_at stays: moving it would show the other side that something happened.
  const created = await tx.message.create({
    data: {
      threadId: args.threadId,
      senderKind: 'system',
      systemKind: STAFF_WARNING_KINDS[args.side],
      body: args.text,
    },
    select: { id: true },
  });
  await tx.auditEvent.create({
    data: {
      ...auditMeta(args.staffAccountId, args.meta),
      action: 'messaging.user_warned',
      targetType: 'messaging_thread',
      targetId: args.threadId,
      after: { side: args.side, messageId: created.id },
    },
  });
  return created;
}

export async function lockThread(
  tx: Tx,
  args: { threadId: string; reason: string; staffAccountId: string; meta: StaffMeta },
): Promise<Date> {
  const now = new Date();
  const locked = await tx.messageThread.updateMany({
    where: { id: args.threadId, lockedAt: null },
    data: { lockedAt: now, lockedReason: args.reason },
  });
  if (locked.count === 0) {
    throw new AppError('THREAD_LOCKED', 409, { detail: 'This conversation is already locked' });
  }
  await tx.auditEvent.create({
    data: {
      ...auditMeta(args.staffAccountId, args.meta),
      action: 'messaging.thread_locked',
      targetType: 'messaging_thread',
      targetId: args.threadId,
      before: { locked: false },
      after: { locked: true },
      reason: args.reason,
    },
  });
  return now;
}

function restrictionEnd(duration: RestrictionDuration, now: Date): Date | null {
  if (duration === 'until_lifted') return null;
  return new Date(now.getTime() + (duration === '7d' ? 7 : 30) * DAY_MS);
}

export function activeRestrictionWhere(
  accountId: string,
  now: Date,
): Prisma.MessagingRestrictionWhereInput {
  return { accountId, liftedAt: null, OR: [{ until: null }, { until: { gt: now } }] };
}

/** MS-P9. A new restriction replaces the running one, so the account always has at most one. */
export async function restrictAccount(
  tx: Tx,
  args: {
    accountId: string;
    duration: RestrictionDuration;
    reason: string;
    staffAccountId: string;
    meta: StaffMeta;
  },
) {
  const now = new Date();
  // One at a time per account, so two clicks cannot leave two running restrictions.
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${args.accountId}::uuid FOR UPDATE`,
  );
  const replaced = await tx.messagingRestriction.updateMany({
    where: activeRestrictionWhere(args.accountId, now),
    data: { liftedAt: now, liftedBy: args.staffAccountId },
  });
  const row = await tx.messagingRestriction.create({
    data: {
      accountId: args.accountId,
      until: restrictionEnd(args.duration, now),
      reason: args.reason,
      createdBy: args.staffAccountId,
    },
  });
  await tx.auditEvent.create({
    data: {
      ...auditMeta(args.staffAccountId, args.meta),
      action: 'messaging.account_restricted',
      targetType: 'account',
      targetId: args.accountId,
      after: {
        restrictionId: row.id,
        duration: args.duration,
        until: row.until?.toISOString() ?? null,
        replaced: replaced.count,
      },
      reason: args.reason,
    },
  });
  return row;
}
