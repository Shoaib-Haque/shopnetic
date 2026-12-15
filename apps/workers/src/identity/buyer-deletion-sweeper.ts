import { Prisma, type PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import {
  anonymizeBlockers,
  clearBuyerData,
  collectBuyerMessagingAttachmentKeys,
  deleteBuyerMessagingFiles,
  type PaymentLogger,
} from '@shopnetic/payments';
import { deletionDay } from './buyer-dispatch.js';

export const BUYER_DELETION_QUEUE_NAME = 'buyer-deletion';
export const BUYER_DELETION_SCHEDULER_ID = 'buyer-deletion-daily';

/** The audit action of an anonymize; the admin buyer page shows it as "Anonymized". */
const AUDIT_ANONYMIZED = 'buyer.anonymized';
const PAGE = 100;

export interface BuyerDeletionDeps {
  prisma: PrismaClient;
  logger: PaymentLogger;
  dispatch: (job: NotificationDispatchJob) => Promise<unknown>;
  /** Deletes the buyer's message attachments after the account is cleared (plan/48 MS-P3). */
  storage: { deleteFile(key: string): Promise<boolean> };
  /** `https://…/en/login` */
  signInLink: string;
  now?: Date;
}

export interface BuyerDeletionResult {
  anonymized: number;
  waiting: number;
  failed: number;
}

type Outcome =
  | { kind: 'done'; email: string; fileKeys: string[] }
  | { kind: 'waiting'; dueAt: Date }
  | { kind: 'skip' };

/**
 * plan/43 BM3b (BM-D4), nightly: every account whose cool-off is over is anonymized with the same
 * clearing step as admin anonymize, one transaction each. When a parcel or dispute is still open
 * the account waits and the buyer gets one "waiting" email per request. The "done" email goes to
 * the address read before clearing.
 */
export async function sweepBuyerDeletions(deps: BuyerDeletionDeps): Promise<BuyerDeletionResult> {
  const now = deps.now ?? new Date();
  const result: BuyerDeletionResult = { anonymized: 0, waiting: 0, failed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const due = await deps.prisma.account.findMany({
      where: {
        buyerStatus: 'deletion_scheduled',
        deletionDueAt: { lte: now },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      select: { id: true },
    });
    if (due.length === 0) break;
    for (const { id } of due) {
      try {
        const outcome = await deps.prisma.$transaction((tx) => runOne(tx, id, now));
        if (outcome.kind === 'done') {
          result.anonymized++;
          const filesFailed = await deleteBuyerMessagingFiles(deps.storage, outcome.fileKeys);
          if (filesFailed > 0) {
            deps.logger.warn({ accountId: id, filesFailed }, 'message files not deleted');
          }
          await deps
            .dispatch(doneJob(id, outcome.email, now))
            .catch((err: unknown) =>
              deps.logger.warn(
                { accountId: id, err: err instanceof Error ? err.message : String(err) },
                'account deleted email not queued',
              ),
            );
        } else if (outcome.kind === 'waiting') {
          result.waiting++;
          await deps.dispatch(waitingJob(id, deps.signInLink, now));
        }
      } catch (err) {
        result.failed++;
        deps.logger.error(
          { accountId: id, err: err instanceof Error ? err.message : String(err) },
          'buyer deletion failed',
        );
      }
    }
    cursor = due[due.length - 1]?.id;
    if (due.length < PAGE) break;
  }
  return result;
}

async function runOne(tx: Prisma.TransactionClient, id: string, now: Date): Promise<Outcome> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${id}::uuid FOR UPDATE`,
  );
  const account = await tx.account.findUniqueOrThrow({ where: { id } });
  // Signed in and kept it meanwhile, or not due any more.
  if (
    account.buyerStatus !== 'deletion_scheduled' ||
    !account.deletionDueAt ||
    account.deletionDueAt > now
  ) {
    return { kind: 'skip' };
  }
  const blockers = await anonymizeBlockers(tx, id);
  if (blockers.length > 0) {
    if (account.deletionWaitNotifiedAt) return { kind: 'skip' };
    await tx.account.update({ where: { id }, data: { deletionWaitNotifiedAt: now } });
    return { kind: 'waiting', dueAt: account.deletionDueAt };
  }
  const email = account.email;
  const fileKeys = await collectBuyerMessagingAttachmentKeys(tx, id);
  const cleared = await clearBuyerData(tx, id);
  await tx.auditEvent.create({
    data: {
      actorAccountId: null,
      action: AUDIT_ANONYMIZED,
      targetType: 'buyer',
      targetId: id,
      before: { buyerStatus: 'deletion_scheduled' },
      after: { buyerStatus: 'anonymized', selfServe: true, ...cleared },
      reason: 'Self-serve deletion after the cool-off',
    },
  });
  return { kind: 'done', email, fileKeys };
}

function doneJob(accountId: string, email: string, now: Date): NotificationDispatchJob {
  const subject = 'Your Shopnetic account is deleted';
  return {
    eventId: `account-deleted:${accountId}`,
    eventKey: 'buyer.account_deletion.done',
    accountIds: [accountId],
    // The account's own address is already cleared; this is the last email to the old one.
    emailTo: email,
    payload: {
      locale: 'en',
      deletedOn: deletionDay(now.toISOString()),
      _skipInApp: true,
      _fallbackSubject: subject,
      _fallbackText:
        'Your Shopnetic account is deleted. Your personal details are removed; order records are kept as the law requires, without your name or street address.\n\nThis is the last email we send to this address.\n',
    },
  };
}

function waitingJob(accountId: string, signInLink: string, now: Date): NotificationDispatchJob {
  const subject = 'Your Shopnetic account will be deleted when your orders are finished';
  return {
    eventId: `account-deletion-waiting:${accountId}:${now.toISOString().slice(0, 10)}`,
    eventKey: 'buyer.account_deletion.waiting',
    accountIds: [accountId],
    payload: {
      locale: 'en',
      signInLink: `Sign in: ${signInLink}`,
      _skipInApp: true,
      _fallbackSubject: subject,
      _fallbackText: `Your Shopnetic account is due to be deleted, but some of your orders or a dispute are not finished yet. We will delete it as soon as they are.\n\nYou can still sign in and keep your account.\n\nSign in: ${signInLink}\n`,
    },
  };
}
