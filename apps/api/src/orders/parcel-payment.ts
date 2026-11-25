import type { ParcelPayment } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import { CAPTURE_MAX_TRIES } from '@shopnetic/payments';

/**
 * Where the card payment of each parcel stands. `blocked`: it can never be captured any more
 * (declined too often, the hold has run out or was given back). Parcels without an entry have nothing to say (COD).
 */
export async function parcelPayments(
  prisma: Pick<PrismaClient, 'paymentAuthorization' | 'paymentCapture'>,
  subOrderIds: string[],
): Promise<Map<string, ParcelPayment>> {
  const where = { subOrderId: { in: subOrderIds } };
  const [authorizations, captures] = await Promise.all([
    prisma.paymentAuthorization.findMany({
      where,
      select: { subOrderId: true, status: true, authExpiresAt: true },
    }),
    prisma.paymentCapture.findMany({
      where,
      select: { subOrderId: true, status: true, tryNo: true },
    }),
  ]);
  const captureOf = new Map(captures.map((c) => [c.subOrderId, c]));
  return new Map(
    authorizations.map((a): [string, ParcelPayment] => {
      const capture = captureOf.get(a.subOrderId);
      if (capture?.status === 'pending') return [a.subOrderId, 'checking'];
      if (capture?.status === 'succeeded') return [a.subOrderId, 'ok'];
      // Same rule as the delivery list: only a running hold can be captured.
      const usable =
        a.status === 'authorized' && (a.authExpiresAt === null || a.authExpiresAt > new Date());
      if (!usable) return [a.subOrderId, 'blocked'];
      if (capture?.status === 'failed') {
        return [a.subOrderId, capture.tryNo >= CAPTURE_MAX_TRIES ? 'blocked' : 'declined'];
      }
      return [a.subOrderId, 'ok'];
    }),
  );
}
