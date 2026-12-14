import { Prisma } from '@shopnetic/db';
import {
  BUYER_DELETION_COOL_OFF_DAYS,
  type BuyerDeletionChangedPayload,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import { walletUnsettled } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RequestMeta } from './identity.service.js';

/** Audit actions (plan/43 section 2); the admin buyer page shows them in the status history. */
export const AUDIT_DELETION_REQUESTED = 'buyer.deletion_requested';
export const AUDIT_DELETION_CANCELLED = 'buyer.deletion_cancelled';

type Db = Pick<PrismaService, '$transaction'>;

/**
 * plan/43 BM-D4: the buyer asked to delete their account. It is anonymized after the cool-off by
 * the nightly job; until then a sign-in with "keep my account" cancels it. Every session ends now,
 * so the next sign-in shows that choice. The password is checked by the caller.
 */
export async function requestDeletion(
  prisma: Db,
  accountId: string,
  meta: RequestMeta,
  now: Date = new Date(),
): Promise<Date> {
  const due = new Date(now.getTime() + BUYER_DELETION_COOL_OFF_DAYS * 86_400_000);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${accountId}::uuid FOR UPDATE`,
    );
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    if (account.plane !== 'marketplace' || account.buyerStatus !== 'active') {
      throw new AppError('BUYER_STATUS_INVALID', 409, {
        detail: `cannot delete an account that is ${account.buyerStatus}`,
      });
    }
    // A shop owner closes the seller first (BM-D3); their seller login is the same account.
    const seller = await tx.seller.count({
      where: { accountId, status: { not: 'closed' }, deletedAt: null },
    });
    if (seller > 0) {
      throw new AppError('BUYER_ANONYMIZE_BLOCKED', 409, {
        detail: 'close the seller before deleting the account',
        extra: { blockers: ['owns_seller'] },
      });
    }
    // plan/47 RT4: the wallet is paid out (or settled) before the account can go.
    if (await walletUnsettled(tx, accountId)) {
      throw new AppError('WALLET_NOT_SETTLED', 409, {
        detail: 'Pay out or settle the wallet first',
        extra: { blockers: ['wallet_not_settled'] },
      });
    }
    await tx.account.update({
      where: { id: accountId },
      data: {
        buyerStatus: 'deletion_scheduled',
        buyerStatusChangedAt: now,
        deletionDueAt: due,
        deletionWaitNotifiedAt: null,
      },
    });
    await tx.session.updateMany({
      where: { accountId, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'logout' },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: accountId,
        action: AUDIT_DELETION_REQUESTED,
        targetType: 'buyer',
        targetId: accountId,
        before: { buyerStatus: 'active' },
        after: { buyerStatus: 'deletion_scheduled', deletionDueAt: due.toISOString() },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
    await writeOutbox(tx, { accountId, kind: 'requested', deletionDueAt: due.toISOString() }, meta);
  });
  return due;
}

/**
 * BM-D4: the buyer chose "sign in and keep my account". Returns false when nothing was scheduled
 * (e.g. the nightly job ran first), so the caller can refuse the sign-in.
 */
export async function cancelDeletion(
  prisma: Db,
  accountId: string,
  meta: RequestMeta,
  now: Date = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "identity"."account" WHERE "id" = ${accountId}::uuid FOR UPDATE`,
    );
    const account = await tx.account.findUniqueOrThrow({ where: { id: accountId } });
    if (account.buyerStatus !== 'deletion_scheduled') return account.buyerStatus === 'active';
    await tx.account.update({
      where: { id: accountId },
      data: {
        buyerStatus: 'active',
        buyerStatusChangedAt: now,
        deletionDueAt: null,
        deletionWaitNotifiedAt: null,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: accountId,
        action: AUDIT_DELETION_CANCELLED,
        targetType: 'buyer',
        targetId: accountId,
        before: {
          buyerStatus: 'deletion_scheduled',
          deletionDueAt: account.deletionDueAt?.toISOString() ?? null,
        },
        after: { buyerStatus: 'active' },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
    await writeOutbox(tx, { accountId, kind: 'cancelled', deletionDueAt: null }, meta);
    return true;
  });
}

async function writeOutbox(
  tx: Prisma.TransactionClient,
  payload: BuyerDeletionChangedPayload,
  meta: RequestMeta,
): Promise<void> {
  await tx.outbox.create({
    data: {
      aggregateType: 'account',
      aggregateId: payload.accountId,
      eventType: DomainEvent.BUYER_DELETION_CHANGED,
      payload,
      ...(meta.correlationId ? { headers: { correlationId: meta.correlationId } } : {}),
    },
  });
}
