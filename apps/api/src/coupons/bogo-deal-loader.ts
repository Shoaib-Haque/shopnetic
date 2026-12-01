import type { BogoDeal, BogoDealProduct } from '@shopnetic/db';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { BogoDealForEval, DealProductForEval } from './bogo-eval.js';

type DealWithProducts = BogoDeal & { products: BogoDealProduct[] };

/** Product titles and slugs for a set of product ids (deal lists keep their own order). */
export async function loadDealProductInfo(
  prisma: PrismaService,
  productIds: readonly string[],
): Promise<Map<string, DealProductForEval>> {
  const ids = [...new Set(productIds)];
  if (ids.length === 0) return new Map();
  const rows = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, slug: true, titleI18n: true },
  });
  const out = new Map<string, DealProductForEval>();
  for (const r of rows) {
    out.set(r.id, { productId: r.id, slug: r.slug, title: titleOf(r.titleI18n, r.slug) });
  }
  return out;
}

function titleOf(titleI18n: unknown, fallback: string): string {
  if (titleI18n && typeof titleI18n === 'object' && 'en' in titleI18n) {
    const en: unknown = titleI18n.en;
    if (typeof en === 'string' && en.length > 0) return en;
  }
  return fallback;
}

/** Buy and get lists in insertion order (row ids are time-ordered UUIDv7). */
export function splitDealLists(
  deal: DealWithProducts,
  info: ReadonlyMap<string, DealProductForEval>,
): { buy: DealProductForEval[]; get: DealProductForEval[] } {
  const rows = [...deal.products].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const pick = (role: 'buy' | 'get'): DealProductForEval[] =>
    rows
      .filter((r) => r.role === role)
      .map((r) => info.get(r.productId) ?? { productId: r.productId, title: '', slug: '' });
  return { buy: pick('buy'), get: pick('get') };
}

export function toDealForEval(
  deal: DealWithProducts,
  info: ReadonlyMap<string, DealProductForEval>,
  sellerName: string | null,
): BogoDealForEval {
  const lists = splitDealLists(deal, info);
  return {
    id: deal.id,
    name: deal.name,
    ownerType: deal.ownerType === 'platform' ? 'platform' : 'seller',
    sellerId: deal.sellerId,
    sellerName,
    buyQty: deal.buyQty,
    getQty: deal.getQty,
    rewardKind: deal.rewardKind,
    percentBps: deal.percentBps,
    amountMinor: deal.amountMinor,
    maxSetsPerOrder: deal.maxSetsPerOrder,
    appliesToSaleItems: deal.appliesToSaleItems,
    budgetMinor: deal.budgetMinor,
    spentMinor: deal.spentMinor,
    createdAt: deal.createdAt,
    buyProducts: lists.buy,
    getProducts: lists.get,
  };
}

/**
 * Live deals (active, inside their dates) for the given sellers. A standalone helper so
 * CouponService, BogoDealService, cart and checkout share it without an ESM import cycle.
 */
export async function loadLiveDeals(
  prisma: PrismaService,
  sellerIds: readonly string[],
  now: Date = new Date(),
): Promise<BogoDealForEval[]> {
  const sellers = [...new Set(sellerIds)];
  if (sellers.length === 0) return [];
  const rows = await prisma.bogoDeal.findMany({
    where: {
      status: 'active',
      startsAt: { lte: now },
      endsAt: { gt: now },
      sellerId: { in: sellers },
    },
    include: { products: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (rows.length === 0) return [];
  const info = await loadDealProductInfo(
    prisma,
    rows.flatMap((r) => r.products.map((p) => p.productId)),
  );
  const shops = await prisma.shop.findMany({
    where: { sellerId: { in: [...new Set(rows.map((r) => r.sellerId))] } },
    select: { sellerId: true, displayName: true },
  });
  const names = new Map(shops.map((s) => [s.sellerId, s.displayName]));
  return rows.map((r) => toDealForEval(r, info, names.get(r.sellerId) ?? null));
}
