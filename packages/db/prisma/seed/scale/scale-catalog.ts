/**
 * High-volume catalog seeder (5,000+ products by default, configurable via
 * `SEED_SCALE_COUNT`). Reads real scraped product templates + local images
 * from `./catalog-data.json` and `apps/api/public/seed-media/scale/` and
 * batch-inserts idempotent Products, Variants, MediaAssets, Offers, Stock,
 * and Buybox winners across existing demo sellers.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prisma, type PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import { upsertBrand, upsertCategory } from '../factories.js';
import { seedMediaUrl } from '../fixtures/seed-media.js';

interface ScrapedItem {
  title: string;
  description: string;
  category: string;
  brand: string | null;
  priceMinor: number;
  weightGrams: number;
  files: string[];
}

interface ScrapedDataset {
  fetchedAt: string;
  count: number;
  items: ScrapedItem[];
}

const EDITION_MODIFIERS = [
  '',
  'Pro',
  'Plus',
  'Studio',
  'Essential',
  'Lite',
  'Classic',
  'Prime',
  'Ultra',
  'Max',
  'Air',
  'Core',
  'Select',
  'Signature',
  'Active',
  'Compact',
  'Heritage',
  'Modern',
  'Deluxe',
  'Sport',
  'Urban',
  'Travel',
  '2026 Edition',
  'Series II',
  'Series III',
] as const;

const CATEGORY_MAP: Record<string, { parent: string | null; slug: string; name: string }> = {
  smartphones: { parent: 'electronics', slug: 'phones', name: 'Phones' },
  laptops: { parent: 'electronics', slug: 'laptops', name: 'Laptops' },
  tablets: { parent: 'electronics', slug: 'tablets', name: 'Tablets' },
  'mobile-accessories': {
    parent: 'electronics',
    slug: 'mobile-accessories',
    name: 'Mobile Accessories',
  },
  electronics: { parent: null, slug: 'electronics', name: 'Electronics' },
  'mens-shirts': { parent: 'mens-clothing', slug: 't-shirts', name: 'T-Shirts' },
  'men-s-clothing': { parent: 'mens-clothing', slug: 't-shirts', name: 'T-Shirts' },
  tops: { parent: 'womens-clothing', slug: 'tops', name: 'Tops' },
  'womens-dresses': { parent: 'womens-clothing', slug: 'dresses', name: 'Dresses' },
  'women-s-clothing': { parent: 'womens-clothing', slug: 'dresses', name: 'Dresses' },
  'mens-shoes': { parent: 'fashion', slug: 'shoes', name: 'Shoes' },
  'womens-shoes': { parent: 'fashion', slug: 'shoes', name: 'Shoes' },
  'mens-watches': { parent: 'fashion', slug: 'watches', name: 'Watches' },
  'womens-watches': { parent: 'fashion', slug: 'watches', name: 'Watches' },
  'womens-bags': { parent: 'fashion', slug: 'bags', name: 'Bags' },
  'womens-jewellery': { parent: 'fashion', slug: 'jewelry', name: 'Jewelry' },
  jewelery: { parent: 'fashion', slug: 'jewelry', name: 'Jewelry' },
  sunglasses: { parent: 'fashion', slug: 'sunglasses', name: 'Sunglasses' },
  'kitchen-accessories': { parent: 'home-kitchen', slug: 'cookware', name: 'Cookware' },
  'home-decoration': { parent: 'home-kitchen', slug: 'home-decor', name: 'Home Decor' },
  furniture: { parent: 'home-kitchen', slug: 'furniture', name: 'Furniture' },
  'sports-accessories': { parent: 'sports-outdoors', slug: 'fitness', name: 'Fitness' },
  beauty: { parent: 'home-kitchen', slug: 'beauty-care', name: 'Beauty & Personal Care' },
  fragrances: { parent: 'home-kitchen', slug: 'beauty-care', name: 'Beauty & Personal Care' },
  'skin-care': { parent: 'home-kitchen', slug: 'beauty-care', name: 'Beauty & Personal Care' },
  groceries: { parent: 'home-kitchen', slug: 'pantry', name: 'Pantry & Groceries' },
  motorcycle: { parent: 'sports-outdoors', slug: 'automotive', name: 'Automotive & Gear' },
  vehicle: { parent: 'sports-outdoors', slug: 'automotive', name: 'Automotive & Gear' },
};

function deterministicUuid(key: string): string {
  const hex = createHash('sha256').update(`shopnetic-scale:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'item'
  );
}

async function chunkInsert<T>(
  rows: T[],
  batchSize: number,
  fn: (chunk: T[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += batchSize) {
    await fn(rows.slice(i, i + batchSize));
  }
}

export async function seedScaleCatalog(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
  targetCount = Number(process.env['SEED_SCALE_COUNT'] ?? 5200),
): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const raw = readFileSync(join(here, 'catalog-data.json'), 'utf8');
  const dataset = JSON.parse(raw) as ScrapedDataset;
  if (dataset.items.length === 0) {
    throw new Error('catalog-data.json has 0 items');
  }

  // Ensure sellers & warehouses exist in DB
  const sellers = await prisma.seller.findMany({
    where: { status: 'approved' },
    include: { shop: true },
    take: 8,
  });
  const warehouses = await prisma.warehouse.findMany({
    where: { sellerId: { in: sellers.map((s) => s.id) }, isDefault: true },
  });
  const whBySeller = new Map<string, string>();
  for (const w of warehouses) {
    if (!whBySeller.has(w.sellerId)) whBySeller.set(w.sellerId, w.id);
  }
  const usableSellers = sellers
    .filter((s) => s.shop && whBySeller.has(s.id))
    .map((s) => ({
      id: s.id,
      shop: s.shop!,
      warehouseId: whBySeller.get(s.id)!,
    }));
  if (usableSellers.length === 0) {
    throw new Error(
      'No approved sellers with shops & default warehouses found. Run db:seed:dev first.',
    );
  }

  // Ensure category mappings exist (populate { id, path } for ltree)
  const catIdByScraped = new Map<string, string>();
  const existingCats = await prisma.$queryRaw<Array<{ id: string; slug: string; path: string }>>`
    SELECT id::text AS id, slug, path::text AS path FROM catalog.category
  `;
  for (const c of existingCats) {
    ctx.category.set(c.slug, { id: c.id, path: c.path });
  }

  for (const item of dataset.items) {
    if (catIdByScraped.has(item.category)) continue;
    const mapped = CATEGORY_MAP[item.category] ?? {
      parent: null,
      slug: item.category,
      name: item.category
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' '),
    };
    let cat = ctx.category.get(mapped.slug);
    if (!cat) {
      await upsertCategory(prisma, ctx, {
        parent: mapped.parent && ctx.category.has(mapped.parent) ? mapped.parent : null,
        slug: mapped.slug,
        name: mapped.name,
        brandRequirement: 'optional',
      });
      cat = ctx.category.get(mapped.slug);
    }
    if (cat) catIdByScraped.set(item.category, cat.id);
  }

  // Ensure brands exist
  const brandIdByName = new Map<string, string>();
  const existingBrands = await prisma.brand.findMany({ select: { id: true, slug: true } });
  for (const b of existingBrands) ctx.brand.set(b.slug, b.id);

  for (const item of dataset.items) {
    if (!item.brand) continue;
    const bSlug = slugify(item.brand);
    if (!ctx.brand.has(bSlug)) {
      await upsertBrand(prisma, ctx, { slug: bSlug, name: item.brand });
    }
    const bId = ctx.brand.get(bSlug);
    if (bId) brandIdByName.set(item.brand, bId);
  }

  const fallbackCatId = Array.from(catIdByScraped.values())[0];
  if (!fallbackCatId) throw new Error('No categories available for scale seed.');

  const now = new Date();
  const productRows: Prisma.ProductCreateManyInput[] = [];
  const variantRows: Prisma.VariantCreateManyInput[] = [];
  const mediaRows: Prisma.MediaAssetCreateManyInput[] = [];
  const offerRows: Prisma.OfferCreateManyInput[] = [];
  const stockRows: Prisma.StockCreateManyInput[] = [];
  const buyboxRows: Prisma.BuyboxCreateManyInput[] = [];

  for (let i = 0; i < targetCount; i++) {
    const src = dataset.items[i % dataset.items.length]!;
    const cycle = Math.floor(i / dataset.items.length);
    const mod = EDITION_MODIFIERS[cycle % EDITION_MODIFIERS.length] ?? '';
    const suffix = cycle >= EDITION_MODIFIERS.length ? ` #${cycle + 1}` : '';
    const title = mod ? `${src.title} ${mod}${suffix}` : src.title;
    const num = String(i + 1).padStart(5, '0');
    const slug = `sc-${num}-${slugify(title)}`;
    const productId = deterministicUuid(`product:${slug}`);
    const categoryId = catIdByScraped.get(src.category) ?? fallbackCatId;
    const brandId = src.brand ? (brandIdByName.get(src.brand) ?? null) : null;
    const priceJitter = ((i % 7) - 3) * 100;
    const basePrice = BigInt(Math.max(199, src.priceMinor + priceJitter));

    productRows.push({
      id: productId,
      categoryId,
      brandId,
      titleI18n: { en: title },
      descriptionI18n: { en: src.description },
      slug,
      status: 'active',
      basePriceMinor: basePrice,
      currency: 'USD',
      kind: 'physical',
      ratingAvg: Number((3.8 + (i % 13) * 0.1).toFixed(2)),
      ratingCount: 5 + (i % 140),
      updatedAt: now,
    });

    // Reuse same category/product images on similar products
    src.files.forEach((file, pos) => {
      mediaRows.push({
        id: deterministicUuid(`media:${slug}:${pos}`),
        ownerType: 'product',
        ownerId: productId,
        kind: 'image',
        fileKey: seedMediaUrl(file),
        altI18n: { en: title },
        position: pos,
        status: 'active',
        imageType: pos === 0 ? 'main' : 'lifestyle',
        updatedAt: now,
      });
    });

    // 1 or 2 variants per product (every 2nd product has 2 variants -> ~7,800 variants for 5,200 products)
    const variantCount = i % 2 === 0 ? 2 : 1;
    for (let v = 0; v < variantCount; v++) {
      const variantId = deterministicUuid(`variant:${slug}:${v}`);
      const skuCode = `SC-${num}-${v + 1}`;
      const comboSignature = v === 0 ? 'default' : `edition=${v + 1}`;
      variantRows.push({
        id: variantId,
        productId,
        skuCode,
        weightG: src.weightGrams + v * 50,
        comboSignature,
        status: 'active',
        position: v,
        updatedAt: now,
      });

      const sellerA = usableSellers[i % usableSellers.length]!;
      const sellerB = usableSellers[(i + 1) % usableSellers.length]!;
      const offerCount = usableSellers.length > 1 && i % 3 === 0 ? 2 : 1;
      const offerPrices: Array<{
        offerId: string;
        sellerId: string;
        shopName: string;
        price: bigint;
      }> = [];

      for (let o = 0; o < offerCount; o++) {
        const s = o === 0 ? sellerA : sellerB;
        const offerId = deterministicUuid(`offer:${slug}:${v}:${o}`);
        const price = BigInt(Math.max(199, Number(basePrice) + v * 300 + o * 150));
        offerRows.push({
          id: offerId,
          sellerId: s.id,
          variantId,
          priceMinor: price,
          currency: 'USD',
          handlingDays: 1 + (o % 2),
          status: 'active',
          minQty: 1,
          updatedAt: now,
        });
        stockRows.push({
          id: deterministicUuid(`stock:${slug}:${v}:${o}`),
          offerId,
          warehouseId: s.warehouseId,
          onHand: 25 + ((i + v + o) % 120),
          reserved: 0,
          safetyStock: 2,
          backorder: false,
          updatedAt: now,
        });
        offerPrices.push({
          offerId,
          sellerId: s.id,
          shopName: s.shop.displayName ?? 'Shopnetic Seller',
          price,
        });
      }

      const winner = offerPrices[0]!;
      const maxPrice = offerPrices[offerPrices.length - 1]!.price;
      buyboxRows.push({
        variantId,
        winningOfferId: winner.offerId,
        winningSellerId: winner.sellerId,
        winningSellerName: winner.shopName,
        winningPriceMinor: winner.price,
        winningCurrency: 'USD',
        sellerCount: offerPrices.length,
        minPriceMinor: winner.price,
        maxPriceMinor: maxPrice,
        computedAt: now,
      });
    }
  }

  log.info(
    {
      products: productRows.length,
      variants: variantRows.length,
      media: mediaRows.length,
      offers: offerRows.length,
    },
    'inserting scale catalog batches',
  );

  await chunkInsert(productRows, 500, (data) =>
    prisma.product.createMany({ data, skipDuplicates: true }),
  );
  await chunkInsert(variantRows, 500, (data) =>
    prisma.variant.createMany({ data, skipDuplicates: true }),
  );
  await chunkInsert(mediaRows, 500, (data) =>
    prisma.mediaAsset.createMany({ data, skipDuplicates: true }),
  );
  await chunkInsert(offerRows, 500, (data) =>
    prisma.offer.createMany({ data, skipDuplicates: true }),
  );
  await chunkInsert(stockRows, 500, (data) =>
    prisma.stock.createMany({ data, skipDuplicates: true }),
  );
  await chunkInsert(buyboxRows, 500, (data) =>
    prisma.buybox.createMany({ data, skipDuplicates: true }),
  );

  log.info({ products: productRows.length }, 'scale catalog seed complete');
}
