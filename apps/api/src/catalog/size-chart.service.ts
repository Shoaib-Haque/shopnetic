import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  localizedTextSchema,
  sizeChartTableSchema,
  sizeUnitSchema,
  type CreateSizeChartRequest,
  type LocalizedText,
  type SizeChart,
  type SizeChartListStatus,
  type UpdateSizeChartRequest,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const withPlace = {
  category: { select: { nameI18n: true, slug: true } },
  brand: { select: { name: true } },
} satisfies Prisma.SizeChartInclude;
type SizeChartRow = Prisma.SizeChartGetPayload<{ include: typeof withPlace }>;

const exists = (): AppError =>
  AppError.conflict('SIZE_CHART_EXISTS', 'This category already has a size table for this brand');
const archived = (): AppError =>
  AppError.conflict('SIZE_CHART_ARCHIVED', 'Restore the size table before changing it');
const changed = (): AppError =>
  AppError.conflict('CONFLICT', 'The size table changed since it was loaded');

const text = (raw: unknown, fallback: string): LocalizedText =>
  localizedTextSchema.safeParse(raw).data ?? { en: fallback };

function toView(row: SizeChartRow): SizeChart {
  return {
    id: row.id,
    categoryId: row.categoryId,
    categoryName: text(row.category.nameI18n, row.category.slug),
    brandId: row.brandId,
    brandName: row.brand?.name ?? null,
    title: text(row.titleI18n, ''),
    unit: sizeUnitSchema.parse(row.unit),
    table: sizeChartTableSchema.parse(row.rowsJson),
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** plan/54 SR-T22: staff keep one size table per category, and one per category and brand. */
@Injectable()
export class SizeChartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** By category, then the general table before the brands'. A shop has few, so all at once. */
  async list(status: SizeChartListStatus): Promise<SizeChart[]> {
    const rows = await this.prisma.sizeChart.findMany({
      where: status === 'all' ? {} : { deletedAt: status === 'archived' ? { not: null } : null },
      include: withPlace,
    });
    const key = (c: SizeChart): string => `${c.categoryName.en ?? ''}\u0000${c.brandName ?? ''}`;
    return rows.map(toView).sort((a, b) => key(a).localeCompare(key(b)));
  }

  async get(id: string): Promise<SizeChart> {
    return toView(await this.rowOrThrow(this.prisma, id));
  }

  async create(body: CreateSizeChartRequest, actor: Actor, meta: RequestMeta): Promise<SizeChart> {
    return this.write(async (tx) => {
      const [category, brand] = await Promise.all([
        tx.category.findUnique({ where: { id: body.categoryId }, select: { deletedAt: true } }),
        body.brandId
          ? tx.brand.findUnique({ where: { id: body.brandId }, select: { deletedAt: true } })
          : null,
      ]);
      const missing = (field: string): AppError =>
        AppError.validation([{ field, rule: 'not_found', message: 'No longer exists' }]);
      if (!category || category.deletedAt) throw missing('categoryId');
      if (body.brandId && (!brand || brand.deletedAt)) throw missing('brandId');
      const row = await tx.sizeChart.create({
        data: {
          categoryId: body.categoryId,
          brandId: body.brandId,
          titleI18n: body.title,
          unit: body.unit,
          rowsJson: body.table,
        },
        include: withPlace,
      });
      const after = toView(row);
      await this.record(tx, actor, meta, 'catalog.size_chart_created', row.id, { after });
      return after;
    });
  }

  async update(
    id: string,
    body: UpdateSizeChartRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<SizeChart> {
    return this.write(async (tx) => {
      const before = await this.rowOrThrow(tx, id);
      if (before.deletedAt) throw archived();
      // In the `where`, so of two saves at the same time only one goes through.
      const { count } = await tx.sizeChart.updateMany({
        where: { id, deletedAt: null, updatedAt: new Date(body.expectedUpdatedAt) },
        data: { titleI18n: body.title, unit: body.unit, rowsJson: body.table },
      });
      if (count === 0) throw changed();
      const after = toView(await this.rowOrThrow(tx, id));
      await this.record(tx, actor, meta, 'catalog.size_chart_updated', id, {
        before: toView(before),
        after,
      });
      return after;
    });
  }

  async remove(id: string, actor: Actor, meta: RequestMeta): Promise<void> {
    await this.write(async (tx) => {
      const before = await this.rowOrThrow(tx, id);
      if (before.deletedAt) return;
      await tx.sizeChart.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.record(tx, actor, meta, 'catalog.size_chart_archived', id, {
        before: toView(before),
      });
    });
  }

  async restore(id: string, actor: Actor, meta: RequestMeta): Promise<SizeChart> {
    return this.write(async (tx) => {
      const before = await this.rowOrThrow(tx, id);
      if (!before.deletedAt) return toView(before);
      const row = await tx.sizeChart.update({
        where: { id },
        data: { deletedAt: null },
        include: withPlace,
      });
      const after = toView(row);
      await this.record(tx, actor, meta, 'catalog.size_chart_restored', id, { after });
      return after;
    });
  }

  private async rowOrThrow(
    db: PrismaService | Prisma.TransactionClient,
    id: string,
  ): Promise<SizeChartRow> {
    const row = await db.sizeChart.findUnique({ where: { id }, include: withPlace });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'Size table not found' });
    return row;
  }

  /** The unique index decides whether the place is free, also for two requests at once. */
  private async write<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(run);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw exists();
      }
      throw err;
    }
  }

  private async record(
    tx: Prisma.TransactionClient,
    actor: Actor,
    meta: RequestMeta,
    action: string,
    targetId: string,
    change: { before?: SizeChart; after?: SizeChart },
  ): Promise<void> {
    await this.audit.record(
      {
        actorAccountId: actor.accountId,
        action,
        targetType: 'size_chart',
        targetId,
        ...change,
        ...(meta.ip ? { ip: meta.ip } : {}),
        ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
      },
      tx,
    );
  }
}
