import {
  Prisma,
  hideSellerOffersForHealthCase,
  restoreHealthCaseOffers,
  type PrismaClient,
} from '@shopnetic/db';
import {
  SELLER_HEALTH_METRIC_KEYS,
  SELLER_HEALTH_RECOVERY_DAYS,
  SELLER_HEALTH_STEP_DAYS,
  sellerHealthMetricLevel,
  type SellerHealthLevel,
  type SellerHealthMetricKey,
  type SellerHealthNoticePayload,
} from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';

const DAY = 86_400_000;

interface DayRow {
  sellerId: string;
  level: SellerHealthLevel;
  odrDefects: number;
  odrOrders: number;
  lsrLate: number;
  lsrShipped: number;
  crCancelled: number;
  crOrders: number;
  vtrScanned: number;
  vtrLabels: number;
}

function metricsAt(row: DayRow, level: 'poor' | 'at_risk'): SellerHealthMetricKey[] {
  const counts: Record<SellerHealthMetricKey, [number, number]> = {
    odr: [row.odrDefects, row.odrOrders],
    lsr: [row.lsrLate, row.lsrShipped],
    cr: [row.crCancelled, row.crOrders],
    vtr: [row.vtrScanned, row.vtrLabels],
  };
  return SELLER_HEALTH_METRIC_KEYS.filter(
    (k) => sellerHealthMetricLevel(k, counts[k][0], counts[k][1]) === level,
  );
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

type NoticeInput = Pick<SellerHealthNoticePayload, 'kind'> & Partial<SellerHealthNoticePayload>;

async function notice(
  tx: Prisma.TransactionClient,
  seller: { id: string; accountId: string },
  n: NoticeInput,
): Promise<void> {
  const payload: SellerHealthNoticePayload = {
    sellerId: seller.id,
    accountId: seller.accountId,
    kind: n.kind,
    metrics: n.metrics ?? [],
    hideOn: n.hideOn ?? null,
    hiddenOfferCount: n.hiddenOfferCount ?? 0,
    note: n.note ?? null,
    appealKind: n.appealKind ?? null,
  };
  await tx.sellerOutbox.create({
    data: {
      aggregateType: 'seller',
      aggregateId: seller.id,
      eventType: DomainEvent.SELLER_HEALTH_NOTICE,
      payload,
    },
  });
}

export interface LadderSummary {
  warned: number;
  atRisk: number;
  hidden: number;
  suggested: number;
  recovered: number;
  /** Variants whose Buy Box the caller recalculates. */
  variantIds: string[];
}

/**
 * plan/53 SD1 ladder (SD-D2, SD-P3), run right after the nightly counts for the same day:
 * - no open case: Poor opens a warning (hide date in 14 days); a fresh At risk sends a notice;
 * - open case, still Poor: warning older than 14 days hides the offers; hidden older than 14
 *   days goes to the staff "Suggested suspension" queue (seller not told); the Good run resets;
 * - open case, Good or Not enough orders (SD-T10): counts a run; 7 days in a row bring the
 *   hidden offers back and close the case. At risk breaks the run.
 * Only approved sellers move; suspended and offboarding sellers wait for staff.
 */
export async function runSellerHealthLadder(deps: {
  prisma: Pick<PrismaClient, 'sellerHealthDay' | 'sellerHealthCase' | 'seller' | '$transaction'>;
  now: Date;
}): Promise<LadderSummary> {
  const { prisma, now } = deps;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const yesterday = new Date(today.getTime() - DAY);
  const summary: LadderSummary = {
    warned: 0,
    atRisk: 0,
    hidden: 0,
    suggested: 0,
    recovered: 0,
    variantIds: [],
  };

  const [rows, prev, cases, sellers] = await Promise.all([
    prisma.sellerHealthDay.findMany({ where: { day: today } }),
    prisma.sellerHealthDay.findMany({
      where: { day: yesterday },
      select: { sellerId: true, level: true },
    }),
    prisma.sellerHealthCase.findMany({ where: { closedAt: null } }),
    prisma.seller.findMany({
      where: { status: 'approved', deletedAt: null },
      select: { id: true, accountId: true },
    }),
  ]);
  const prevLevel = new Map(prev.map((p) => [p.sellerId, p.level]));
  const openCase = new Map(cases.map((c) => [c.sellerId, c]));
  const approved = new Map(sellers.map((s) => [s.id, s]));

  for (const row of rows) {
    const seller = approved.get(row.sellerId);
    if (!seller) continue;
    const open = openCase.get(row.sellerId);

    if (!open) {
      if (row.level === 'poor') {
        const hideOn = isoDay(new Date(now.getTime() + SELLER_HEALTH_STEP_DAYS * DAY));
        const metrics = metricsAt(row, 'poor');
        await prisma.$transaction(async (tx) => {
          await tx.sellerHealthCase.create({
            data: { sellerId: row.sellerId, status: 'warning', metrics, openedAt: now },
          });
          await notice(tx, seller, { kind: 'warning', metrics, hideOn });
        });
        summary.warned += 1;
      } else if (row.level === 'at_risk') {
        const before = prevLevel.get(row.sellerId);
        if (before !== 'at_risk' && before !== 'poor') {
          await prisma.$transaction(async (tx) => {
            await notice(tx, seller, { kind: 'at_risk', metrics: metricsAt(row, 'at_risk') });
          });
          summary.atRisk += 1;
        }
      }
      continue;
    }

    if (open.status === 'suspended') continue;

    if (row.level === 'poor') {
      const stepDue = (from: Date | null) =>
        from !== null && now.getTime() - from.getTime() >= SELLER_HEALTH_STEP_DAYS * DAY;
      if (open.status === 'warning' && stepDue(open.openedAt)) {
        const hid = await prisma.$transaction(async (tx) => {
          const res = await hideSellerOffersForHealthCase(tx, open.id, row.sellerId);
          await tx.sellerHealthCase.update({
            where: { id: open.id },
            data: { status: 'offers_hidden', hiddenAt: now, goodSince: null },
          });
          await notice(tx, seller, {
            kind: 'offers_hidden',
            metrics: metricsAt(row, 'poor'),
            hiddenOfferCount: res.count,
          });
          return res;
        });
        summary.hidden += 1;
        summary.variantIds.push(...hid.variantIds);
      } else if (open.status === 'offers_hidden' && stepDue(open.hiddenAt)) {
        await prisma.sellerHealthCase.update({
          where: { id: open.id },
          data: { status: 'suggested', suggestedAt: now, goodSince: null },
        });
        summary.suggested += 1;
      } else if (open.goodSince !== null) {
        await prisma.sellerHealthCase.update({
          where: { id: open.id },
          data: { goodSince: null },
        });
      }
      continue;
    }

    if (row.level === 'at_risk') {
      if (open.goodSince !== null) {
        await prisma.sellerHealthCase.update({ where: { id: open.id }, data: { goodSince: null } });
      }
      continue;
    }

    // Good or not enough orders: count the run (SD-T10).
    const goodSince = open.goodSince ?? today;
    const runDays = Math.round((today.getTime() - goodSince.getTime()) / DAY) + 1;
    if (runDays < SELLER_HEALTH_RECOVERY_DAYS) {
      if (open.goodSince === null) {
        await prisma.sellerHealthCase.update({ where: { id: open.id }, data: { goodSince } });
      }
      continue;
    }
    const back = await prisma.$transaction(async (tx) => {
      const res = await restoreHealthCaseOffers(tx, open.id, now);
      await tx.sellerHealthCase.update({
        where: { id: open.id },
        data: { status: 'closed', closedAt: now, closeReason: 'recovered', goodSince },
      });
      if (open.hiddenAt !== null) {
        await notice(tx, seller, { kind: 'offers_restored', hiddenOfferCount: res.count });
      }
      return res;
    });
    summary.recovered += 1;
    summary.variantIds.push(...back.variantIds);
  }

  summary.variantIds = [...new Set(summary.variantIds)];
  return summary;
}
