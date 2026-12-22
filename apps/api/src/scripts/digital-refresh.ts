import { createLogger } from '@shopnetic/observability';
import { refreshDigitalOfferStatus } from '@shopnetic/payments';
import { BuyboxService } from '../inventory/buybox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * One-time script (plan/51 DG2, DG-T38): digital offers set up before DG2 have no buy box and an
 * old search document, so search shows them out of stock. For every digital offer it works out the
 * status again, recalculates the buy box and asks search to rebuild the document. Safe to run again.
 *
 *   pnpm --filter @shopnetic/api digital-refresh           # lists them, changes nothing
 *   pnpm --filter @shopnetic/api digital-refresh --apply   # refreshes them
 */
const log = createLogger({ service: 'digital-refresh' });

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaService();
  const buybox = new BuyboxService(prisma);
  try {
    const variants = await prisma.variant.findMany({
      where: { product: { kind: { not: 'physical' } } },
      select: { id: true },
    });
    const offers = await prisma.offer.findMany({
      where: { deletedAt: null, variantId: { in: variants.map((v) => v.id) } },
      select: { id: true, variantId: true, status: true },
      orderBy: { id: 'asc' },
    });
    for (const o of offers) {
      if (!apply) {
        log.info({ offerId: o.id, status: o.status }, 'digital offer');
        continue;
      }
      const status = await prisma.$transaction(async (tx) => {
        const next = await refreshDigitalOfferStatus(tx, o.id);
        await buybox.recalculate(o.variantId, tx);
        return next;
      });
      log.info({ offerId: o.id, status }, 'digital offer refreshed');
    }
    log.info(
      { offers: offers.length },
      apply ? 'digital offers refreshed' : 'dry run: nothing changed; run again with --apply',
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err: unknown) => {
  log.error({ err: err instanceof Error ? err.message : String(err) }, 'digital-refresh failed');
  process.exitCode = 1;
});
