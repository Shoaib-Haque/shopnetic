import type { Offer as OfferRow, Prisma, PrismaClient } from '@shopnetic/db';
import { localizedTextSchema, type LocalizedText, type Offer } from '@shopnetic/contracts';
import { DIGITAL_FILE_AVAILABLE, freeKeyCounts } from '@shopnetic/payments';

type OffersDb = Pick<
  PrismaClient | Prisma.TransactionClient,
  'offer' | 'seller' | 'variant' | 'licenseKey'
>;

/** What the cart needs to know about an offer, its shop and its product. */
export interface CartOffer {
  row: OfferRow;
  sellerName: string;
  sellerApproved: boolean;
  isProductLive: boolean;
  productTitle: LocalizedText | null;
  productKind: Offer['productKind'];
  totalAvailable: number;
}

/**
 * The offers of a whole cart in a fixed number of queries. Reading them line by line cost about 19
 * queries a line, which made "add to cart" the first thing to slow down in a sale (RV-57). A
 * deleted offer is left out.
 */
export async function loadCartOffers(
  db: OffersDb,
  offerIds: readonly string[],
): Promise<Map<string, CartOffer>> {
  if (offerIds.length === 0) return new Map();
  const rows = await db.offer.findMany({
    where: { id: { in: [...new Set(offerIds)] }, deletedAt: null },
    include: { stocks: { select: { onHand: true, reserved: true } } },
  });
  const [sellers, variants] = await Promise.all([
    db.seller.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.sellerId))] } },
      select: {
        id: true,
        legalName: true,
        status: true,
        deletedAt: true,
        shop: { select: { displayName: true } },
      },
    }),
    db.variant.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.variantId))] } },
      select: {
        id: true,
        status: true,
        deletedAt: true,
        product: { select: { titleI18n: true, kind: true, status: true, deletedAt: true } },
      },
    }),
  ]);
  const sellerById = new Map(sellers.map((s) => [s.id, s]));
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const keyOffers = rows
    .filter((r) => variantById.get(r.variantId)?.product.kind === 'digital_key')
    .map((r) => r.id);
  const freeKeys =
    keyOffers.length > 0 ? await freeKeyCounts(db, keyOffers) : new Map<string, number>();

  return new Map(
    rows.map(({ stocks, ...row }) => {
      const seller = sellerById.get(row.sellerId);
      const variant = variantById.get(row.variantId);
      const productKind = variant?.product.kind ?? 'physical';
      const offer: CartOffer = {
        row,
        sellerName: seller?.shop?.displayName ?? seller?.legalName ?? 'Unknown Seller',
        sellerApproved: seller?.status === 'approved' && !seller.deletedAt,
        isProductLive: Boolean(
          variant &&
            !variant.deletedAt &&
            variant.status === 'active' &&
            !variant.product.deletedAt &&
            variant.product.status === 'active',
        ),
        productTitle: localizedTextSchema.safeParse(variant?.product.titleI18n).data ?? null,
        productKind,
        totalAvailable:
          productKind === 'digital_key'
            ? (freeKeys.get(row.id) ?? 0)
            : productKind === 'digital_file'
              ? DIGITAL_FILE_AVAILABLE
              : stocks.reduce((sum, s) => sum + Math.max(0, s.onHand - s.reserved), 0),
      };
      return [row.id, offer] as const;
    }),
  );
}
