import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  RECO_CACHE_VERSION_KEY,
  RECO_HIDDEN_PAGE_SIZE,
  localizedTextSchema,
  recoRailSchema,
  type AdminRecoHiddenListResponse,
  type AdminRecoHiddenProduct,
  type AdminRecoHideBody,
  type AdminRecoJobRunsResponse,
  type AdminRecoRailSetting,
  type AdminRecoRailUpdateBody,
  type AdminRecoSettingsResponse,
  type LocalizedText,
  type RecoRail,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

/** Job runs shown on the page (both jobs together, newest first). */
export const JOB_RUNS_SHOWN = 20;

interface Meta {
  ip?: string;
  correlationId?: string;
}

const RAIL_ORDER: readonly RecoRail[] = recoRailSchema.options;

/**
 * plan/52 RC5 (RC-T38): the admin "Suggestions" page — rail switches, hidden products and job
 * runs. Every change is audited and clears the rails cache (RC-T83); the rails read switches and
 * hidden products on each request anyway, so a change shows at the next page load.
 */
@Injectable()
export class RecoAdminService {
  private readonly logger = new Logger(RecoAdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  async settings(): Promise<AdminRecoSettingsResponse> {
    const rows = await this.prisma.recoRailSetting.findMany();
    const names = await this.emails(rows.map((r) => r.updatedBy));
    const byRail = new Map(rows.map((r) => [r.rail, r]));
    return {
      rails: RAIL_ORDER.flatMap((rail): AdminRecoRailSetting[] => {
        const r = byRail.get(rail);
        return r
          ? [
              {
                rail,
                enabled: r.enabled,
                updatedAt: r.updatedAt.toISOString(),
                updatedByName: r.updatedBy ? (names.get(r.updatedBy) ?? null) : null,
              },
            ]
          : [];
      }),
    };
  }

  async setRail(
    rail: RecoRail,
    body: AdminRecoRailUpdateBody,
    actor: Actor,
    meta: Meta,
  ): Promise<AdminRecoRailSetting> {
    const row = await this.prisma.$transaction(async (tx) => {
      const [before] = await tx.$queryRaw<Array<{ enabled: boolean; updated_at: Date }>>`
        SELECT "enabled", "updated_at" FROM "reco"."rail_setting"
        WHERE "rail" = ${rail}::"reco"."RecoRail" FOR UPDATE`;
      if (!before) throw new AppError('NOT_FOUND', 404, { detail: 'Rail not found' });
      if (before.updated_at.toISOString() !== body.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'The switch changed meanwhile');
      }
      const after = await tx.recoRailSetting.update({
        where: { rail },
        data: { enabled: body.enabled, updatedAt: new Date(), updatedBy: actor.accountId },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'reco.rail_switched',
          targetType: 'reco_rail',
          targetId: rail,
          before: { enabled: before.enabled },
          after: { enabled: after.enabled },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
      return after;
    });
    await this.clearCache();
    const names = await this.emails([row.updatedBy]);
    return {
      rail,
      enabled: row.enabled,
      updatedAt: row.updatedAt.toISOString(),
      updatedByName: row.updatedBy ? (names.get(row.updatedBy) ?? null) : null,
    };
  }

  async hiddenList(cursor: string | undefined): Promise<AdminRecoHiddenListResponse> {
    const after = cursor ? decodeCursor(cursor) : null;
    const rows = await this.prisma.recoHiddenProduct.findMany({
      where: after
        ? {
            OR: [
              { hiddenAt: { lt: after.at } },
              { hiddenAt: after.at, productId: { lt: after.id } },
            ],
          }
        : {},
      orderBy: [{ hiddenAt: 'desc' }, { productId: 'desc' }],
      take: RECO_HIDDEN_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, RECO_HIDDEN_PAGE_SIZE);
    const last = page[page.length - 1];
    return {
      items: await this.view(page),
      nextCursor:
        rows.length > RECO_HIDDEN_PAGE_SIZE && last
          ? encodeCursor(last.hiddenAt, last.productId)
          : null,
    };
  }

  /** The `?target=` row (RC-T38 deep link). */
  async hiddenOne(productId: string): Promise<AdminRecoHiddenProduct> {
    const row = await this.prisma.recoHiddenProduct.findUnique({ where: { productId } });
    const [item] = row ? await this.view([row]) : [];
    if (!item) throw new AppError('NOT_FOUND', 404, { detail: 'Not hidden' });
    return item;
  }

  async hide(body: AdminRecoHideBody, actor: Actor, meta: Meta): Promise<AdminRecoHiddenProduct> {
    const product = await this.prisma.product.findFirst({
      where: { id: body.productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    const row = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.recoHiddenProduct.create({
          data: { productId: body.productId, note: body.note, hiddenBy: actor.accountId },
        });
        await this.audit.record(
          {
            actorAccountId: actor.accountId,
            action: 'reco.product_hidden',
            targetType: 'product',
            targetId: body.productId,
            after: { note: body.note },
            ...(meta.ip ? { ip: meta.ip } : {}),
            ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
          },
          tx,
        );
        return created;
      })
      .catch((err: unknown) => {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw AppError.conflict('RECO_ALREADY_HIDDEN', 'Already hidden');
        }
        throw err;
      });
    await this.clearCache();
    const [item] = await this.view([row]);
    if (!item) throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    return item;
  }

  async unhide(productId: string, actor: Actor, meta: Meta): Promise<{ productId: string }> {
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.recoHiddenProduct.findUnique({ where: { productId } });
      if (!before) throw new AppError('NOT_FOUND', 404, { detail: 'Not hidden' });
      await tx.recoHiddenProduct.delete({ where: { productId } });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'reco.product_unhidden',
          targetType: 'product',
          targetId: productId,
          before: {
            note: before.note,
            hiddenBy: before.hiddenBy,
            hiddenAt: before.hiddenAt.toISOString(),
          },
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
    });
    await this.clearCache();
    return { productId };
  }

  async jobRuns(): Promise<AdminRecoJobRunsResponse> {
    const [runs, openIssues] = await Promise.all([
      this.prisma.recoJobRun.findMany({ orderBy: { finishedAt: 'desc' }, take: JOB_RUNS_SHOWN }),
      this.prisma.reconciliationIssue.count({
        where: { kind: 'reco_job_empty', resolvedAt: null },
      }),
    ]);
    return {
      runs: runs.map((r) => ({
        id: r.id,
        job: r.job,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt.toISOString(),
        counts: countsOf(r.counts),
        failed: r.failed,
      })),
      openIssues,
    };
  }

  // ---------------------------------------------------------------------------------------------

  private async view(
    rows: ReadonlyArray<{ productId: string; note: string; hiddenAt: Date; hiddenBy: string }>,
  ): Promise<AdminRecoHiddenProduct[]> {
    if (rows.length === 0) return [];
    const [products, names] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: rows.map((r) => r.productId) } },
        select: { id: true, titleI18n: true, slug: true },
      }),
      this.emails(rows.map((r) => r.hiddenBy)),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    return rows.map((r) => {
      const p = byId.get(r.productId);
      return {
        productId: r.productId,
        title: titleOf(p?.titleI18n, p?.slug ?? r.productId),
        slug: p?.slug ?? '',
        note: r.note,
        hiddenAt: r.hiddenAt.toISOString(),
        hiddenByName: names.get(r.hiddenBy) ?? null,
      };
    });
  }

  private async emails(ids: ReadonlyArray<string | null>): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
    if (wanted.length === 0) return new Map();
    const rows = await this.prisma.account.findMany({
      where: { id: { in: wanted } },
      select: { id: true, email: true },
    });
    return new Map(rows.map((r) => [r.id, r.email]));
  }

  /** RC-T83: the next rails request reads fresh lists (the job's own version key). */
  private async clearCache(): Promise<void> {
    try {
      await this.redis.client.incr(RECO_CACHE_VERSION_KEY);
    } catch (err) {
      this.logger.warn(
        `reco cache clear failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

function titleOf(value: unknown, fallback: string): LocalizedText {
  const parsed = localizedTextSchema.safeParse(value);
  return parsed.success ? parsed.data : { en: fallback };
}

function countsOf(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v;
  }
  return out;
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = iso ? new Date(iso) : new Date(NaN);
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw new AppError('VALIDATION_ERROR', 422, { detail: 'Bad cursor' });
  }
  return { at, id };
}
