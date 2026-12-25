import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  SELLER_HEALTH_HISTORY_DAYS,
  SELLER_HEALTH_LIMITS,
  SELLER_HEALTH_METRIC_KEYS,
  SELLER_HEALTH_MIN_ORDERS,
  healthRatePct,
  sellerHealthMetricLevel,
  type SellerHealth,
  type SellerHealthMetricKey,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertMemberCan, ownSellerWhere } from './acting-seller.js';

interface DayRow {
  day: Date;
  level: SellerHealth['level'];
  odrDefects: number;
  odrOrders: number;
  lsrLate: number;
  lsrShipped: number;
  crCancelled: number;
  crOrders: number;
  vtrScanned: number;
  vtrLabels: number;
  returnRequests: number;
  returnDelivered: number;
}

function counts(row: DayRow, key: SellerHealthMetricKey): { num: number; den: number } {
  switch (key) {
    case 'odr':
      return { num: row.odrDefects, den: row.odrOrders };
    case 'lsr':
      return { num: row.lsrLate, den: row.lsrShipped };
    case 'cr':
      return { num: row.crCancelled, den: row.crOrders };
    case 'vtr':
      return { num: row.vtrScanned, den: row.vtrLabels };
  }
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** plan/53 SD0: reads the nightly `seller.health_day` rows for the seller page and admin card. */
@Injectable()
export class SellerHealthService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The actor's shop. Suspended and offboarding sellers may read their health too (they need it to
   * appeal, SD-D9). A member needs `permission`: reports to read, shop settings to appeal.
   */
  async sellerIdOf(
    actor: Actor,
    permission: Permission = Permission.SELLER_ANALYTICS_READ,
  ): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true, deletedAt: true },
    });
    if (
      !seller ||
      seller.deletedAt ||
      !['approved', 'suspended', 'offboarding'].includes(seller.status)
    ) {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: 'Seller is not approved or not found',
      });
    }
    assertMemberCan(actor, seller.id, permission);
    return seller.id;
  }

  async forSeller(sellerId: string, now = new Date()): Promise<SellerHealth> {
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
      select: { ratingAvg: true, ratingCount: true, replyBucket: true },
    });
    if (!seller) throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'Seller not found' });

    const since = new Date(now.getTime() - SELLER_HEALTH_HISTORY_DAYS * 86_400_000);
    const rows: DayRow[] = await this.prisma.sellerHealthDay.findMany({
      where: { sellerId, day: { gte: since } },
      orderBy: { day: 'asc' },
      select: {
        day: true,
        level: true,
        odrDefects: true,
        odrOrders: true,
        lsrLate: true,
        lsrShipped: true,
        crCancelled: true,
        crOrders: true,
        vtrScanned: true,
        vtrLabels: true,
        returnRequests: true,
        returnDelivered: true,
      },
    });
    const latest = rows.at(-1) ?? null;

    const metrics = SELLER_HEALTH_METRIC_KEYS.map((key) => {
      const { num, den } = latest ? counts(latest, key) : { num: 0, den: 0 };
      const limit = SELLER_HEALTH_LIMITS[key];
      return {
        key,
        level: sellerHealthMetricLevel(key, num, den),
        num,
        den,
        ratePct: healthRatePct(num, den),
        limitPct: limit.limitPct,
        kind: limit.kind,
        windowDays: limit.windowDays,
      };
    });

    return {
      asOf: latest ? isoDay(latest.day) : null,
      level: latest?.level ?? 'not_enough',
      minOrders: SELLER_HEALTH_MIN_ORDERS,
      metrics,
      returnRate: {
        num: latest?.returnRequests ?? 0,
        den: latest?.returnDelivered ?? 0,
        ratePct: latest ? healthRatePct(latest.returnRequests, latest.returnDelivered) : null,
        windowDays: 30,
      },
      rating: { avg: Number(seller.ratingAvg), count: seller.ratingCount },
      replyBucket: seller.replyBucket,
      history: rows.map((r) => ({
        day: isoDay(r.day),
        level: r.level,
        odr: healthRatePct(r.odrDefects, r.odrOrders),
        lsr: healthRatePct(r.lsrLate, r.lsrShipped),
        cr: healthRatePct(r.crCancelled, r.crOrders),
        vtr: healthRatePct(r.vtrScanned, r.vtrLabels),
      })),
    };
  }
}
