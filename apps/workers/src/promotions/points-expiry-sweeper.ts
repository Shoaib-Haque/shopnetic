import { POINTS_EXPIRY_EMAIL_DAYS, formatMoney } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';
import { expireBatch, type PaymentLogger } from '@shopnetic/payments';

export const POINTS_EXPIRY_QUEUE_NAME = 'points-expiry';
export const POINTS_EXPIRY_SCHEDULER_ID = 'points-expiry-daily';

const PAGE = 200;

export interface PointsExpiryDeps {
  prisma: PrismaClient;
  logger: PaymentLogger;
  /** Adds a notification dispatch job (plan/15); absent in tests that only expire. */
  dispatch?: (job: NotificationDispatchJob) => Promise<unknown>;
  /** `https://…/en/account/points` */
  pointsLink: string;
  now?: Date;
}

export interface PointsExpiryResult {
  batchesExpired: number;
  pointsExpired: number;
  buyersWarned: number;
}

const dayText = (d: Date): string =>
  new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(d);

/**
 * plan/34 C6b EX1 + EX2, nightly. 1) Every batch whose date passed loses what is left, one
 * transaction per batch (safe to run twice). 2) Buyers with points expiring within 14 days get one
 * email (unless turned off in their preferences); each warned batch is marked so it is never
 * mailed again.
 */
export async function sweepPointsExpiry(deps: PointsExpiryDeps): Promise<PointsExpiryResult> {
  const now = deps.now ?? new Date();
  let batchesExpired = 0;
  let pointsExpired = 0;

  // 1) Expire. The cursor moves on even when a batch fails, so one bad row cannot stall the run.
  let cursor: string | undefined;
  for (;;) {
    const due = await deps.prisma.pointsEntry.findMany({
      where: {
        remaining: { gt: 0 },
        expiresAt: { lte: now },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: PAGE,
      select: { id: true },
    });
    if (due.length === 0) break;
    for (const b of due) {
      try {
        const n = await deps.prisma.$transaction((tx) => expireBatch(tx, b.id, now));
        if (n > 0) {
          batchesExpired++;
          pointsExpired += n;
        }
      } catch (err) {
        deps.logger.error(
          { batchId: b.id, err: err instanceof Error ? err.message : String(err) },
          'points batch expiry failed',
        );
      }
    }
    cursor = due[due.length - 1]?.id;
    if (due.length < PAGE) break;
  }

  // 2) Warn once per batch, one email per buyer per run.
  let buyersWarned = 0;
  if (deps.dispatch) {
    const until = new Date(now.getTime() + POINTS_EXPIRY_EMAIL_DAYS * 86_400_000);
    const soon = await deps.prisma.pointsEntry.findMany({
      where: {
        remaining: { gt: 0 },
        expiresAt: { gt: now, lte: until },
        expiryWarnedAt: null,
      },
      orderBy: { expiresAt: 'asc' },
      select: { id: true, accountId: true, remaining: true, expiresAt: true },
    });
    const byBuyer = new Map<string, { ids: string[]; points: number; first: Date }>();
    for (const b of soon) {
      if (!b.expiresAt) continue;
      const cur = byBuyer.get(b.accountId) ?? { ids: [], points: 0, first: b.expiresAt };
      cur.ids.push(b.id);
      cur.points += b.remaining ?? 0;
      if (b.expiresAt < cur.first) cur.first = b.expiresAt;
      byBuyer.set(b.accountId, cur);
    }
    for (const [accountId, w] of byBuyer) {
      try {
        const payload: Record<string, unknown> = {
          locale: 'en',
          points: w.points.toLocaleString('en-US'),
          valueFormatted: formatMoney(w.points, 'USD', 'en'),
          expiresOn: dayText(w.first),
          pointsLink: `See your points: ${deps.pointsLink}`,
          _fallbackSubject: `${w.points} Shopnetic points expire on ${dayText(w.first)}`,
          _fallbackText: `${w.points} of your points expire on ${dayText(w.first)}. ${deps.pointsLink}`,
          _skipInApp: true,
        };
        await deps.dispatch({
          eventId: `points-expiring:${accountId}:${now.toISOString().slice(0, 10)}`,
          eventKey: 'buyer.points_expiring',
          accountIds: [accountId],
          payload,
        });
        await deps.prisma.pointsEntry.updateMany({
          where: { id: { in: w.ids }, expiryWarnedAt: null },
          data: { expiryWarnedAt: now },
        });
        buyersWarned++;
      } catch (err) {
        deps.logger.warn(
          { accountId, err: err instanceof Error ? err.message : String(err) },
          'points expiry warning not sent',
        );
      }
    }
  }

  deps.logger.info({ batchesExpired, pointsExpired, buyersWarned }, 'points expiry sweep done');
  return { batchesExpired, pointsExpired, buyersWarned };
}
