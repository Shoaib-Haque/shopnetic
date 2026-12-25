import {
  SELLER_ORDER_TAB_STATUSES,
  healthRatePct,
  type SellerHealthLevel,
  type SellerMemberPermission,
} from '@shopnetic/contracts';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import type { NotificationDispatchJob } from '@shopnetic/events';

export const SELLER_DIGEST_QUEUE_NAME = 'seller-weekly-digest';
export const SELLER_DIGEST_SCHEDULER_ID = 'seller-weekly-digest-monday';
/** Mondays 09:00 New York time (SD-P9); the scheduler follows daylight saving. */
export const SELLER_DIGEST_PATTERN = '0 9 * * 1';
export const SELLER_DIGEST_TZ = 'America/New_York';

const DAY_MS = 86_400_000;
const CURRENCY = 'USD';

export interface DigestSales {
  grossSalesMinor: bigint;
  refundsMinor: bigint;
  paidParcels: number;
  units: number;
}

export interface DigestTasks {
  toConfirm: number;
  toPack: number;
  returnsToInspect: number;
  disputesToAnswer: number;
  messagesWaiting: number;
}

const NO_SALES: DigestSales = { grossSalesMinor: 0n, refundsMinor: 0n, paidParcels: 0, units: 0 };
const NO_TASKS: DigestTasks = {
  toConfirm: 0,
  toPack: 0,
  returnsToInspect: 0,
  disputesToAnswer: 0,
  messagesWaiting: 0,
};

/** The last full Monday to Sunday in UTC, the days the reports use. */
export function lastFullWeek(now: Date): { from: Date; to: Date } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceMonday = (new Date(today).getUTCDay() + 6) % 7;
  const monday = today - sinceMonday * DAY_MS;
  return { from: new Date(monday - 7 * DAY_MS), to: new Date(monday - DAY_MS) };
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: CURRENCY });
const money = (minor: bigint) => usd.format(Number(minor) / 100);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const shortDay = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d);

/** " (up 12% on the week before)", or nothing when there is nothing to compare with. */
function change(current: bigint, previous: bigint): string {
  if (previous <= 0n) return '';
  const pct = Math.round((Number(current - previous) / Number(previous)) * 100);
  if (pct === 0) return ' (same as the week before)';
  return ` (${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% on the week before)`;
}

export function salesText(sales: DigestSales, previous: DigestSales): string {
  return [
    `Sales: ${money(sales.grossSalesMinor)}${change(sales.grossSalesMinor, previous.grossSalesMinor)}`,
    `Paid parcels: ${sales.paidParcels}`,
    `Units: ${sales.units}`,
    `Refunds: ${money(sales.refundsMinor)}`,
  ].join('\n');
}

const LEVEL_TEXT: Record<SellerHealthLevel, string> = {
  good: 'Good',
  at_risk: 'At risk',
  poor: 'Poor',
  not_enough: 'Not enough orders yet',
};

type HealthDay = Prisma.SellerHealthDayGetPayload<object>;

export function healthText(day: HealthDay | undefined): string {
  if (!day || day.level === 'not_enough') return LEVEL_TEXT.not_enough;
  const rate = (label: string, num: number, den: number) => {
    const pct = healthRatePct(num, den);
    return pct === null ? null : `${label}: ${pct.toFixed(1)}%`;
  };
  return [
    LEVEL_TEXT[day.level],
    rate('Order defect rate', day.odrDefects, day.odrOrders),
    rate('Late shipment rate', day.lsrLate, day.lsrShipped),
    rate('Cancellation rate', day.crCancelled, day.crOrders),
    rate('Valid tracking rate', day.vtrScanned, day.vtrLabels),
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function tasksText(tasks: DigestTasks): string {
  const lines = [
    tasks.toConfirm > 0 && `${plural(tasks.toConfirm, 'order', 'orders')} to confirm`,
    tasks.toPack > 0 && `${plural(tasks.toPack, 'order', 'orders')} to pack`,
    tasks.returnsToInspect > 0 &&
      `${plural(tasks.returnsToInspect, 'return', 'returns')} to inspect`,
    tasks.disputesToAnswer > 0 &&
      `${plural(tasks.disputesToAnswer, 'dispute', 'disputes')} to answer`,
    tasks.messagesWaiting > 0 &&
      `${plural(tasks.messagesWaiting, 'buyer message', 'buyer messages')} waiting for a reply`,
  ].filter((line) => line !== false);
  return lines.length > 0 ? lines.map((l) => `- ${l}`).join('\n') : 'Nothing is waiting for you.';
}

const openTasks = (t: DigestTasks) =>
  t.toConfirm + t.toPack + t.returnsToInspect + t.disputesToAnswer + t.messagesWaiting;

/** Open work per seller, counted like the seller portal's own tabs. */
async function loadTasks(prisma: PrismaClient): Promise<Map<string, DigestTasks>> {
  const [orders, returns, disputes, messages] = await Promise.all([
    prisma.$queryRaw<Array<{ sellerId: string; toConfirm: number; toPack: number }>>(Prisma.sql`
      SELECT so.seller_id AS "sellerId",
        COUNT(*) FILTER (WHERE so.status::text = ANY(${SELLER_ORDER_TAB_STATUSES.to_confirm}))::int AS "toConfirm",
        COUNT(*) FILTER (WHERE so.status::text <> ALL(${SELLER_ORDER_TAB_STATUSES.to_confirm}))::int AS "toPack"
      FROM orders.sub_order so
      WHERE so.status::text = ANY(${[
        ...SELLER_ORDER_TAB_STATUSES.to_confirm,
        ...SELLER_ORDER_TAB_STATUSES.to_pack,
      ]})
        OR (so.status = 'picked_up' AND EXISTS (
          SELECT 1 FROM orders.parcel p WHERE p.sub_order_id = so.id AND p.status = 'waiting'))
      GROUP BY so.seller_id`),
    prisma.returnRequest.groupBy({
      by: ['sellerId'],
      where: { status: 'received' },
      _count: { _all: true },
    }),
    prisma.disputeCase.groupBy({
      by: ['sellerId'],
      where: { status: { in: ['opened', 'seller_response_pending'] } },
      _count: { _all: true },
    }),
    // One open turn per thread; a buyer the seller blocked cannot be answered (plan/48).
    prisma.$queryRaw<Array<{ sellerId: string; count: number }>>(Prisma.sql`
      SELECT t.seller_id AS "sellerId", COUNT(DISTINCT t.id)::int AS "count"
      FROM messaging.reply_stat r
      JOIN messaging.thread t ON t.id = r.thread_id
      WHERE r.seller_reply_at IS NULL AND t.locked_at IS NULL
        AND NOT (t.kind = 'pre_sale' AND EXISTS (
          SELECT 1 FROM messaging.block b
          WHERE b.seller_id = t.seller_id AND b.buyer_account_id = t.buyer_account_id))
      GROUP BY t.seller_id`),
  ]);
  const map = new Map<string, DigestTasks>();
  const of = (id: string) => {
    const found = map.get(id) ?? { ...NO_TASKS };
    map.set(id, found);
    return found;
  };
  for (const r of orders)
    Object.assign(of(r.sellerId), { toConfirm: r.toConfirm, toPack: r.toPack });
  for (const r of returns) of(r.sellerId).returnsToInspect = r._count._all;
  for (const r of disputes) of(r.sellerId).disputesToAnswer = r._count._all;
  for (const r of messages) of(r.sellerId).messagesWaiting = r.count;
  return map;
}

async function loadSales(
  prisma: PrismaClient,
  from: Date,
  to: Date,
): Promise<Map<string, DigestSales>> {
  const rows = await prisma.dailySellerReport.groupBy({
    by: ['sellerId'],
    where: { day: { gte: from, lte: to }, currency: CURRENCY },
    _sum: { grossSalesMinor: true, refundsMinor: true, paidParcels: true, units: true },
  });
  return new Map(
    rows.map((r) => [
      r.sellerId,
      {
        grossSalesMinor: r._sum.grossSalesMinor ?? 0n,
        refundsMinor: r._sum.refundsMinor ?? 0n,
        paidParcels: r._sum.paidParcels ?? 0,
        units: r._sum.units ?? 0,
      },
    ]),
  );
}

/**
 * plan/53 SD4 (SD-D7, SD-P9): the Monday email to approved shops with a paid parcel last week or
 * something to do now, to the owner and the Managers (SD5). The event id holds the week, so a rerun never sends a second email; the
 * seller's own switch is checked by the notification dispatcher.
 */
export async function sendSellerWeeklyDigests(deps: {
  prisma: PrismaClient;
  sellerWebUrl: string;
  dispatch: (job: NotificationDispatchJob) => Promise<unknown>;
  now?: Date;
}): Promise<{ week: string; sent: number; skipped: number }> {
  const { prisma, sellerWebUrl } = deps;
  const { from, to } = lastFullWeek(deps.now ?? new Date());
  const before = (d: Date) => new Date(d.getTime() - 7 * DAY_MS);
  const [sellers, sales, previous, tasks, health] = await Promise.all([
    prisma.seller.findMany({
      where: { status: 'approved', deletedAt: null },
      select: {
        id: true,
        accountId: true,
        members: {
          // The email shows sales, so a Manager without the reports tick does not get it.
          where: {
            role: 'manager',
            removedAt: null,
            permissions: { has: 'seller.analytics:read' satisfies SellerMemberPermission },
          },
          select: { accountId: true },
        },
      },
      orderBy: { id: 'asc' },
    }),
    loadSales(prisma, from, to),
    loadSales(prisma, before(from), before(to)),
    loadTasks(prisma),
    // Newest row per seller; older than the week itself says nothing about today.
    prisma.sellerHealthDay.findMany({
      where: { day: { gte: from } },
      orderBy: [{ sellerId: 'asc' }, { day: 'desc' }],
      distinct: ['sellerId'],
    }),
  ]);
  const healthOf = new Map(health.map((h) => [h.sellerId, h]));
  const week = from.toISOString().slice(0, 10);
  const weekText = `${shortDay(from)} to ${shortDay(to)}`;

  let sent = 0;
  for (const seller of sellers) {
    const s = sales.get(seller.id) ?? NO_SALES;
    const t = tasks.get(seller.id) ?? NO_TASKS;
    if (s.paidParcels === 0 && openTasks(t) === 0) continue;
    const payload = {
      weekText,
      salesText: salesText(s, previous.get(seller.id) ?? NO_SALES),
      healthText: healthText(healthOf.get(seller.id)),
      tasksText: tasksText(t),
      dashboardLink: `${sellerWebUrl}/en/dashboard`,
      settingsLink: `${sellerWebUrl}/en/settings/notifications`,
    };
    const eventId = `seller_weekly_digest:${seller.id}:${week}`;
    await deps.dispatch({
      eventId,
      eventKey: 'seller.weekly_digest',
      accountIds: [seller.accountId, ...seller.members.map((m) => m.accountId)],
      payload: {
        ...payload,
        _fallbackSubject: `Your Shopnetic week: ${weekText}`,
        _fallbackText: `Last week (${weekText})\n${payload.salesText}\n\nTo do\n${payload.tasksText}\n\nAccount health\n${payload.healthText}\n\n${payload.dashboardLink}\n\nTurn this email off: ${payload.settingsLink}`,
      },
      correlationId: eventId,
    });
    sent += 1;
  }
  return { week, sent, skipped: sellers.length - sent };
}
