/**
 * Demo inventory & sellers — believable, edge-case-free 1P & 3P sellers,
 * warehouses, offers, stock levels, and buyboxes for catalog variants.
 */
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import { recomputeBuyboxes, upsertOffer, upsertSeller, upsertWarehouse } from '../factories.js';

export async function seedDemoInventory(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  // ── 1. Sellers ────────────────────────────────────────────────────────────
  // 1P In-house retail
  await upsertSeller(prisma, ctx, {
    accountEmail: 'admin@shopnetic.test',
    legalName: 'Shopnetic Retail Inc.',
    type: 'business',
    country: 'US',
    status: 'approved',
    shop: {
      slug: 'shopnetic-retail',
      displayName: 'Shopnetic Retail',
      description: 'Official direct marketplace store of Shopnetic.',
    },
  });

  // 3P Marketplace seller
  await upsertSeller(prisma, ctx, {
    accountEmail: 'seller@shopnetic.test',
    legalName: 'Apex Goods LLC',
    type: 'business',
    country: 'US',
    status: 'approved',
    shop: {
      slug: 'apex-sellers',
      displayName: 'Apex Sellers',
      description: 'Premier merchant for consumer goods and apparel.',
    },
  });

  // ── 2. Warehouses ─────────────────────────────────────────────────────────
  await upsertWarehouse(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    name: 'Shopnetic Central FC (Austin)',
    isDefault: true,
    address: {
      line1: '100 Fulfillment Way',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
    },
  });

  await upsertWarehouse(prisma, ctx, {
    sellerSlug: 'apex-sellers',
    name: 'Apex West Coast Hub (LA)',
    isDefault: true,
    address: {
      line1: '500 Logistics Blvd',
      city: 'Los Angeles',
      state: 'CA',
      postalCode: '90001',
      country: 'US',
    },
  });

  // ── 3. Offers & Stock ─────────────────────────────────────────────────────
  // Classic Cotton Tee (TEE-BLK-S, TEE-BLK-M, TEE-WHT-M, TEE-BLU-L)
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-BLK-S',
    priceMinor: 1999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 100,
  });

  // TEE-BLK-M has competing offers: Shopnetic Retail @ $19.99 vs Apex Sellers @ $17.99 (Apex wins buybox!)
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-BLK-M',
    priceMinor: 1999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 150,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'apex-sellers',
    sku: 'TEE-BLK-M',
    priceMinor: 1799,
    salePriceMinor: 1699,
    currency: 'USD',
    warehouseName: 'Apex West Coast Hub (LA)',
    onHand: 40,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-WHT-M',
    priceMinor: 1999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 80,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-BLU-L',
    priceMinor: 2199,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 60,
  });

  // Galaxy S Flagship (GS-128-BLK, GS-256-BLK, GS-256-WHT)
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'GS-128-BLK',
    priceMinor: 79999,
    salePriceMinor: 74999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 25,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'GS-256-BLK',
    priceMinor: 89999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 15,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'GS-256-WHT',
    priceMinor: 89999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 10,
  });

  // QuietComfort Headphones (QC-BLK, QC-WHT)
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'QC-BLK',
    priceMinor: 34999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 50,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'QC-WHT',
    priceMinor: 34999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });

  // Slim Fit Jeans (JEANS-SLIM-32)
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'JEANS-SLIM-32',
    priceMinor: 5999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 45,
  });

  // ── Expanded Demo Offers ──────────────────────────────────────────────────
  // Phones: iPhone 15 Pro & Pixel 8 Pro
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'IP15P-128',
    priceMinor: 99999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 30,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'apex-sellers',
    sku: 'IP15P-128',
    priceMinor: 97999,
    salePriceMinor: 94999,
    currency: 'USD',
    warehouseName: 'Apex West Coast Hub (LA)',
    onHand: 15,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'IP15P-256',
    priceMinor: 109999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 20,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'PIX8-128',
    priceMinor: 89999,
    salePriceMinor: 84999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 25,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'PIX8-256',
    priceMinor: 95999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 20,
  });

  // Laptops: MacBook Air M2, ThinkPad X1 Carbon, Dell XPS 13
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'MBA-M2-256',
    priceMinor: 109900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'apex-sellers',
    sku: 'MBA-M2-256',
    priceMinor: 104900,
    currency: 'USD',
    warehouseName: 'Apex West Coast Hub (LA)',
    onHand: 12,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'MBA-M2-512',
    priceMinor: 129900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 18,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TP-X1-512',
    priceMinor: 129900,
    salePriceMinor: 119900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 15,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'XPS13-512',
    priceMinor: 119900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 22,
  });

  // Audio: AirPods Max & Sony WH-1000XM4
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'APM-SLV',
    priceMinor: 54900,
    salePriceMinor: 49900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 25,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'SONY-XM4-BLK',
    priceMinor: 34800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 40,
  });

  // Speakers: JBL Charge 5, Bose SoundLink, Sonos One
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'JBL-CHG5-BLK',
    priceMinor: 17995,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 55,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'BOSE-SLF-BLK',
    priceMinor: 19900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'SONOS-ONE-WHT',
    priceMinor: 21900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 30,
  });

  // Apparel: Vintage Graphic Tee & Athletic Tech Tee
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-VNT-M',
    priceMinor: 2800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 60,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-VNT-L',
    priceMinor: 2800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 45,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-ATH-M',
    priceMinor: 3200,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 70,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'TEE-ATH-L',
    priceMinor: 3200,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 50,
  });

  // Jeans: Classic Straight & Relaxed Taper
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'JEANS-STR-32',
    priceMinor: 6999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 50,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'JEANS-RLX-32',
    priceMinor: 6499,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 40,
  });

  // Dresses: Summer Floral, Sleeveless Linen, Evening Cocktail
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-FLR-S',
    priceMinor: 4999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-FLR-M',
    priceMinor: 4999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 30,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-LIN-M',
    priceMinor: 5800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 28,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-LIN-L',
    priceMinor: 5800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 25,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-EVN-S',
    priceMinor: 8900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 20,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'DRS-EVN-M',
    priceMinor: 8900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 15,
  });

  // Shoes: Pro Runner, Classic Court, Leather Oxford
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'SHOE-RUN-9',
    priceMinor: 12999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 40,
  });
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'apex-sellers',
    sku: 'SHOE-RUN-9',
    priceMinor: 12499,
    currency: 'USD',
    warehouseName: 'Apex West Coast Hub (LA)',
    onHand: 20,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'SHOE-CRT-9',
    priceMinor: 8500,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 60,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'SHOE-OXF-10',
    priceMinor: 15900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 25,
  });

  // Cookware: Cast Iron Skillet, Stainless Stockpot, Ceramic Pan
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'LODGE-SKILLET-12',
    priceMinor: 2995,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 80,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'KA-STOCKPOT-6QT',
    priceMinor: 5999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 45,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'KA-CERAMIC-10IN',
    priceMinor: 3999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 55,
  });

  // Small Appliances: Countertop Blender, Stand Mixer, Digital Air Fryer
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'KA-BLENDER-PRO',
    priceMinor: 21999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'KA-MIXER-ART',
    priceMinor: 44999,
    salePriceMinor: 39999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 20,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'KA-AIRFRYER-DIG',
    priceMinor: 11999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 45,
  });

  // Fitness: Dumbbells, Yoga Mat, Resistance Bands
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'ADIDAS-DB-SET',
    priceMinor: 24900,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 30,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'ADIDAS-YOGA-MAT',
    priceMinor: 3800,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 75,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'NIKE-BANDS-SET',
    priceMinor: 2499,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 90,
  });

  // Camping: Dome Tent, Sleeping Bag, Hiking Backpack
  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'COLEMAN-DOME-4P',
    priceMinor: 8999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 35,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'COLEMAN-SLEEP-BAG',
    priceMinor: 5999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 40,
  });

  await upsertOffer(prisma, ctx, {
    sellerSlug: 'shopnetic-retail',
    sku: 'COLEMAN-BACKPACK-45',
    priceMinor: 7999,
    currency: 'USD',
    warehouseName: 'Shopnetic Central FC (Austin)',
    onHand: 30,
  });

  // ── 4. Buybox calculation for all seeded variants ──────────────────────────
  await recomputeBuyboxes(prisma, ctx);

  log.info(
    { sellers: ctx.seller.size, warehouses: ctx.warehouse.size },
    'demo inventory & offers seeded',
  );
}
