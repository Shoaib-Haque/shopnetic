/**
 * Daily messaging retention (plan/48 MS-D6, MS-P2, MS-T15).
 *
 * keep_until = 6 months after the latest of: the last message, the close of any report on the
 * thread, and, for an order thread, the close of any return or dispute on its parcels and the end
 * of each parcel's return window. Nothing is deleted while one of those is still open. "Its
 * parcels" are the original one and the replacement parcels made from its returns, because all of
 * them share this thread (MS-T1).
 *
 * Files are deleted before the rows; when one fails, the thread stays for the next run.
 * Logs hold counts only.
 */
import type { PrismaClient } from '@shopnetic/db';

export const MESSAGING_RETENTION_QUEUE_NAME = 'messaging-retention';
export const MESSAGING_RETENTION_SCHEDULER_ID = 'messaging-retention-daily';
export const MESSAGING_RETENTION_PATTERN = '30 3 * * *';

const DAY_MS = 86_400_000;
const KEEP_MONTHS = 6;
const PAGE = 200;

// `rejected` is not here: the buyer can still escalate it and the items go back (plan/47).
const CLOSED_RETURNS: ReadonlySet<string> = new Set([
  'refunded',
  'replacement_sent',
  'closed',
  'cancelled',
]);
const CLOSED_DISPUTES: ReadonlySet<string> = new Set([
  'resolved_refund',
  'resolved_denied',
  'withdrawn',
]);
const OPEN_REPORTS: ReadonlySet<string> = new Set(['pending', 'investigating']);
const FINAL_PARCELS: ReadonlySet<string> = new Set(['delivered', 'cancelled', 'returned']);

export interface RetentionOptions {
  returnWindowDays: number;
  now?: Date;
  /** Called when one thread fails; the run goes on with the next one. */
  onError?: (threadId: string, err: unknown) => void;
}

export interface RetentionRunSummary {
  checked: number;
  deleted: number;
  /** Something is still open (report, return, dispute, parcel or return window). */
  keptOpen: number;
  /** Nothing open, but the 6 months after the last close are not over. */
  keptRecent: number;
  fileDeleteFailed: number;
  failed: number;
}

/** 6 calendar months; a day that does not exist there becomes that month's last day. */
export function addKeepMonths(date: Date): Date {
  const out = new Date(date);
  out.setUTCMonth(out.getUTCMonth() + KEEP_MONTHS);
  if (out.getUTCDate() !== date.getUTCDate()) out.setUTCDate(0);
  return out;
}

function keepMonthsAgo(now: Date): Date {
  const out = new Date(now);
  out.setUTCMonth(out.getUTCMonth() - KEEP_MONTHS);
  // Only a pre-filter, a few days wide because months differ in length; `handle` decides.
  return new Date(out.getTime() + 4 * DAY_MS);
}

interface ThreadRow {
  id: string;
  subOrderId: string | null;
  lastMessageAt: Date | null;
  createdAt: Date;
}

type Close = Date | 'open';

async function reportsClose(prisma: PrismaClient, thread: ThreadRow): Promise<Close[]> {
  const [messages, attempts] = await Promise.all([
    prisma.message.findMany({ where: { threadId: thread.id }, select: { id: true } }),
    prisma.messagingBlockedAttempt.findMany({
      where: { threadId: thread.id },
      distinct: ['accountId'],
      select: { accountId: true },
    }),
  ]);
  const reports = await prisma.misinformationReport.findMany({
    where: {
      targetType: 'message',
      OR: [
        { targetId: { in: messages.map((m) => m.id) } },
        // The contact-attempts flag: the account reported by the system about itself.
        ...attempts.map(({ accountId }) => ({ targetId: accountId, reporterAccountId: accountId })),
      ],
    },
    select: { status: true, updatedAt: true },
  });
  return reports.map((r) => (OPEN_REPORTS.has(r.status) ? 'open' : r.updatedAt));
}

async function parcelsClose(
  prisma: PrismaClient,
  subOrderId: string,
  windowDays: number,
  now: Date,
): Promise<Close[]> {
  const closes: Close[] = [];
  const seen = new Set<string>();
  let parcelIds = [subOrderId];
  while (parcelIds.length > 0) {
    parcelIds.forEach((id) => seen.add(id));
    const [parcels, returns, disputes] = await Promise.all([
      prisma.subOrder.findMany({
        where: { id: { in: parcelIds } },
        select: { status: true, deliveredAt: true },
      }),
      prisma.returnRequest.findMany({
        where: { subOrderId: { in: parcelIds } },
        select: { id: true, status: true, updatedAt: true },
      }),
      prisma.disputeCase.findMany({
        where: { subOrderId: { in: parcelIds } },
        select: { status: true, updatedAt: true },
      }),
    ]);
    for (const p of parcels) {
      if (!FINAL_PARCELS.has(p.status)) closes.push('open');
      else if (p.deliveredAt) {
        const windowEnd = new Date(p.deliveredAt.getTime() + windowDays * DAY_MS);
        closes.push(windowEnd > now ? 'open' : windowEnd);
      }
    }
    for (const r of returns) closes.push(CLOSED_RETURNS.has(r.status) ? r.updatedAt : 'open');
    for (const d of disputes) closes.push(CLOSED_DISPUTES.has(d.status) ? d.updatedAt : 'open');

    const replacements = await prisma.subOrder.findMany({
      where: { replacementOfReturnId: { in: returns.map((r) => r.id) } },
      select: { id: true },
    });
    parcelIds = replacements.map((p) => p.id).filter((id) => !seen.has(id));
  }
  return closes;
}

async function lastMessageAt(prisma: PrismaClient, thread: ThreadRow): Promise<Date> {
  // A staff warning does not move `last_message_at`, so ask the messages themselves.
  const last = await prisma.message.findFirst({
    where: { threadId: thread.id },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const dates = [thread.createdAt, thread.lastMessageAt, last?.createdAt];
  return new Date(Math.max(...dates.map((d) => d?.getTime() ?? 0)));
}

export async function runMessagingRetention(
  prisma: PrismaClient,
  storage: { deleteFile(key: string): Promise<boolean> },
  options: RetentionOptions,
): Promise<RetentionRunSummary> {
  const now = options.now ?? new Date();
  const oldEnough = keepMonthsAgo(now);
  const summary: RetentionRunSummary = {
    checked: 0,
    deleted: 0,
    keptOpen: 0,
    keptRecent: 0,
    fileDeleteFailed: 0,
    failed: 0,
  };

  const handle = async (thread: ThreadRow): Promise<void> => {
    const closes: Close[] = [
      await lastMessageAt(prisma, thread),
      ...(await reportsClose(prisma, thread)),
      ...(thread.subOrderId
        ? await parcelsClose(prisma, thread.subOrderId, options.returnWindowDays, now)
        : []),
    ];
    const dates = closes.filter((c): c is Date => c !== 'open');
    if (dates.length < closes.length) {
      summary.keptOpen++;
      return;
    }
    const keepUntil = addKeepMonths(new Date(Math.max(...dates.map((d) => d.getTime()))));
    if (keepUntil > now) {
      await prisma.messageThread.update({ where: { id: thread.id }, data: { keepUntil } });
      summary.keptRecent++;
      return;
    }

    const files = await prisma.messageAttachment.findMany({
      where: { message: { threadId: thread.id } },
      select: { storageKey: true },
    });
    for (const { storageKey } of files) {
      if (!(await storage.deleteFile(storageKey).catch(() => false))) {
        summary.fileDeleteFailed++;
        return;
      }
    }
    // A message sent a moment ago keeps the thread.
    const { count } = await prisma.messageThread.deleteMany({
      where: { id: thread.id, lastMessageAt: thread.lastMessageAt },
    });
    summary.deleted += count;
  };

  let cursor: string | undefined;
  for (;;) {
    const threads = await prisma.messageThread.findMany({
      where: {
        ...(cursor ? { id: { gt: cursor } } : {}),
        OR: [
          { lastMessageAt: { lte: oldEnough } },
          { lastMessageAt: null, createdAt: { lte: oldEnough } },
        ],
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      select: {
        id: true,
        subOrderId: true,
        lastMessageAt: true,
        createdAt: true,
      },
    });
    for (const thread of threads) {
      summary.checked++;
      try {
        await handle(thread);
      } catch (err) {
        summary.failed++;
        options.onError?.(thread.id, err);
      }
    }
    cursor = threads.at(-1)?.id;
    if (threads.length < PAGE) return summary;
  }
}

const UNSENT_AFTER_MS = DAY_MS;
const FILE_BATCH = 500;

/**
 * Deletes message files that were uploaded but never sent: the sender closed the page, or the send
 * was refused. One day is far longer than an upload link and an open draft live.
 */
export async function sweepUnsentMessageFiles(
  prisma: PrismaClient,
  storage: {
    listInternalFiles(): Promise<Array<{ key: string; lastModified: Date }>>;
    deleteFile(key: string): Promise<boolean>;
  },
  now: Date = new Date(),
): Promise<{ unsentFilesDeleted: number }> {
  const cutoff = now.getTime() - UNSENT_AFTER_MS;
  const keys = (await storage.listInternalFiles())
    .filter((f) => f.key.startsWith('messages/') && f.lastModified.getTime() <= cutoff)
    .map((f) => f.key);

  let unsentFilesDeleted = 0;
  for (let i = 0; i < keys.length; i += FILE_BATCH) {
    const batch = keys.slice(i, i + FILE_BATCH);
    const sent = await prisma.messageAttachment.findMany({
      where: { storageKey: { in: batch } },
      select: { storageKey: true },
    });
    const sentKeys = new Set(sent.map((a) => a.storageKey));
    for (const key of batch) {
      if (sentKeys.has(key)) continue;
      if (await storage.deleteFile(key).catch(() => false)) unsentFilesDeleted++;
    }
  }
  return { unsentFilesDeleted };
}
