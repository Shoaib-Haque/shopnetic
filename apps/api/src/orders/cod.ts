import { COD_UNPAID_LIMIT, type CodStatus, type DeliveryWay } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';

/**
 * Whether this buyer may pay an order of this amount in cash (plan/42 section 3). Not when a seller
 * sends more than one box: the door takes one exact amount (plan/50 SH-P9). Not in a carrier zone:
 * a carrier takes no cash (plan/50 SH-T54). `way` is the zone of the address; `null` without one.
 * Not when the cart has a digital item (plan/51 DG-P3): that part is paid by card at once.
 */
export async function codStatus(
  db: Pick<Prisma.TransactionClient, 'account' | 'codUnpaid'>,
  accountId: string,
  totalMinor: bigint,
  limitMinor: number | undefined,
  boxCounts: ReadonlyMap<string, number>,
  way: DeliveryWay | null = null,
  hasDigital = false,
): Promise<CodStatus> {
  if (hasDigital) return 'digital_items';
  const [account, unpaid] = await Promise.all([
    db.account.findUnique({ where: { id: accountId }, select: { emailVerifiedAt: true } }),
    db.codUnpaid.count({ where: { accountId, clearedAt: null } }),
  ]);
  if (unpaid >= COD_UNPAID_LIMIT) return 'blocked';
  if (!account?.emailVerifiedAt) return 'email_unverified';
  if (way === 'carrier') return 'carrier_zone';
  if ([...boxCounts.values()].some((n) => n > 1)) return 'several_boxes';
  if (limitMinor !== undefined && totalMinor > BigInt(limitMinor)) return 'over_limit';
  return 'available';
}
