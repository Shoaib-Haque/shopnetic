import { DIGITAL_ACCESS_DAYS } from '@shopnetic/contracts';
import type { Prisma } from '@shopnetic/db';

const DAY_MS = 86_400_000;

/**
 * plan/51 DG-P10: which of these file offers the buyer already owns while the year runs. Owned is
 * a live file access, or a placed digital part with the file whose access is not made yet (DG3
 * makes it right after the charge). Refunded, ended or cancelled ones do not count.
 */
export async function ownedFileOffers(
  db: Pick<Prisma.TransactionClient, 'orderLine'>,
  accountId: string,
  offerIds: readonly string[],
  now: Date = new Date(),
): Promise<Set<string>> {
  if (offerIds.length === 0) return new Set();
  const since = new Date(now.getTime() - DIGITAL_ACCESS_DAYS * DAY_MS);
  const lines = await db.orderLine.findMany({
    where: {
      offerId: { in: [...offerIds] },
      subOrder: {
        kind: 'digital',
        status: { not: 'cancelled' },
        order: { accountId, placedAt: { gt: since } },
      },
      OR: [
        { digitalAccesses: { none: {} } },
        {
          digitalAccesses: {
            some: {
              kind: 'file',
              status: { in: ['active', 'blocked'] },
              OR: [{ endsAt: null }, { endsAt: { gt: now } }],
            },
          },
        },
      ],
    },
    select: { offerId: true },
  });
  return new Set(lines.map((l) => l.offerId));
}
