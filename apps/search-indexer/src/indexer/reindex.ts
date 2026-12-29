import type { PrismaClient } from '@shopnetic/db';
import type { SearchDocument } from '@shopnetic/contracts';
import type { VariantWriter, WriterContext } from './variant-writer.js';

const READ_BATCH = 200;
const INDEX_PAGE = 2000;

/** Variants that belong in search (`buildSearchDocumentForVariant` has the same rule). */
const ACTIVE_VARIANT = {
  status: 'active',
  deletedAt: null,
  product: { status: 'active', deletedAt: null },
} as const;

export interface ReindexResult {
  /** Documents written. */
  written: number;
  /** Documents of variants or products that are gone or no longer active. */
  removed: number;
}

/**
 * Writes the whole index again from the database in small batches, so memory stays flat whatever the
 * size of the catalog (RV-15), then removes documents that should not be there. The queue job and the
 * command line both use this.
 */
export async function reindexAll(
  ctx: WriterContext,
  writer: VariantWriter,
  onProgress: (done: ReindexResult) => void = () => {},
): Promise<ReindexResult> {
  const total: ReindexResult = { written: 0, removed: 0 };
  let cursor: string | undefined;
  for (;;) {
    const variants: { id: string }[] = await ctx.prisma.variant.findMany({
      take: READ_BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      where: ACTIVE_VARIANT,
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (variants.length === 0) break;
    const done = await writer.write(variants.map((v) => v.id));
    total.written += done.written;
    total.removed += done.removed;
    cursor = variants[variants.length - 1]?.id;
    onProgress(total);
  }

  const orphans = await findOrphans(ctx);
  const done = await writer.write(orphans);
  total.written += done.written;
  total.removed += done.removed;
  return total;
}

/** Ids in the index whose variant or product is gone or no longer active. */
async function findOrphans({ prisma, meilisearch, env }: WriterContext): Promise<string[]> {
  const index = meilisearch.index<SearchDocument>(env.MEILISEARCH_INDEX_PRODUCTS);
  const orphans: string[] = [];
  for (let offset = 0; ; offset += INDEX_PAGE) {
    const { results } = await index.getDocuments<Pick<SearchDocument, 'id'>>({
      fields: ['id'],
      limit: INDEX_PAGE,
      offset,
    });
    const ids = results.map((d) => d.id);
    if (ids.length > 0) orphans.push(...(await notActive(prisma, ids)));
    if (ids.length < INDEX_PAGE) return orphans;
  }
}

async function notActive(prisma: PrismaClient, ids: string[]): Promise<string[]> {
  const rows = await prisma.variant.findMany({
    where: { ...ACTIVE_VARIANT, id: { in: ids } },
    select: { id: true },
  });
  const active = new Set(rows.map((r) => r.id));
  return ids.filter((id) => !active.has(id));
}
