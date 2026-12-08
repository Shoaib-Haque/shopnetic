import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import {
  GENERAL_GOODS_TAX_CODE,
  isTaxExemptOn,
  warehouseAddressSchema,
  type CheckoutTaxExempt,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import type { TaxShipFrom } from './tax.types.js';

function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Reads what a tax quote needs besides the cart (plan/33 TX-T7): the effective tax code per
 * product, the ship-from address per seller and the buyer's exemption.
 */
@Injectable()
export class TaxInputsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Effective code per product: product code, else the nearest category up the tree with a code
   * (archived ancestors count, same as `resolveTaxCode`), else general goods.
   */
  async taxCodesFor(productIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(productIds)];
    const out = new Map<string, string>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.$queryRaw<
      { product_id: string; product_code: string | null; category_code: string | null }[]
    >(Prisma.sql`
      SELECT p.id AS product_id,
             p.tax_code AS product_code,
             (SELECT a.tax_code
                FROM catalog.category a
                JOIN catalog.category c ON c.id = p.category_id
               WHERE a.path @> c.path AND a.tax_code IS NOT NULL
               ORDER BY nlevel(a.path) DESC
               LIMIT 1) AS category_code
        FROM catalog.product p
       WHERE p.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`);
    for (const r of rows) {
      out.set(r.product_id, r.product_code ?? r.category_code ?? GENERAL_GOODS_TAX_CODE);
    }
    for (const id of ids) if (!out.has(id)) out.set(id, GENERAL_GOODS_TAX_CODE);
    return out;
  }

  /**
   * Ship-from per seller: the default live warehouse, else the oldest live one. The quote runs
   * before stock is held, so the exact warehouse is not known yet. A missing or unreadable
   * address gives null (Stripe then uses the head office).
   */
  async shipFromFor(sellerIds: readonly string[]): Promise<Map<string, TaxShipFrom | null>> {
    const ids = [...new Set(sellerIds)];
    const out = new Map<string, TaxShipFrom | null>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.warehouse.findMany({
      where: { sellerId: { in: ids }, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: { sellerId: true, address: true },
    });
    for (const r of rows) {
      if (out.has(r.sellerId)) continue;
      const parsed = warehouseAddressSchema.safeParse(r.address);
      out.set(
        r.sellerId,
        parsed.success && parsed.data.country === 'US'
          ? {
              line1: parsed.data.line1,
              line2: parsed.data.line2 ?? null,
              city: parsed.data.city,
              state: parsed.data.state ?? null,
              postalCode: parsed.data.postalCode,
              country: parsed.data.country,
            }
          : null,
      );
    }
    for (const id of ids) if (!out.has(id)) out.set(id, null);
    return out;
  }

  /** The buyer's exemption in force today (UTC), or null (plan/33 TX-T17). */
  async exemptionFor(accountId: string, now: Date = new Date()): Promise<CheckoutTaxExempt | null> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { taxExemptReason: true, taxExemptUntil: true },
    });
    if (!account) return null;
    const until = account.taxExemptUntil ? utcDay(account.taxExemptUntil) : null;
    return isTaxExemptOn({ reason: account.taxExemptReason, until }, utcDay(now))
      ? { until }
      : null;
  }
}
