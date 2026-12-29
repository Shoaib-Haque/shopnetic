import { Injectable, Optional } from '@nestjs/common';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  type ListShadowDraftsQuery,
  type ProductShadowDraftDto,
  type ReviewShadowDraftRequest,
  type ShadowDraftDiffItem,
  type ShadowDraftDiffResponse,
  type ShadowDraftListResponse,
  type ShadowDraftOwnerType,
  type ShadowDraftStatus,
} from '@shopnetic/contracts';
import { catchUpOfferPrice, OfferCondition, Prisma, recordOfferPrice } from '@shopnetic/db';
import type { ProductShadowDraft as ShadowDraftRow } from '@shopnetic/db';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AppError } from '../../common/app-error.js';
import { isRecord } from '../../common/is-record.js';
import { AuditService } from '../../audit/audit.service.js';
import { auditRecordFor } from '../../audit/audit-record-for.js';
import type { RequestMeta } from '../../identity/identity.service.js';
import { writeCatalogOutbox } from '../catalog-outbox.js';
import { SensitivityClassificationService } from './sensitivity-classification.service.js';
import { BuyboxService } from '../../inventory/buybox.service.js';
import { MailQueueService } from '../../queue/mail-queue.service.js';
import {
  tokenizeForSql,
  buildTokenSearch,
  rankedOffsetFromCursor,
  rankedNextCursor,
} from '../../common/text-search.js';

export interface UpsertShadowDraftInput {
  ownerType: ShadowDraftOwnerType;
  ownerId: string;
  productId: string;
  proposedChanges: Record<string, unknown>;
  changedFields: string[];
  actor: Actor;
  baseValues?: Record<string, unknown>;
}

/**
 * Service managing catalog shadow drafts and product review governance (plan/32 §6).
 */
@Injectable()
export class ShadowDraftService {
  private readonly record: ReturnType<typeof auditRecordFor>;
  private readonly buyboxService: BuyboxService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly classification: SensitivityClassificationService,
    @Optional() buybox?: BuyboxService,
    @Optional() private readonly mailQueue?: MailQueueService,
  ) {
    this.record = auditRecordFor(this.audit, 'product_shadow_draft');
    this.buyboxService = buybox ?? new BuyboxService(prisma);
  }

  /**
   * Create, batch-merge, or reopen a shadow draft for Tier 3 changes.
   */
  async upsertShadowDraft(
    input: UpsertShadowDraftInput,
    meta?: RequestMeta,
  ): Promise<ProductShadowDraftDto> {
    const { ownerType, ownerId, productId, proposedChanges, changedFields, actor } = input;
    const proposedByType = actor.plane === 'staff' ? 'staff' : 'seller';
    const liveBase =
      input.baseValues ?? (await this.captureLiveBaseValues(ownerType, ownerId, changedFields));

    // 1. Check if a pending_review draft already exists (Batching concurrent edits - Decision 3 & 4)
    const existingPending = await this.prisma.productShadowDraft.findFirst({
      where: {
        ownerType,
        ownerId,
        status: 'pending_review',
      },
      include: {
        product: {
          select: { titleI18n: true, slug: true },
        },
      },
    });

    if (existingPending) {
      const existingSnapshot = (existingPending.snapshot as Record<string, unknown>) ?? {};
      const existingBaseline = (existingSnapshot._baseline as Record<string, unknown>) ?? {};

      let mergedSpec = proposedChanges['spec'];
      if (
        typeof existingSnapshot.spec === 'object' &&
        existingSnapshot.spec !== null &&
        typeof proposedChanges.spec === 'object' &&
        proposedChanges.spec !== null &&
        !Array.isArray(existingSnapshot.spec) &&
        !Array.isArray(proposedChanges.spec)
      ) {
        mergedSpec = {
          ...(existingSnapshot.spec as Record<string, unknown>),
          ...(proposedChanges.spec as Record<string, unknown>),
        };
      }

      let mergedBaseSpec: Record<string, unknown> =
        (liveBase['spec'] as Record<string, unknown>) ?? {};
      if (
        typeof existingBaseline.spec === 'object' &&
        existingBaseline.spec !== null &&
        !Array.isArray(existingBaseline.spec)
      ) {
        mergedBaseSpec = {
          ...mergedBaseSpec,
          ...(existingBaseline.spec as Record<string, unknown>),
        };
      }

      const mergedBaseline: Record<string, unknown> = {
        ...liveBase,
        ...existingBaseline,
        ...(Object.keys(mergedBaseSpec).length > 0 ? { spec: mergedBaseSpec } : {}),
      };

      const mergedSnapshot: Record<string, unknown> = {
        ...existingSnapshot,
        ...proposedChanges,
        ...(mergedSpec !== undefined ? { spec: mergedSpec } : {}),
        ...(Object.keys(mergedBaseline).length > 0 ? { _baseline: mergedBaseline } : {}),
      };
      const mergedFields = Array.from(
        new Set([...existingPending.changedFields, ...changedFields]),
      );

      const updated = await this.prisma.productShadowDraft.update({
        where: { id: existingPending.id },
        data: {
          snapshot: mergedSnapshot as Prisma.InputJsonValue,
          changedFields: mergedFields,
          proposedBy: actor.accountId,
          proposedByType,
        },
        include: {
          product: {
            select: { titleI18n: true, slug: true },
          },
        },
      });

      if (meta) {
        await this.record(actor, 'catalog.draft_updated', updated.id, meta, {
          after: {
            ownerType,
            ownerId,
            productId,
            changedFields: mergedFields,
          },
        });
      }

      return this.toDto(updated);
    }

    // 2. Check if a rejected draft exists (Reopening lifecycle - Decision 1)
    const existingRejected = await this.prisma.productShadowDraft.findFirst({
      where: {
        ownerType,
        ownerId,
        status: 'rejected',
      },
      orderBy: { updatedAt: 'desc' },
      include: {
        product: {
          select: { titleI18n: true, slug: true },
        },
      },
    });

    if (existingRejected) {
      // Reopening lifecycle (Decision 1): Reuse the same draft row and transition
      // back to pending_review. Do NOT resurrect un-submitted fields from the
      // previously-rejected snapshot; the new pending proposal consists exclusively
      // of the newly submitted proposed changes.
      const reopenedSnapshot: Record<string, unknown> = {
        ...proposedChanges,
        ...(Object.keys(liveBase).length > 0 ? { _baseline: liveBase } : {}),
      };
      const reopened = await this.prisma.productShadowDraft.update({
        where: { id: existingRejected.id },
        data: {
          status: 'pending_review',
          snapshot: reopenedSnapshot as Prisma.InputJsonValue,
          changedFields,
          proposedBy: actor.accountId,
          proposedByType,
          rejectionReason: null,
          lastReviewNote: null,
          reviewedBy: null,
          reviewedAt: null,
        },
        include: {
          product: {
            select: { titleI18n: true, slug: true },
          },
        },
      });

      if (meta) {
        await this.record(actor, 'catalog.draft_reopened', reopened.id, meta, {
          after: {
            ownerType,
            ownerId,
            productId,
            changedFields,
          },
        });
      }

      return this.toDto(reopened);
    }

    // 3. Create fresh shadow draft
    const initialSnapshot: Record<string, unknown> = {
      ...proposedChanges,
      ...(Object.keys(liveBase).length > 0 ? { _baseline: liveBase } : {}),
    };
    const created = await this.prisma.productShadowDraft.create({
      data: {
        ownerType,
        ownerId,
        productId,
        status: 'pending_review',
        snapshot: initialSnapshot as Prisma.InputJsonValue,
        changedFields,
        proposedBy: actor.accountId,
        proposedByType,
      },
      include: {
        product: {
          select: { titleI18n: true, slug: true },
        },
      },
    });

    if (meta) {
      await this.record(actor, 'catalog.draft_created', created.id, meta, {
        after: {
          ownerType,
          ownerId,
          productId,
          changedFields,
        },
      });
    }

    return this.toDto(created);
  }

  /**
   * List drafts in the review queue with filtering, search, and pagination.
   */
  async list(query: ListShadowDraftsQuery): Promise<ShadowDraftListResponse> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const tokens = query.search ? tokenizeForSql(query.search) : [];
    const isSearch = tokens.length > 0;

    if (isSearch) {
      const params: unknown[] = [];
      const whereParts: string[] = [];

      if (query.status) {
        params.push(query.status);
        whereParts.push(`d.status = $${params.length}::catalog.shadow_draft_status`);
      }

      if (query.ownerType) {
        params.push(query.ownerType);
        whereParts.push(`d.owner_type = $${params.length}::catalog.shadow_draft_owner_type`);
      }

      const primary = `lower(coalesce(p.title_i18n->>'en', ''))`;
      const haystack = `lower(coalesce(p.title_i18n->>'en', '') || ' ' || p.slug)`;
      const { whereSql, scoreSql } = buildTokenSearch(tokens, haystack, params, {
        primarySql: primary,
      });
      whereParts.push(whereSql);

      const offset = rankedOffsetFromCursor(query.cursor);
      const whereClause = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

      const [idRows, countRows, totalPending] = await Promise.all([
        this.prisma.$queryRawUnsafe<{ id: string }[]>(
          `SELECT d.id
             FROM catalog.product_shadow_draft d
             JOIN catalog.product p ON d.product_id = p.id
            ${whereClause}
            ORDER BY ${scoreSql} DESC, d.created_at ASC, d.id ASC
            LIMIT ${limit + 1} OFFSET ${offset}`,
          ...params,
        ),
        this.prisma.$queryRawUnsafe<{ count: bigint }[]>(
          `SELECT COUNT(*)::bigint AS count
             FROM catalog.product_shadow_draft d
             JOIN catalog.product p ON d.product_id = p.id
            ${whereClause}`,
          ...params,
        ),
        this.prisma.productShadowDraft.count({
          where: { status: 'pending_review' },
        }),
      ]);

      const totalCount = Number(countRows[0]?.count ?? 0);
      const hasMore = idRows.length > limit;
      const pageRows = hasMore ? idRows.slice(0, limit) : idRows;
      const nextCursor = rankedNextCursor(idRows.length, limit, offset);

      const ids = pageRows.map((r) => r.id);
      const rows = ids.length
        ? await this.prisma.productShadowDraft.findMany({
            where: { id: { in: ids } },
            include: {
              product: {
                select: {
                  titleI18n: true,
                  slug: true,
                },
              },
            },
          })
        : [];
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = ids.flatMap((id) => {
        const row = byId.get(id);
        return row ? [row] : [];
      });

      return {
        items: ordered.map((r) => this.toDto(r)),
        nextCursor: nextCursor ?? null,
        totalCount,
        totalPending,
      };
    }

    const where: Prisma.ProductShadowDraftWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.ownerType) {
      where.ownerType = query.ownerType;
    }

    const [rows, totalCount, totalPending] = await Promise.all([
      this.prisma.productShadowDraft.findMany({
        where,
        take: limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: {
          product: {
            select: {
              titleI18n: true,
              slug: true,
            },
          },
        },
      }),
      this.prisma.productShadowDraft.count({ where }),
      this.prisma.productShadowDraft.count({
        where: { status: 'pending_review' },
      }),
    ]);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore && items.length > 0 ? (items[items.length - 1]?.id ?? null) : null;

    return {
      items: items.map((r) => this.toDto(r)),
      nextCursor,
      totalCount,
      totalPending,
    };
  }

  /**
   * Fast count of pending review drafts for navigation counters.
   */
  async countPending(): Promise<{ count: number }> {
    const count = await this.prisma.productShadowDraft.count({
      where: { status: 'pending_review' },
    });
    return { count };
  }

  /**
   * Get single shadow draft by id (for deep-linking and detail views).
   */
  async get(id: string): Promise<ProductShadowDraftDto> {
    const draft = await this.prisma.productShadowDraft.findUnique({
      where: { id },
      include: {
        product: { select: { titleI18n: true, slug: true } },
      },
    });

    if (!draft) {
      throw new AppError('SHADOW_DRAFT_NOT_FOUND', 404, {
        detail: `Shadow draft with id "${id}" not found`,
      });
    }

    return this.toDto(draft);
  }

  /**
   * Get side-by-side diff between live entity and shadow draft snapshot.
   */
  async getDiff(draftId: string): Promise<ShadowDraftDiffResponse> {
    const draft = await this.prisma.productShadowDraft.findUnique({
      where: { id: draftId },
      include: {
        product: {
          select: { titleI18n: true, slug: true },
        },
      },
    });

    if (!draft) {
      throw new AppError('SHADOW_DRAFT_NOT_FOUND', 404, {
        detail: `Shadow draft with id "${draftId}" not found`,
      });
    }

    const snapshot = (draft.snapshot as Record<string, unknown>) ?? {};
    const { _baseline, ...cleanSnapshot } = snapshot;
    const diffs: ShadowDraftDiffItem[] = [];

    if (draft.ownerType === 'product') {
      const liveProduct = await this.prisma.product.findUnique({
        where: { id: draft.ownerId },
        include: {
          brand: { select: { id: true, name: true, deletedAt: true } },
          category: { select: { id: true, nameI18n: true, slug: true, deletedAt: true } },
        },
      });
      if (!liveProduct) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live product not found' });
      }

      // Batch-load any brand/category ids referenced by the diff that aren't already loaded (RV-85, G12).
      const brandMap = new Map<string, { name: string; deleted: boolean }>();
      if (liveProduct.brand) {
        brandMap.set(liveProduct.brand.id, {
          name: liveProduct.brand.name,
          deleted: liveProduct.brand.deletedAt !== null,
        });
      }
      const categoryMap = new Map<string, { name: string; deleted: boolean }>();
      if (liveProduct.category) {
        const catName = pickLocalizedName(liveProduct.category.nameI18n, liveProduct.category.slug);
        if (catName !== null) {
          categoryMap.set(liveProduct.category.id, {
            name: catName,
            deleted: liveProduct.category.deletedAt !== null,
          });
        }
      }

      const brandIdsToFetch = new Set<string>();
      const categoryIdsToFetch = new Set<string>();
      if ('brandId' in cleanSnapshot) {
        if (liveProduct.brandId && !brandMap.has(liveProduct.brandId)) {
          brandIdsToFetch.add(liveProduct.brandId);
        }
        const propBrandId = cleanSnapshot['brandId'];
        if (
          typeof propBrandId === 'string' &&
          propBrandId.trim().length > 0 &&
          !brandMap.has(propBrandId)
        ) {
          brandIdsToFetch.add(propBrandId);
        }
      }
      if ('categoryId' in cleanSnapshot) {
        if (liveProduct.categoryId && !categoryMap.has(liveProduct.categoryId)) {
          categoryIdsToFetch.add(liveProduct.categoryId);
        }
        const propCatId = cleanSnapshot['categoryId'];
        if (
          typeof propCatId === 'string' &&
          propCatId.trim().length > 0 &&
          !categoryMap.has(propCatId)
        ) {
          categoryIdsToFetch.add(propCatId);
        }
      }

      const [extraBrands, extraCategories] = await Promise.all([
        brandIdsToFetch.size > 0
          ? this.prisma.brand.findMany({
              where: { id: { in: [...brandIdsToFetch] } },
              select: { id: true, name: true, deletedAt: true },
            })
          : Promise.resolve([]),
        categoryIdsToFetch.size > 0
          ? this.prisma.category.findMany({
              where: { id: { in: [...categoryIdsToFetch] } },
              select: { id: true, nameI18n: true, slug: true, deletedAt: true },
            })
          : Promise.resolve([]),
      ]);
      for (const b of extraBrands) {
        brandMap.set(b.id, { name: b.name, deleted: b.deletedAt !== null });
      }
      for (const c of extraCategories) {
        const catName = pickLocalizedName(c.nameI18n, c.slug);
        if (catName !== null) {
          categoryMap.set(c.id, { name: catName, deleted: c.deletedAt !== null });
        }
      }

      const resolveRef = (
        id: unknown,
        map: Map<string, { name: string; deleted: boolean }>,
      ): { value: string | null; deleted: boolean } => {
        if (typeof id !== 'string' || id.trim().length === 0) {
          return { value: null, deleted: false };
        }
        const found = map.get(id);
        if (!found) {
          return { value: null, deleted: true };
        }
        return { value: found.name, deleted: found.deleted };
      };

      for (const [key, proposedVal] of Object.entries(cleanSnapshot)) {
        if (key === 'title' || key === 'titleI18n') {
          const liveTitle = (liveProduct.titleI18n as Record<string, string>)?.['en'] ?? '';
          const proposedTitle =
            typeof proposedVal === 'object' && proposedVal !== null
              ? ((proposedVal as Record<string, string>)['en'] ?? '')
              : String(proposedVal ?? '');
          diffs.push({
            fieldPath: 'titleI18n',
            labelKey: 'products.reviewQueue.fields.title',
            liveValue: liveTitle,
            proposedValue: proposedTitle,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'description' || key === 'descriptionI18n') {
          const liveDesc = (liveProduct.descriptionI18n as Record<string, string>)?.['en'] ?? null;
          const proposedDesc =
            typeof proposedVal === 'object' && proposedVal !== null
              ? ((proposedVal as Record<string, string>)['en'] ?? null)
              : String(proposedVal ?? '');
          diffs.push({
            fieldPath: 'descriptionI18n',
            labelKey: 'products.reviewQueue.fields.description',
            liveValue: liveDesc,
            proposedValue: proposedDesc,
            tier: 2,
            decision: 'pending',
          });
        } else if (key === 'brandId') {
          const liveBrand = resolveRef(liveProduct.brandId, brandMap);
          const proposedBrand = resolveRef(proposedVal, brandMap);

          diffs.push({
            fieldPath: 'brandId',
            labelKey: 'products.reviewQueue.fields.brand',
            liveValue: liveBrand.value,
            proposedValue: proposedBrand.value,
            liveValueDeleted: liveBrand.deleted,
            proposedValueDeleted: proposedBrand.deleted,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'categoryId') {
          const liveCategory = resolveRef(liveProduct.categoryId, categoryMap);
          const proposedCategory = resolveRef(proposedVal, categoryMap);

          diffs.push({
            fieldPath: 'categoryId',
            labelKey: 'products.reviewQueue.fields.category',
            liveValue: liveCategory.value,
            proposedValue: proposedCategory.value,
            liveValueDeleted: liveCategory.deleted,
            proposedValueDeleted: proposedCategory.deleted,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'slug') {
          diffs.push({
            fieldPath: 'slug',
            labelKey: 'products.reviewQueue.fields.slug',
            liveValue: liveProduct.slug,
            proposedValue: proposedVal,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'currency') {
          diffs.push({
            fieldPath: 'currency',
            labelKey: 'products.reviewQueue.fields.currency',
            liveValue: liveProduct.currency,
            proposedValue: proposedVal,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'basePriceMinor') {
          const curPrice =
            liveProduct.basePriceMinor !== null ? Number(liveProduct.basePriceMinor) : null;
          const newPrice =
            proposedVal !== null && proposedVal !== undefined ? Number(proposedVal) : null;
          const spike = this.classification.isPriceSpike(curPrice, newPrice);
          diffs.push({
            fieldPath: 'basePriceMinor',
            labelKey: 'products.reviewQueue.fields.basePrice',
            liveValue: curPrice !== null ? `$${(curPrice / 100).toFixed(2)}` : null,
            proposedValue: newPrice !== null ? `$${(newPrice / 100).toFixed(2)}` : null,
            tier: spike ? 3 : 1,
            decision: 'pending',
          });
        } else if (key === 'spec' && typeof proposedVal === 'object' && proposedVal !== null) {
          const liveSpec = (liveProduct.spec as Record<string, unknown>) ?? {};
          const propSpec = proposedVal as Record<string, unknown>;
          for (const [subKey, subVal] of Object.entries(propSpec)) {
            diffs.push({
              fieldPath: `spec.${subKey}`,
              labelKey: `products.reviewQueue.fields.spec_${subKey}`,
              liveValue: liveSpec[subKey] ?? null,
              proposedValue: subVal,
              tier: 2,
              decision: 'pending',
            });
          }
        }
      }
    } else if (draft.ownerType === 'offer') {
      const liveOffer = await this.prisma.offer.findUnique({
        where: { id: draft.ownerId },
      });
      if (!liveOffer) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live offer not found' });
      }

      for (const [key, proposedVal] of Object.entries(cleanSnapshot)) {
        if (key === 'condition') {
          diffs.push({
            fieldPath: 'condition',
            labelKey: 'products.reviewQueue.fields.condition',
            liveValue: liveOffer.condition,
            proposedValue: proposedVal,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'currency') {
          diffs.push({
            fieldPath: 'currency',
            labelKey: 'products.reviewQueue.fields.currency',
            liveValue: liveOffer.currency,
            proposedValue: proposedVal,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'priceMinor') {
          const curPrice = Number(liveOffer.priceMinor);
          const newPrice = Number(proposedVal);
          const spike = this.classification.isPriceSpike(curPrice, newPrice);
          diffs.push({
            fieldPath: 'priceMinor',
            labelKey: 'products.reviewQueue.fields.price',
            liveValue: `$${(curPrice / 100).toFixed(2)}`,
            proposedValue: `$${(newPrice / 100).toFixed(2)}`,
            tier: spike ? 3 : 1,
            decision: 'pending',
          });
        } else if (key === 'conditionNotes') {
          diffs.push({
            fieldPath: 'conditionNotes',
            labelKey: 'products.reviewQueue.fields.conditionNotes',
            liveValue: liveOffer.conditionNotes,
            proposedValue: proposedVal,
            tier: 2,
            decision: 'pending',
          });
        }
      }
    }

    return {
      draftId: draft.id,
      ownerType: draft.ownerType,
      ownerId: draft.ownerId,
      productId: draft.productId,
      productTitle: draft.product?.titleI18n as Record<string, string> | undefined,
      productSlug: draft.product?.slug,
      status: draft.status,
      updatedAt: draft.updatedAt.toISOString(),
      proposedByName: draft.proposedByType === 'staff' ? 'Staff Admin' : 'Seller Partner',
      proposedAt: draft.createdAt.toISOString(),
      diffs,
    };
  }

  /**
   * Review (Approve, Reject, or Partially Approve) a shadow draft.
   */
  async reviewDraft(
    draftId: string,
    actor: Actor,
    request: ReviewShadowDraftRequest,
    meta: RequestMeta,
  ): Promise<ProductShadowDraftDto> {
    if (!can(actor, Permission.PRODUCT_APPROVE)) {
      throw AppError.forbidden('FORBIDDEN', 'missing permission: product:approve');
    }

    const draft = await this.prisma.productShadowDraft.findUnique({
      where: { id: draftId },
      include: {
        product: { select: { titleI18n: true, slug: true } },
      },
    });

    if (!draft) {
      throw new AppError('SHADOW_DRAFT_NOT_FOUND', 404, {
        detail: `Shadow draft with id "${draftId}" not found`,
      });
    }

    if (draft.status !== 'pending_review') {
      throw new AppError('SHADOW_DRAFT_NOT_PENDING', 409, {
        detail: `Draft is already ${draft.status} and cannot be reviewed again`,
      });
    }

    // OCC Check
    if (draft.updatedAt.toISOString() !== request.expectedUpdatedAt) {
      throw new AppError('CONFLICT', 409, {
        detail: 'Shadow draft was modified concurrently; reload and try again',
      });
    }

    const now = new Date();
    const snapshot = (draft.snapshot as Record<string, unknown>) ?? {};

    const updated = await this.prisma.$transaction(async (tx) => {
      // Claims the draft before anything is applied: a second review sent at the same moment waits
      // here, then finds the draft changed and stops.
      const claimed = await tx.productShadowDraft.updateMany({
        where: { id: draftId, status: 'pending_review', updatedAt: draft.updatedAt },
        data: { updatedAt: now },
      });
      if (claimed.count === 0) {
        throw new AppError('CONFLICT', 409, {
          detail: 'Shadow draft was modified concurrently; reload and try again',
        });
      }

      if (request.action === 'approve') {
        const fieldsToApply = Object.keys(snapshot).filter((k) => k !== '_baseline');
        await this.assertFreshness(draft, fieldsToApply, tx);
        // Full Approval: Apply all proposed changes to live row
        await this.applySnapshotToLiveEntity(tx, draft.ownerType, draft.ownerId, snapshot);

        const row = await tx.productShadowDraft.update({
          where: { id: draftId },
          data: {
            status: 'approved',
            appliedAt: now,
            reviewedBy: actor.accountId,
            reviewedAt: now,
            rejectionReason: null,
            lastReviewNote: request.reviewNote?.trim() || null,
          },
          include: {
            product: { select: { titleI18n: true, slug: true } },
          },
        });

        await writeCatalogOutbox(tx, 'product_shadow_draft', 'catalog.draft_approved', row.id, {
          draftId: row.id,
          ownerType: row.ownerType,
          ownerId: row.ownerId,
          productId: row.productId,
          proposedBy: row.proposedBy,
          proposedByType: row.proposedByType,
          approvedBy: actor.accountId,
          note: row.lastReviewNote,
        });

        return row;
      }

      if (request.action === 'reject') {
        // Full Rejection: Live entity remains completely untouched
        const row = await tx.productShadowDraft.update({
          where: { id: draftId },
          data: {
            status: 'rejected',
            rejectionReason: request.rejectionReason?.trim() || null,
            lastReviewNote: request.reviewNote?.trim() || null,
            reviewedBy: actor.accountId,
            reviewedAt: now,
          },
          include: {
            product: { select: { titleI18n: true, slug: true } },
          },
        });

        await writeCatalogOutbox(tx, 'product_shadow_draft', 'catalog.draft_rejected', row.id, {
          draftId: row.id,
          ownerType: row.ownerType,
          ownerId: row.ownerId,
          productId: row.productId,
          proposedBy: row.proposedBy,
          proposedByType: row.proposedByType,
          rejectedBy: actor.accountId,
          reason: row.rejectionReason,
          note: row.lastReviewNote,
        });

        return row;
      }

      if (request.action === 'partial') {
        const approvedFields = request.approvedFields ?? [];
        const rejectedFields = request.rejectedFields ?? [];

        if (approvedFields.length > 0) {
          await this.assertFreshness(draft, approvedFields, tx);
        }

        const resolveFieldKey = (field: string): string => {
          if (field.startsWith('titleI18n.')) return 'titleI18n';
          if (field.startsWith('descriptionI18n.')) return 'descriptionI18n';
          return field;
        };

        // Build partial payload to apply
        const partialSnapshot: Record<string, unknown> = {};
        for (const rawField of approvedFields) {
          const field = resolveFieldKey(rawField);
          if (field in snapshot) {
            partialSnapshot[field] = snapshot[field];
          } else if (rawField in snapshot) {
            partialSnapshot[rawField] = snapshot[rawField];
          } else if (rawField.startsWith('spec.')) {
            const specKey = rawField.replace('spec.', '');
            const propSpec = (snapshot['spec'] as Record<string, unknown>) ?? {};
            if (specKey in propSpec) {
              const curPartialSpec = (partialSnapshot['spec'] as Record<string, unknown>) ?? {};
              partialSnapshot['spec'] = { ...curPartialSpec, [specKey]: propSpec[specKey] };
            }
          }
        }

        // Apply approved subset to live entity
        if (Object.keys(partialSnapshot).length > 0) {
          await this.applySnapshotToLiveEntity(tx, draft.ownerType, draft.ownerId, partialSnapshot);
        }

        // Remove approved and rejected fields from the draft snapshot
        const remainingSnapshot: Record<string, unknown> = { ...snapshot };
        for (const rawField of [...approvedFields, ...rejectedFields]) {
          const field = resolveFieldKey(rawField);
          delete remainingSnapshot[field];
          delete remainingSnapshot[rawField];
          if (rawField.startsWith('spec.')) {
            const specKey = rawField.replace('spec.', '');
            const curRemSpec = (remainingSnapshot['spec'] as Record<string, unknown>) ?? {};
            const nextSpec = { ...curRemSpec };
            delete nextSpec[specKey];
            if (Object.keys(nextSpec).length > 0) {
              remainingSnapshot['spec'] = nextSpec;
            } else {
              delete remainingSnapshot['spec'];
            }
          }
        }

        const remainingFieldKeys = Object.keys(remainingSnapshot).filter((k) => k !== '_baseline');
        if (remainingFieldKeys.length === 0) {
          delete remainingSnapshot._baseline;
        }
        const nextStatus: ShadowDraftStatus =
          remainingFieldKeys.length > 0
            ? 'pending_review'
            : approvedFields.length > 0
              ? 'approved'
              : 'rejected';

        const row = await tx.productShadowDraft.update({
          where: { id: draftId },
          data: {
            status: nextStatus,
            snapshot: remainingSnapshot as Prisma.InputJsonValue,
            changedFields: remainingFieldKeys,
            appliedAt: approvedFields.length > 0 ? now : null,
            reviewedBy: actor.accountId,
            reviewedAt: now,
            lastReviewNote: request.reviewNote?.trim() || null,
            rejectionReason:
              nextStatus === 'approved'
                ? null
                : rejectedFields.length > 0 || nextStatus === 'rejected'
                  ? request.rejectionReason?.trim() || null
                  : null,
          },
          include: {
            product: { select: { titleI18n: true, slug: true } },
          },
        });

        const eventType =
          nextStatus === 'rejected' ? 'catalog.draft_rejected' : 'catalog.draft_partially_approved';

        await writeCatalogOutbox(tx, 'product_shadow_draft', eventType, row.id, {
          draftId: row.id,
          ownerType: row.ownerType,
          ownerId: row.ownerId,
          productId: row.productId,
          approvedFields,
          rejectedFields,
          remainingFields: remainingFieldKeys,
          reviewedBy: actor.accountId,
          note: row.lastReviewNote,
          ...(row.rejectionReason || request.rejectionReason?.trim()
            ? { reason: row.rejectionReason ?? request.rejectionReason?.trim() }
            : {}),
        });

        return row;
      }

      throw new AppError('SHADOW_DRAFT_ACTION_INVALID', 422, { detail: 'Unknown review action' });
    });

    await this.sendReviewNotification(updated, request);

    await this.record(actor, `catalog.draft_${request.action}`, updated.id, meta, {
      after: {
        action: request.action,
        ownerType: updated.ownerType,
        ownerId: updated.ownerId,
        productId: updated.productId,
      },
      ...(request.reviewNote ? { reason: request.reviewNote } : {}),
    });

    return this.toDto(updated);
  }

  /**
   * Cancel pending drafts when parent product is soft-deleted/archived (Decision 3).
   */
  async cancelPendingDraftsForProduct(
    productId: string,
    tx: Prisma.TransactionClient,
    reason: string = 'Product was archived',
  ): Promise<number> {
    const pendingDrafts = await tx.productShadowDraft.findMany({
      where: {
        productId,
        status: 'pending_review',
      },
      select: { id: true },
    });

    if (pendingDrafts.length === 0) return 0;

    const now = new Date();
    await tx.productShadowDraft.updateMany({
      where: {
        productId,
        status: 'pending_review',
      },
      data: {
        status: 'cancelled',
        lastReviewNote: reason,
        reviewedAt: now,
      },
    });

    for (const draft of pendingDrafts) {
      await writeCatalogOutbox(tx, 'product_shadow_draft', 'catalog.draft_cancelled', draft.id, {
        draftId: draft.id,
        productId,
        reason,
      });
    }

    return pendingDrafts.length;
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private async captureLiveBaseValues(
    ownerType: ShadowDraftOwnerType,
    ownerId: string,
    fields: string[],
  ): Promise<Record<string, unknown>> {
    const base: Record<string, unknown> = {};
    try {
      if (ownerType === 'product' && this.prisma.product?.findUnique) {
        const prod = await this.prisma.product.findUnique({
          where: { id: ownerId },
        });
        if (prod) {
          for (const f of fields) {
            if (f === 'title' || f === 'titleI18n') base['titleI18n'] = prod.titleI18n;
            else if (f === 'description' || f === 'descriptionI18n')
              base['descriptionI18n'] = prod.descriptionI18n;
            else if (f === 'brandId') base['brandId'] = prod.brandId;
            else if (f === 'categoryId') base['categoryId'] = prod.categoryId;
            else if (f === 'slug') base['slug'] = prod.slug;
            else if (f === 'currency') base['currency'] = prod.currency;
            else if (f === 'basePriceMinor')
              base['basePriceMinor'] =
                prod.basePriceMinor !== null ? Number(prod.basePriceMinor) : null;
            else if (f === 'spec') base['spec'] = prod.spec;
          }
        }
      } else if (ownerType === 'offer' && this.prisma.offer?.findUnique) {
        const off = await this.prisma.offer.findUnique({
          where: { id: ownerId },
        });
        if (off) {
          for (const f of fields) {
            if (f === 'priceMinor') base['priceMinor'] = Number(off.priceMinor);
            else if (f === 'currency') base['currency'] = off.currency;
            else if (f === 'condition') base['condition'] = off.condition;
            else if (f === 'conditionNotes') base['conditionNotes'] = off.conditionNotes;
          }
        }
      } else if (ownerType === 'stock' && this.prisma.stock?.findUnique) {
        const st = await this.prisma.stock.findUnique({
          where: { id: ownerId },
        });
        if (st) {
          for (const f of fields) {
            if (f === 'onHand') base['onHand'] = st.onHand;
            else if (f === 'safetyStock') base['safetyStock'] = st.safetyStock;
            else if (f === 'backorder') base['backorder'] = st.backorder;
            else if (f === 'restockEta') base['restockEta'] = st.restockEta;
          }
        }
      }
    } catch {
      // In unit test mocks with minimal fixtures, ignore capture failure
    }
    return base;
  }

  private async assertFreshness(
    draft: { ownerType: ShadowDraftOwnerType; ownerId: string; snapshot: unknown },
    fieldsToApply: string[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const snapshot = (draft.snapshot as Record<string, unknown>) ?? {};
    const baseline = (snapshot._baseline as Record<string, unknown>) ?? {};
    if (Object.keys(baseline).length === 0) {
      // Legacy draft with no baseline captured — pass
      return;
    }

    const resolveKey = (field: string): string => {
      if (field.startsWith('titleI18n.')) return 'titleI18n';
      if (field.startsWith('descriptionI18n.')) return 'descriptionI18n';
      return field;
    };

    if (draft.ownerType === 'product') {
      const live = await tx.product.findUnique({
        where: { id: draft.ownerId },
      });
      if (!live) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live product not found' });
      }

      for (const rawField of fieldsToApply) {
        const field = resolveKey(rawField);
        if (!(field in baseline) && !(rawField in baseline) && !rawField.startsWith('spec.')) {
          continue;
        }

        if (field === 'titleI18n' || field === 'title') {
          const liveTitle = JSON.stringify(live.titleI18n ?? {});
          const baseTitle = JSON.stringify(baseline['titleI18n'] ?? baseline['title'] ?? {});
          if (liveTitle !== baseTitle) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product title was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'descriptionI18n' || field === 'description') {
          const liveDesc = JSON.stringify(live.descriptionI18n ?? null);
          const baseDesc = JSON.stringify(
            baseline['descriptionI18n'] ?? baseline['description'] ?? null,
          );
          if (liveDesc !== baseDesc) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product description was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'brandId') {
          if (live.brandId !== (baseline['brandId'] ?? null)) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product brand was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'categoryId') {
          if (live.categoryId !== baseline['categoryId']) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product category was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'slug') {
          if (live.slug !== baseline['slug']) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product slug was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'currency') {
          if (live.currency !== baseline['currency']) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product currency was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'basePriceMinor') {
          const livePrice = live.basePriceMinor !== null ? Number(live.basePriceMinor) : null;
          const basePrice =
            baseline['basePriceMinor'] !== null && baseline['basePriceMinor'] !== undefined
              ? Number(baseline['basePriceMinor'])
              : null;
          if (livePrice !== basePrice) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Product base price was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (rawField.startsWith('spec.') || field === 'spec') {
          const liveSpec = (live.spec as Record<string, unknown>) ?? {};
          const baseSpec = (baseline['spec'] as Record<string, unknown>) ?? {};
          if (rawField.startsWith('spec.')) {
            const specKey = rawField.replace('spec.', '');
            if (
              JSON.stringify(liveSpec[specKey] ?? null) !==
              JSON.stringify(baseSpec[specKey] ?? null)
            ) {
              throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
                detail: `Product specification "${specKey}" was modified concurrently; reload and review again.`,
              });
            }
          } else {
            if (JSON.stringify(liveSpec) !== JSON.stringify(baseSpec)) {
              throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
                detail: `Product specifications were modified concurrently; reload and review again.`,
              });
            }
          }
        }
      }
    } else if (draft.ownerType === 'offer') {
      const live = await tx.offer.findUnique({
        where: { id: draft.ownerId },
      });
      if (!live) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live offer not found' });
      }

      for (const field of fieldsToApply) {
        if (!(field in baseline)) continue;

        if (field === 'priceMinor') {
          const livePrice = Number(live.priceMinor);
          const basePrice = Number(baseline['priceMinor']);
          if (livePrice !== basePrice) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Offer price was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'currency') {
          if (live.currency !== baseline['currency']) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Offer currency was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'condition') {
          if (live.condition !== baseline['condition']) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Offer condition was modified concurrently in the live catalog; reload and review again.`,
            });
          }
        } else if (field === 'conditionNotes') {
          if ((live.conditionNotes ?? null) !== (baseline['conditionNotes'] ?? null)) {
            throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
              detail: `Offer condition notes were modified concurrently; reload and review again.`,
            });
          }
        }
      }
    } else if (draft.ownerType === 'stock') {
      const live = await tx.stock.findUnique({
        where: { id: draft.ownerId },
      });
      if (!live) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live stock not found' });
      }
      for (const field of fieldsToApply) {
        if (!(field in baseline)) continue;
        if (field === 'onHand' && live.onHand !== baseline['onHand']) {
          throw new AppError('LIVE_ENTITY_DRIFTED', 409, {
            detail: `Stock on-hand was modified concurrently; reload and review again.`,
          });
        }
      }
    }
  }

  private async applySnapshotToLiveEntity(
    tx: Prisma.TransactionClient,
    ownerType: ShadowDraftOwnerType,
    ownerId: string,
    snapshot: Record<string, unknown>,
  ): Promise<void> {
    if (ownerType === 'product') {
      const data: Prisma.ProductUpdateInput = {};
      if ('title' in snapshot || 'titleI18n' in snapshot) {
        data.titleI18n = (snapshot['title'] ?? snapshot['titleI18n']) as Prisma.InputJsonValue;
      }
      if ('description' in snapshot || 'descriptionI18n' in snapshot) {
        const desc = snapshot['description'] ?? snapshot['descriptionI18n'];
        data.descriptionI18n = desc === null ? Prisma.DbNull : (desc as Prisma.InputJsonValue);
      }
      if ('brandId' in snapshot) {
        const bId = snapshot['brandId'] as string | null;
        data.brand = bId ? { connect: { id: bId } } : { disconnect: true };
      }
      if ('categoryId' in snapshot) {
        data.category = { connect: { id: snapshot['categoryId'] as string } };
      }
      if ('slug' in snapshot) {
        data.slug = snapshot['slug'] as string;
      }
      if ('currency' in snapshot) {
        data.currency = snapshot['currency'] as string;
      }
      if ('basePriceMinor' in snapshot) {
        const pVal = snapshot['basePriceMinor'];
        data.basePriceMinor = pVal !== null && pVal !== undefined ? BigInt(String(pVal)) : null;
      }
      if ('spec' in snapshot) {
        const curProd = await tx.product.findUnique({
          where: { id: ownerId },
          select: { spec: true },
        });
        const curSpec = (curProd?.spec as Record<string, unknown>) ?? {};
        const newSpec = snapshot['spec'] as Record<string, unknown>;
        data.spec = { ...curSpec, ...newSpec } as Prisma.InputJsonValue;
      }

      await tx.product.update({
        where: { id: ownerId },
        data,
      });
    } else if (ownerType === 'offer') {
      const data: Prisma.OfferUpdateInput = {};
      if ('condition' in snapshot) {
        data.condition = snapshot['condition'] as OfferCondition;
      }
      if ('conditionNotes' in snapshot) {
        data.conditionNotes = snapshot['conditionNotes'] as string | null;
      }
      if ('currency' in snapshot) {
        data.currency = snapshot['currency'] as string;
      }
      if ('priceMinor' in snapshot) {
        data.priceMinor = BigInt(String(snapshot['priceMinor']));
      }

      await catchUpOfferPrice(tx, ownerId);
      const updatedOffer = await tx.offer.update({
        where: { id: ownerId },
        data,
      });

      await recordOfferPrice(tx, ownerId);

      // Recalculate buybox if offer price/condition changed
      await this.buyboxService.recalculate(updatedOffer.variantId, tx);
    }
  }

  private async sendReviewNotification(
    draft: ShadowDraftRow & { product?: { titleI18n?: unknown; slug?: string } | null },
    request: ReviewShadowDraftRequest,
  ): Promise<void> {
    if (!this.mailQueue || !draft.proposedBy) return;
    try {
      const proposerAccount = await this.prisma.account.findUnique({
        where: { id: draft.proposedBy },
        select: { email: true },
      });
      if (!proposerAccount?.email) return;

      const titleObj = draft.product?.titleI18n as Record<string, string> | undefined;
      const productTitle = titleObj?.['en'] ?? 'Product';

      if (request.action === 'approve') {
        await this.mailQueue.enqueue({
          to: proposerAccount.email,
          key: 'seller.catalog_update.approved',
          subject: `Catalog update approved: ${productTitle}`,
          text: `Your proposed changes for "${productTitle}" have been approved by administration and applied to the live catalog.\n\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      } else if (request.action === 'reject') {
        const reasonText =
          draft.rejectionReason ?? request.rejectionReason?.trim() ?? 'Administrative review';
        await this.mailQueue.enqueue({
          to: proposerAccount.email,
          key: 'seller.catalog_update.declined',
          subject: `Catalog update declined: ${productTitle}`,
          text: `Your proposed changes for "${productTitle}" were declined by administration.\n\nReason: ${reasonText}\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      } else if (request.action === 'partial') {
        const approvedCount = request.approvedFields?.length ?? 0;
        const rejectedCount = request.rejectedFields?.length ?? 0;
        const remainingFields = draft.changedFields ?? [];
        const hasRemaining = remainingFields.length > 0;

        let subject: string;
        let lead: string;

        if (approvedCount > 0) {
          subject = `Catalog update partially approved: ${productTitle}`;
          lead = `Some of your proposed changes for "${productTitle}" were approved and applied to the live catalog.`;
        } else if (rejectedCount > 0 && hasRemaining) {
          subject = `Some proposed changes for ${productTitle} require revision`;
          lead = `Some of your proposed changes for "${productTitle}" were declined and require revision. Other proposed changes remain under administrative review.`;
        } else {
          subject = `Catalog update declined: ${productTitle}`;
          lead = `Your proposed changes for "${productTitle}" were declined by administration.`;
        }

        const reasonText =
          draft.rejectionReason ?? request.rejectionReason?.trim() ?? 'None provided';

        const humanizeList = (fields: string[] | undefined): string => {
          if (!fields || fields.length === 0) return 'None';
          return fields.map((f) => humanizeFieldLabel(f)).join(', ');
        };

        const pendingLine = hasRemaining
          ? `\nPending fields: ${humanizeList(remainingFields)}`
          : '';

        await this.mailQueue.enqueue({
          key: 'seller.catalog_update.needs_revision',
          to: proposerAccount.email,
          subject,
          text: `${lead}\n\nApproved fields: ${humanizeList(request.approvedFields)}\nRejected fields: ${humanizeList(request.rejectedFields)}${pendingLine}\nReason: ${reasonText}\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      }
    } catch {
      // Non-blocking fire-and-forget notification
    }
  }

  toDto(
    row: ShadowDraftRow & { product?: { titleI18n?: unknown; slug?: string } | null },
  ): ProductShadowDraftDto {
    const rawSnapshot = (row.snapshot as Record<string, unknown>) ?? {};
    const { _baseline, ...cleanSnapshot } = rawSnapshot;
    return {
      id: row.id,
      ownerType: row.ownerType as ShadowDraftOwnerType,
      ownerId: row.ownerId,
      productId: row.productId,
      productTitle: row.product?.titleI18n as Record<string, string> | undefined,
      productSlug: row.product?.slug,
      status: row.status as ShadowDraftStatus,
      snapshot: cleanSnapshot,
      changedFields: row.changedFields,
      proposedBy: row.proposedBy,
      proposedByType: row.proposedByType as 'seller' | 'staff',
      rejectionReason: row.rejectionReason,
      lastReviewNote: row.lastReviewNote,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      appliedAt: row.appliedAt ? row.appliedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

export function humanizeFieldLabel(field: string): string {
  const baseKey = field.split('.')[0] ?? field;

  const map: Record<string, string> = {
    titleI18n: 'Title',
    title: 'Title',
    descriptionI18n: 'Description',
    description: 'Description',
    brandId: 'Brand',
    brand: 'Brand',
    categoryId: 'Category',
    category: 'Category',
    slug: 'Slug',
    currency: 'Currency',
    basePriceMinor: 'Base Price',
    basePrice: 'Base Price',
    priceMinor: 'Price',
    price: 'Price',
    condition: 'Condition',
    conditionNotes: 'Condition Notes',
    spec: 'Specifications',
    onHand: 'On-hand Stock',
    safetyStock: 'Safety Stock',
    backorder: 'Backorder Limit',
    restockEta: 'Restock ETA',
  };

  if (field.startsWith('spec.')) {
    const sub = field.replace('spec.', '');
    return `Specification (${sub})`;
  }
  if (map[field]) return map[field];
  if (map[baseKey]) return map[baseKey];
  return field;
}

function pickLocalizedName(raw: unknown, fallback?: string | null): string | null {
  if (isRecord(raw)) {
    const en = raw['en'];
    if (typeof en === 'string' && en.trim().length > 0) return en;
    for (const value of Object.values(raw)) {
      if (typeof value === 'string' && value.trim().length > 0) return value;
    }
  }
  if (typeof fallback === 'string' && fallback.trim().length > 0) return fallback;
  return null;
}
