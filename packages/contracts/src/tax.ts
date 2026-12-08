import { z } from 'zod';

/** Stripe tax code, e.g. `txcd_99999999` (plan/33 TX-T3). */
export const TAX_CODE_PATTERN = /^txcd_\d{8}$/;
export const taxCodeSchema = z.string().regex(TAX_CODE_PATTERN, 'must look like txcd_12345678');

/** General tangible goods: used when neither the product nor a category sets a code. */
export const GENERAL_GOODS_TAX_CODE = 'txcd_99999999';
/** Stripe's code for shipping charges (plan/33 TX-T5). */
export const SHIPPING_TAX_CODE = 'txcd_92010001';

/** One entry of Stripe's tax code list, as shown in the admin picker (TX-T4). */
export const taxCodeOptionSchema = z.object({
  id: taxCodeSchema,
  name: z.string(),
  description: z.string(),
});
export type TaxCodeOption = z.infer<typeof taxCodeOptionSchema>;

export const taxCodeSourceSchema = z.enum(['product', 'category', 'default']);
export type TaxCodeSource = z.infer<typeof taxCodeSourceSchema>;

/** The code a product is taxed with and where it came from (TX-T3). */
export const effectiveTaxCodeSchema = z.object({
  code: taxCodeSchema,
  source: taxCodeSourceSchema,
  /** The category that set it (`source = category`), else null. */
  categoryId: z.string().nullable(),
  /** Stripe's name for the code; null when the list could not be read. */
  name: z.string().nullable(),
});
export type EffectiveTaxCode = z.infer<typeof effectiveTaxCodeSchema>;

/**
 * Effective tax code: the product's own code, else the nearest category on the way up (`chain`
 * starts at the product's category and goes to the root), else general goods (TX-T3).
 */
export function resolveTaxCode(
  productCode: string | null,
  chain: ReadonlyArray<{ id: string; taxCode: string | null }>,
): Omit<EffectiveTaxCode, 'name'> {
  if (productCode) return { code: productCode, source: 'product', categoryId: null };
  for (const c of chain) {
    if (c.taxCode) return { code: c.taxCode, source: 'category', categoryId: c.id };
  }
  return { code: GENERAL_GOODS_TAX_CODE, source: 'default', categoryId: null };
}

/** Category ids from `id` up to the root, using a parent lookup (admin category lists). */
export function categoryChain<T extends { id: string; parentId: string | null }>(
  id: string | null,
  byId: ReadonlyMap<string, T>,
): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  let cur = id === null ? undefined : byId.get(id);
  while (cur && !seen.has(cur.id)) {
    out.push(cur);
    seen.add(cur.id);
    cur = cur.parentId === null ? undefined : byId.get(cur.parentId);
  }
  return out;
}

// ── Tax-exempt buyers (TX-D6, TX-T17, TX-T18) ─────────────────────────────────

export const TAX_EXEMPT_REASON_MIN = 3;
export const TAX_EXEMPT_REASON_MAX = 200;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

export const buyerTaxExemptSchema = z.object({
  reason: z.string(),
  /** Last exempt day (UTC, inclusive); null = no end date. */
  until: isoDate.nullable(),
  setAt: z.string().datetime(),
  setByEmail: z.string().nullable(),
  /** False once `until` is in the past (kept for the record until removed). */
  active: z.boolean(),
});
export type BuyerTaxExempt = z.infer<typeof buyerTaxExemptSchema>;

export const adminBuyerTaxExemptInputSchema = z.object({
  reason: z.string().trim().min(TAX_EXEMPT_REASON_MIN).max(TAX_EXEMPT_REASON_MAX),
  until: isoDate.nullable().default(null),
  expectedUpdatedAt: z.string().datetime(),
});
export type AdminBuyerTaxExemptInput = z.input<typeof adminBuyerTaxExemptInputSchema>;
export type AdminBuyerTaxExemptParsed = z.output<typeof adminBuyerTaxExemptInputSchema>;

export const adminBuyerTaxExemptRemoveSchema = z.object({
  expectedUpdatedAt: z.string().datetime(),
});
export type AdminBuyerTaxExemptRemove = z.infer<typeof adminBuyerTaxExemptRemoveSchema>;

/** Exempt on `today` (YYYY-MM-DD, UTC) when a reason is set and the end date is not past. */
export function isTaxExemptOn(
  exempt: { reason: string | null; until: string | null },
  today: string,
): boolean {
  return exempt.reason !== null && (exempt.until === null || exempt.until >= today);
}
