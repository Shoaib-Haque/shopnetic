import type { Prisma } from '@shopnetic/db';
import { priceLines, type VolumeLineInput, type VolumeLinePrice } from './volume-eval.js';
import { loadLiveVolumeRules } from './volume-price-loader.js';

/**
 * C5 (VP3, VP5): prices lines with the live volume rules of their sellers and products. Lines
 * without a product id keep their list or sale price. Shared by cart and checkout.
 */
export async function priceWithVolume(
  prisma: Pick<Prisma.TransactionClient, 'volumePrice'>,
  lines: readonly VolumeLineInput[],
  now: Date = new Date(),
): Promise<Map<string, VolumeLinePrice>> {
  const rules = await loadLiveVolumeRules(
    prisma,
    lines.map((l) => ({ sellerId: l.sellerId, productId: l.productId })),
    now,
  );
  return priceLines(lines, rules);
}
