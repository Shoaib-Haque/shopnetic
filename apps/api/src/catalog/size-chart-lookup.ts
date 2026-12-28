import {
  FIT_VOTES_MIN,
  localizedTextSchema,
  sizeChartTableSchema,
  sizeUnitSchema,
  type FitSummary,
  type PublicSizeChart,
} from '@shopnetic/contracts';
import type { PrismaClient, Prisma } from '@shopnetic/db';

type Db = PrismaClient | Prisma.TransactionClient;

interface ChartRow {
  id: string;
  brand_name: string | null;
  title_i18n: unknown;
  unit: string;
  rows_json: unknown;
}

/**
 * plan/54 SR-T22: the size tables of a product, the brand's own first, then the general one. Each is
 * the live table of the nearest category upwards. A row that cannot be read is left out.
 */
export async function loadSizeCharts(
  db: Db,
  product: { categoryId: string; brandId: string | null },
): Promise<PublicSizeChart[]> {
  const rows = await db.$queryRaw<ChartRow[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (sc."brand_id" IS NULL)
        sc."id", b."name" AS "brand_name", sc."title_i18n", sc."unit", sc."rows_json",
        sc."brand_id" IS NULL AS "is_general"
      FROM "catalog"."category" own
      JOIN "catalog"."category" up ON up."id" = own."id" OR up."path" @> own."path"
      JOIN "catalog"."size_chart" sc ON sc."category_id" = up."id" AND sc."deleted_at" IS NULL
      LEFT JOIN "catalog"."brand" b ON b."id" = sc."brand_id"
      WHERE own."id" = ${product.categoryId}::uuid
        AND (sc."brand_id" IS NULL OR sc."brand_id" = ${product.brandId}::uuid)
      ORDER BY (sc."brand_id" IS NULL), (up."id" = own."id") DESC, nlevel(up."path") DESC
    ) nearest
    ORDER BY "is_general"`;
  return rows.flatMap((row): PublicSizeChart[] => {
    const title = localizedTextSchema.safeParse(row.title_i18n);
    const unit = sizeUnitSchema.safeParse(row.unit);
    const table = sizeChartTableSchema.safeParse(row.rows_json);
    if (!title.success || !unit.success || !table.success) return [];
    return [
      {
        id: row.id,
        brandName: row.brand_name,
        title: title.data,
        unit: unit.data,
        table: table.data,
      },
    ];
  });
}

/** How buyers say a product fits, from its published reviews; `null` below `FIT_VOTES_MIN` votes. */
export async function loadFitSummary(db: Db, productId: string): Promise<FitSummary | null> {
  const groups = await db.productReview.groupBy({
    by: ['fitVote'],
    where: { productId, status: 'published', fitVote: { not: null } },
    _count: { _all: true },
  });
  const votes = (vote: string): number => groups.find((g) => g.fitVote === vote)?._count._all ?? 0;
  const fit = {
    runsSmall: votes('runs_small'),
    trueToSize: votes('true_to_size'),
    runsLarge: votes('runs_large'),
  };
  return fit.runsSmall + fit.trueToSize + fit.runsLarge >= FIT_VOTES_MIN ? fit : null;
}
