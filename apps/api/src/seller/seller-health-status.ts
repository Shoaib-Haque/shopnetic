import { restoreHealthCaseOffers, type Prisma } from '@shopnetic/db';

/**
 * plan/53 SD1: keeps the health case in step with a seller status change made anywhere (seller
 * window, case action, appeal). Runs inside the status change transaction.
 * - to `suspended`: the open case shows `suspended`; the payout allowance (SD-P11) is reset.
 * - `suspended` → `approved` (reinstated): hidden offers come back and the case closes.
 * - to `offboarding` / `closed`: the case closes; offers stay as they are.
 * Returns the variants whose Buy Box must be recalculated.
 */
export async function applyHealthStatusChange(
  tx: Prisma.TransactionClient,
  args: { sellerId: string; from: string; to: string; actorAccountId: string; now: Date },
): Promise<string[]> {
  const { sellerId, from, to, actorAccountId, now } = args;
  if (to === 'suspended') {
    await tx.sellerPayoutSetting.updateMany({
      where: { sellerId, payWhileSuspended: true },
      data: {
        payWhileSuspended: false,
        payWhileSuspendedReason: null,
        payWhileSuspendedBy: null,
        payWhileSuspendedAt: null,
      },
    });
  }
  const open = await tx.sellerHealthCase.findFirst({ where: { sellerId, closedAt: null } });
  if (!open) return [];
  if (to === 'suspended') {
    await tx.sellerHealthCase.update({
      where: { id: open.id },
      data: { status: 'suspended', suspendedAt: now },
    });
    return [];
  }
  if (from === 'suspended' && to === 'approved') {
    const res = await restoreHealthCaseOffers(tx, open.id, now);
    await tx.sellerHealthCase.update({
      where: { id: open.id },
      data: {
        status: 'closed',
        closedAt: now,
        closeReason: 'reinstated',
        closedBy: actorAccountId,
      },
    });
    return res.variantIds;
  }
  if (to === 'offboarding' || to === 'closed') {
    await tx.sellerHealthCase.update({
      where: { id: open.id },
      data: {
        status: 'closed',
        closedAt: now,
        closeReason: 'seller_closed',
        closedBy: actorAccountId,
      },
    });
  }
  return [];
}
