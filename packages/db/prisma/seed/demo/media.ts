/**
 * Demo product media — exercises the PDP gallery rules (plan/26 section 5):
 * untagged images show for every variant; colour-tagged ones only when that
 * colour is selected. One `pending` asset proves moderation-hidden media never
 * reaches buyers. Images are small generated SVGs (no licence attached) plus
 * the existing seed photos, served from `apps/api/public/seed-media/`.
 */
import type { PrismaClient } from '../../../src/index.js';
import type { SeedCtx, SeedLog } from '../ctx.js';
import { upsertMediaAsset } from '../factories.js';
import { SEED_PHOTO, seedMediaUrl } from '../fixtures/seed-media.js';

const color = (valueCode: string) => [{ typeCode: 'color', valueCode }];

export async function seedDemoMedia(
  prisma: PrismaClient,
  ctx: SeedCtx,
  log: SeedLog,
): Promise<void> {
  const tee = 'classic-cotton-tee';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-black.svg'),
    alt: 'Classic Cotton Tee in black, front',
    position: 0,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-black-back.svg'),
    alt: 'Classic Cotton Tee in black, back',
    position: 1,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-white.svg'),
    alt: 'Classic Cotton Tee in white, front',
    position: 2,
    tags: color('white'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: seedMediaUrl('tee-blue.svg'),
    alt: 'Classic Cotton Tee in blue, front',
    position: 3,
    tags: color('blue'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: SEED_PHOTO.tshirt,
    alt: 'Classic Cotton Tee being worn',
    position: 4,
  });
  // Still in moderation — must not appear on the PDP.
  await upsertMediaAsset(prisma, ctx, {
    productSlug: tee,
    fileKey: SEED_PHOTO.dress,
    alt: 'Pending review image',
    position: 5,
    status: 'pending',
  });

  const phone = 'galaxy-s-flagship';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-black.svg'),
    alt: 'Galaxy S Flagship in black, front',
    position: 0,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-black-back.svg'),
    alt: 'Galaxy S Flagship in black, back',
    position: 1,
    tags: color('black'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: seedMediaUrl('phone-white.svg'),
    alt: 'Galaxy S Flagship in white, front',
    position: 2,
    tags: color('white'),
  });
  await upsertMediaAsset(prisma, ctx, {
    productSlug: phone,
    fileKey: SEED_PHOTO.phone,
    alt: 'Galaxy S Flagship lineup',
    position: 3,
  });

  const headphones = 'quiet-comfort-headphones';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: headphones,
    fileKey: SEED_PHOTO.headphones,
    alt: 'QuietComfort Wireless Headphones',
    position: 0,
  });
  // MDN's CC0 sample clip (same hotlinked source as fixtures/inventory.ts).
  await upsertMediaAsset(prisma, ctx, {
    productSlug: headphones,
    kind: 'video',
    fileKey: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    posterKey: SEED_PHOTO.headphones,
    durationS: 10,
    alt: 'Product video',
    position: 1,
  });

  const jeans = 'slim-fit-jeans';
  await upsertMediaAsset(prisma, ctx, {
    productSlug: jeans,
    fileKey: SEED_PHOTO.jeans,
    alt: "Levi's Slim Fit Jeans in blue denim",
    position: 0,
  });

  log.info({ products: 4 }, 'demo media seeded');
}
