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
import { OfferCondition, Prisma } from '@shopnetic/db';
import type { ProductShadowDraft as ShadowDraftRow } from '@shopnetic/db';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AppError } from '../../common/app-error.js';
import { AuditService } from '../../audit/audit.service.js';
import { auditRecordFor } from '../../audit/audit-record-for.js';
import type { RequestMeta } from '../../identity/identity.service.js';
import { writeCatalogOutbox } from '../catalog-outbox.js';
import { SensitivityClassificationService } from './sensitivity-classification.service.js';
import { BuyboxService } from '../../inventory/buybox.service.js';
import { MailQueueService } from '../../queue/mail-queue.service.js';

export interface UpsertShadowDraftInput {
  ownerType: ShadowDraftOwnerType;
  ownerId: string;
  productId: string;
  proposedChanges: Record<string, unknown>;
  changedFields: string[];
  actor: Actor;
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
      const mergedSnapshot = {
        ...existingSnapshot,
        ...proposedChanges,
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
      const existingSnapshot = (existingRejected.snapshot as Record<string, unknown>) ?? {};
      const mergedSnapshot = {
        ...existingSnapshot,
        ...proposedChanges,
      };
      const mergedFields = Array.from(
        new Set([...existingRejected.changedFields, ...changedFields]),
      );

      const reopened = await this.prisma.productShadowDraft.update({
        where: { id: existingRejected.id },
        data: {
          status: 'pending_review',
          snapshot: mergedSnapshot as Prisma.InputJsonValue,
          changedFields: mergedFields,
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
            changedFields: mergedFields,
          },
        });
      }

      return this.toDto(reopened);
    }

    // 3. Create fresh shadow draft
    const created = await this.prisma.productShadowDraft.create({
      data: {
        ownerType,
        ownerId,
        productId,
        status: 'pending_review',
        snapshot: proposedChanges as Prisma.InputJsonValue,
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
    const where: Prisma.ProductShadowDraftWhereInput = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.ownerType) {
      where.ownerType = query.ownerType;
    }

    if (query.search?.trim()) {
      const q = query.search.trim();
      where.product = {
        OR: [
          { slug: { contains: q, mode: 'insensitive' } },
          { titleI18n: { path: ['en'], string_contains: q } },
        ],
      };
    }

    const [rows, totalPending] = await Promise.all([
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
    const diffs: ShadowDraftDiffItem[] = [];

    if (draft.ownerType === 'product') {
      const liveProduct = await this.prisma.product.findUnique({
        where: { id: draft.ownerId },
      });
      if (!liveProduct) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Live product not found' });
      }

      for (const [key, proposedVal] of Object.entries(snapshot)) {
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
          diffs.push({
            fieldPath: 'brandId',
            labelKey: 'products.reviewQueue.fields.brand',
            liveValue: liveProduct.brandId,
            proposedValue: proposedVal,
            tier: 3,
            decision: 'pending',
          });
        } else if (key === 'categoryId') {
          diffs.push({
            fieldPath: 'categoryId',
            labelKey: 'products.reviewQueue.fields.category',
            liveValue: liveProduct.categoryId,
            proposedValue: proposedVal,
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

      for (const [key, proposedVal] of Object.entries(snapshot)) {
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
      if (request.action === 'approve') {
        // Full Approval: Apply all proposed changes to live row
        await this.applySnapshotToLiveEntity(tx, draft.ownerType, draft.ownerId, snapshot);

        const row = await tx.productShadowDraft.update({
          where: { id: draftId },
          data: {
            status: 'approved',
            appliedAt: now,
            reviewedBy: actor.accountId,
            reviewedAt: now,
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

        const remainingFieldKeys = Object.keys(remainingSnapshot);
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
          },
          include: {
            product: { select: { titleI18n: true, slug: true } },
          },
        });

        await writeCatalogOutbox(
          tx,
          'product_shadow_draft',
          'catalog.draft_partially_approved',
          row.id,
          {
            draftId: row.id,
            ownerType: row.ownerType,
            ownerId: row.ownerId,
            productId: row.productId,
            approvedFields,
            rejectedFields,
            remainingFields: remainingFieldKeys,
            reviewedBy: actor.accountId,
            note: row.lastReviewNote,
          },
        );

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

      const updatedOffer = await tx.offer.update({
        where: { id: ownerId },
        data,
      });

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
          subject: `Catalog update approved: ${productTitle}`,
          text: `Your proposed changes for "${productTitle}" have been approved by administration and applied to the live catalog.\n\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      } else if (request.action === 'reject') {
        await this.mailQueue.enqueue({
          to: proposerAccount.email,
          subject: `Catalog update declined: ${productTitle}`,
          text: `Your proposed changes for "${productTitle}" were declined by administration.\n\nReason: ${draft.rejectionReason ?? 'Administrative review'}\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      } else if (request.action === 'partial') {
        await this.mailQueue.enqueue({
          to: proposerAccount.email,
          subject: `Catalog update partially approved: ${productTitle}`,
          text: `Some of your proposed changes for "${productTitle}" were approved and applied to the live catalog.\n\nApproved fields: ${(request.approvedFields ?? []).join(', ') || 'None'}\nRejected fields: ${(request.rejectedFields ?? []).join(', ') || 'None'}\nReview notes: ${draft.lastReviewNote ?? 'None provided'}`,
        });
      }
    } catch {
      // Non-blocking fire-and-forget notification
    }
  }

  toDto(
    row: ShadowDraftRow & { product?: { titleI18n?: unknown; slug?: string } | null },
  ): ProductShadowDraftDto {
    return {
      id: row.id,
      ownerType: row.ownerType as ShadowDraftOwnerType,
      ownerId: row.ownerId,
      productId: row.productId,
      productTitle: row.product?.titleI18n as Record<string, string> | undefined,
      productSlug: row.product?.slug,
      status: row.status as ShadowDraftStatus,
      snapshot: (row.snapshot as Record<string, unknown>) ?? {},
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
