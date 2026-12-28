/**
 * Fills `media_asset.is_cutout` for product pictures uploaded before the media worker did
 * (plan/54 SR-P2). Safe to run again: only empty rows are read. Run a search reindex afterwards.
 */
import { getPrismaClient } from '@shopnetic/db';
import { isInternalStorageKey } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { loadWorkersEnv } from '../src/config/env.js';
import { detectCutout } from '../src/media/image-background.js';
import { createImageVariantStorage } from '../src/media/image-variant-processor.js';

const log = createLogger({ service: 'cutout-backfill' });

async function main() {
  const storage = createImageVariantStorage(loadWorkersEnv());
  const prisma = getPrismaClient();
  const assets = await prisma.mediaAsset.findMany({
    where: { isCutout: null, kind: 'image' },
    select: { id: true, fileKey: true, updatedAt: true },
  });
  const counts = { cutout: 0, photo: 0, skipped: 0 };
  for (const asset of assets) {
    const source = isInternalStorageKey(asset.fileKey)
      ? await storage.readBuffer(asset.fileKey)
      : null;
    const isCutout = source ? await detectCutout(source) : null;
    if (isCutout === null) {
      counts.skipped += 1;
      continue;
    }
    await prisma.mediaAsset.update({
      where: { id: asset.id },
      data: { isCutout, updatedAt: asset.updatedAt },
    });
    counts[isCutout ? 'cutout' : 'photo'] += 1;
  }
  log.info({ total: assets.length, ...counts }, 'cutout backfill complete');
  await prisma.$disconnect();
}

main().catch((err) => {
  log.error({ err }, 'cutout backfill failed');
  process.exit(1);
});
