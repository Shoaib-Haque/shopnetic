/**
 * Demo product media — exercises the PDP gallery rules (plan/26 section 5):
 * untagged images show for every variant; colour-tagged ones only when that
 * colour is selected. One `pending` asset proves moderation-hidden media never
 * reaches buyers. High-resolution square WebP photos (≤ 150 KB, on white background)
 * served from `apps/api/public/seed-media/`.
 */
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import { upsertMediaAsset } from '../factories.js';
import { seedMediaUrl } from '../fixtures/seed-media.js';

const color = (valueCode: string) => [{ typeCode: 'color', valueCode }];

const DEMO_PRODUCT_SLUGS = [
  'classic-cotton-tee',
  'galaxy-s-flagship',
  'quiet-comfort-headphones',
  'slim-fit-jeans',
  'iphone-15-pro',
  'pixel-8-pro',
  'macbook-air-m2',
  'thinkpad-x1-carbon',
  'dell-xps-13',
  'airpods-max-silver',
  'sony-wh1000xm4',
  'jbl-charge-5',
  'bose-soundlink-flex',
  'sonos-smart-speaker',
  'vintage-graphic-tee',
  'athletic-tech-tee',
  'classic-straight-jeans',
  'relaxed-taper-jeans',
  'summer-floral-dress',
  'sleeveless-linen-dress',
  'evening-cocktail-dress',
  'pro-runner-sneakers',
  'classic-court-sneakers',
  'leather-oxford-shoes',
  'cast-iron-skillet-12in',
  'stainless-steel-stockpot',
  'nonstick-ceramic-pan',
  'countertop-blender',
  'artisan-stand-mixer',
  'digital-air-fryer',
  'adjustable-dumbbell-pair',
  'high-density-yoga-mat',
  'resistance-bands-set',
  'waterproof-dome-tent',
  'ultralight-sleeping-bag',
  'hiking-backpack-45l',
] as const;

/**
 * Legacy fixture keys that were seeded prior to the Phase 14.5 WebP packshot
 * refresh. Targeted purge avoids touching non-fixture assets or admin uploads (resolving C9).
 */
const LEGACY_FIXTURE_KEYS = [
  'tshirt.jpg',
  'dress.jpg',
  'jeans.jpg',
  'headphones.jpg',
  'phone.jpg',
  'backpack.jpg',
  'gadget.jpg',
  'laptop.jpg',
  'blender.jpg',
  'dumbbell.jpg',
  'speaker.jpg',
  'tent.jpg',
  'cookware.jpg',
  'shoes.jpg',
  'tee-black.svg',
  'tee-white.svg',
  'tee-blue.svg',
  'phone-black.svg',
  'phone-white.svg',
] as const;

export async function seedDemoMedia(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  // Purge legacy fixture media on all demo products so that the demo packshots
  // become the exclusive primary media at position: 0 without purging user uploads (resolving C9).
  for (const slug of DEMO_PRODUCT_SLUGS) {
    const ownerId = ctx.product.get(slug);
    if (ownerId) {
      await prisma.mediaAsset.deleteMany({
        where: {
          ownerType: 'product',
          ownerId,
          OR: LEGACY_FIXTURE_KEYS.map((k) => ({
            fileKey: { endsWith: '/' + k },
          })),
        },
      });
    }
  }

  // ── 1. Classic Cotton Tee (multi-variant color-tagged gallery) ─────────────
  const tee = 'classic-cotton-tee';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-classic-black.webp'),
    alt: 'Classic Cotton Tee in black, front view',
    position: 0,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-black-back.svg'),
    alt: 'Classic Cotton Tee in black, back view',
    position: 1,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-classic-white.webp'),
    alt: 'Classic Cotton Tee in white, front view',
    position: 2,
    tags: color('white'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-classic-blue.webp'),
    alt: 'Classic Cotton Tee in blue, front view',
    position: 3,
    tags: color('blue'),
  });
  // Still in moderation — proves moderation-hidden media never reaches buyers (plan/26 section 5, resolving C10).
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-vintage-graphic.webp'),
    alt: 'Pending moderation sample image',
    position: 4,
    status: 'pending',
  });

  // ── 2. Galaxy S Flagship (color-tagged gallery) ───────────────────────────
  const phone = 'galaxy-s-flagship';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-galaxy-s.webp'),
    alt: 'Galaxy S Flagship in black, front view',
    position: 0,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-black-back.svg'),
    alt: 'Galaxy S Flagship in black, back view',
    position: 1,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-galaxy-white.webp'),
    alt: 'Galaxy S Flagship in white, front view',
    position: 2,
    tags: color('white'),
  });

  // ── 3. QuietComfort Headphones ────────────────────────────────────────────
  const headphones = 'quiet-comfort-headphones';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: headphones,
    fileKey: seedMediaUrl('headphones-bose-qc.webp'),
    alt: 'QuietComfort Wireless Headphones in matte black',
    position: 0,
  });
  // MDN's CC0 sample clip (same hotlinked source as fixtures/inventory.ts).
  await upsertMediaAsset(prisma, ctx, {
    productSlug: headphones,
    kind: 'video',
    fileKey: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    posterKey: seedMediaUrl('headphones-bose-qc.webp'),
    durationS: 10,
    alt: 'Product demonstration video',
    position: 1,
  });

  // ── 4. Levi's Slim Fit Jeans ──────────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'slim-fit-jeans',
    fileKey: seedMediaUrl('jeans-levis-slim.webp'),
    alt: "Levi's 511 Slim Fit Jeans in authentic blue denim",
    position: 0,
  });

  // ── 5. Phones (expanded) ──────────────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'iphone-15-pro',
    fileKey: seedMediaUrl('phone-iphone-15.webp'),
    alt: 'Apple iPhone 15 Pro Titanium Smartphone',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'pixel-8-pro',
    fileKey: seedMediaUrl('phone-pixel-8.webp'),
    alt: 'Google Pixel 8 Pro Smartphone in Rose',
    position: 0,
  });

  // ── 6. Laptops ────────────────────────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'macbook-air-m2',
    fileKey: seedMediaUrl('laptop-macbook-air.webp'),
    alt: 'Apple MacBook Air 13-inch M2 in Midnight',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'thinkpad-x1-carbon',
    fileKey: seedMediaUrl('laptop-thinkpad-x1.webp'),
    alt: 'Lenovo ThinkPad X1 Carbon Gen 10 Ultrabook',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'dell-xps-13',
    fileKey: seedMediaUrl('laptop-dell-xps-13.webp'),
    alt: 'Dell XPS 13 InfinityEdge Laptop',
    position: 0,
  });

  // ── 7. Audio: Headphones & Speakers ───────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'airpods-max-silver',
    fileKey: seedMediaUrl('headphones-airpods-max.webp'),
    alt: 'Apple AirPods Max Wireless Over-Ear Headphones',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'sony-wh1000xm4',
    fileKey: seedMediaUrl('headphones-sony-wh1000.webp'),
    alt: 'Sony Professional Wireless Noise-Cancelling Headphones',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'jbl-charge-5',
    fileKey: seedMediaUrl('speaker-jbl-charge.webp'),
    alt: 'JBL Charge 5 Portable Waterproof Bluetooth Speaker',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'bose-soundlink-flex',
    fileKey: seedMediaUrl('speaker-bose-soundlink.webp'),
    alt: 'Bose SoundLink Mini II Bluetooth Speaker',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'sonos-smart-speaker',
    fileKey: seedMediaUrl('speaker-sonos-smart.webp'),
    alt: 'Sonos One Voice-Controlled Smart Speaker',
    position: 0,
  });

  // ── 8. Fashion: T-Shirts & Jeans ──────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'vintage-graphic-tee',
    fileKey: seedMediaUrl('tee-vintage-graphic.webp'),
    alt: 'Story Spark Vintage Graphic Print T-Shirt',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'athletic-tech-tee',
    fileKey: seedMediaUrl('tee-athletic-performance.webp'),
    alt: 'Dri-FIT Athletic Performance T-Shirt',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'classic-straight-jeans',
    fileKey: seedMediaUrl('jeans-classic-straight.webp'),
    alt: '501 Original Straight Fit Denim Jeans',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'relaxed-taper-jeans',
    fileKey: seedMediaUrl('jeans-relaxed-taper.webp'),
    alt: 'Relaxed Tapered Fit Indigo Denim Jeans',
    position: 0,
  });

  // ── 9. Fashion: Dresses ───────────────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'summer-floral-dress',
    fileKey: seedMediaUrl('dress-summer-floral.webp'),
    alt: 'Summer Floral Print A-Line Midi Dress',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'sleeveless-linen-dress',
    fileKey: seedMediaUrl('dress-linen-midi.webp'),
    alt: 'Sleeveless Pure Linen Summer Dress',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'evening-cocktail-dress',
    fileKey: seedMediaUrl('dress-evening-cocktail.webp'),
    alt: 'Elegant Silk Evening Cocktail Dress',
    position: 0,
  });

  // ── 10. Fashion: Shoes ────────────────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'pro-runner-sneakers',
    fileKey: seedMediaUrl('shoes-running-sneakers.webp'),
    alt: 'Air Zoom Lightweight Road Running Shoes side view',
    position: 0,
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'pro-runner-sneakers',
    fileKey: seedMediaUrl('shoes-trail-runner.webp'),
    alt: 'Air Zoom Road Running Shoes detail angle',
    position: 1,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'classic-court-sneakers',
    fileKey: seedMediaUrl('shoes-court-sneakers.webp'),
    alt: 'Stan Smith Leather Low-Top Court Sneakers',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'leather-oxford-shoes',
    fileKey: seedMediaUrl('shoes-leather-oxford.webp'),
    alt: 'Handcrafted Oxford Brogue Leather Dress Shoes',
    position: 0,
  });

  // ── 11. Home & Kitchen: Cookware ──────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'cast-iron-skillet-12in',
    fileKey: seedMediaUrl('cookware-cast-iron-skillet.webp'),
    alt: 'Lodge Pre-Seasoned 12-Inch Cast Iron Skillet',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'stainless-steel-stockpot',
    fileKey: seedMediaUrl('cookware-stainless-stockpot.webp'),
    alt: 'KitchenAid 6-Quart Stainless Steel Stockpot',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'nonstick-ceramic-pan',
    fileKey: seedMediaUrl('cookware-ceramic-pan.webp'),
    alt: 'Ceramic Non-Stick 10-Inch Skillet',
    position: 0,
  });

  // ── 12. Home & Kitchen: Small Appliances ──────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'countertop-blender',
    fileKey: seedMediaUrl('appliance-countertop-blender.webp'),
    alt: 'KitchenAid K400 Variable Speed Countertop Blender',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'artisan-stand-mixer',
    fileKey: seedMediaUrl('appliance-stand-mixer.webp'),
    alt: 'KitchenAid Artisan 5-Quart Tilt-Head Stand Mixer',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'digital-air-fryer',
    fileKey: seedMediaUrl('appliance-air-fryer.webp'),
    alt: 'Digital Touchscreen 6-Quart Air Fryer',
    position: 0,
  });

  // ── 13. Sports & Outdoors: Fitness ────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'adjustable-dumbbell-pair',
    fileKey: seedMediaUrl('fitness-dumbbells-set.webp'),
    alt: 'Adjustable Quick-Select Dumbbell Pair',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'high-density-yoga-mat',
    fileKey: seedMediaUrl('fitness-yoga-mat.webp'),
    alt: 'High-Density Non-Slip Yoga & Fitness Mat (6mm)',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'resistance-bands-set',
    fileKey: seedMediaUrl('fitness-resistance-bands.webp'),
    alt: 'Heavy Duty Workout Resistance Exercise Bands',
    position: 0,
  });

  // ── 14. Sports & Outdoors: Camping ────────────────────────────────────────
  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'waterproof-dome-tent',
    fileKey: seedMediaUrl('camping-dome-tent.webp'),
    alt: 'Coleman Sundome 4-Person Waterproof Camping Tent',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'ultralight-sleeping-bag',
    fileKey: seedMediaUrl('camping-sleeping-bag.webp'),
    alt: 'Ultralight 3-Season Backpacking Sleeping Bag',
    position: 0,
  });

  await upsertMediaAsset(prisma, ctx, {
    productSlug: 'hiking-backpack-45l',
    fileKey: seedMediaUrl('camping-hiking-backpack.webp'),
    alt: 'Internal Frame Hiking & Trekking Backpack 45L',
    position: 0,
  });

  log.info({ products: 36, assets: 44 }, 'demo media seeded');
}
