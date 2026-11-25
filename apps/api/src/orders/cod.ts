import { COD_UNPAID_LIMIT, type CodStatus } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';

/** Whether this buyer may pay an order of this amount in cash (plan/42 section 3). */
export async function codStatus(
  db: Pick<Prisma.TransactionClient, 'account' | 'codUnpaid'>,
  accountId: string,
  totalMinor: bigint,
  limitMinor: number | undefined,
): Promise<CodStatus> {
  const [account, unpaid] = await Promise.all([
    db.account.findUnique({ where: { id: accountId }, select: { emailVerifiedAt: true } }),
    db.codUnpaid.count({ where: { accountId, clearedAt: null } }),
  ]);
  if (unpaid >= COD_UNPAID_LIMIT) return 'blocked';
  if (!account?.emailVerifiedAt) return 'email_unverified';
  if (limitMinor !== undefined && totalMinor > BigInt(limitMinor)) return 'over_limit';
  return 'available';
}
