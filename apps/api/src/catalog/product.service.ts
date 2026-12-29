import { Injectable, Optional } from '@nestjs/common';
import { can, Permission, type Actor } from '@shopnetic/auth';
import {
  docToPlainText,
  plainTextToDoc,
  resolveTaxCode,
  type CreateProductRequest,
  type EffectiveTaxCode,
  type Product,
  type ProductKind,
  type ProductDescription,
  type ProductDescriptionDoc,
  type ProductListStatus,
  type ProductOrigin,
  type UpdateProductRequest,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import type { Product as ProductRow } from '@shopnetic/db';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { clampLimit, paginate } from '../common/pagination.js';
import {
  buildTokenSearch,
  rankedNextCursor,
  rankedOffsetFromCursor,
  tokenizeForSql,
} from '../common/text-search.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { writeCatalogOutbox } from './catalog-outbox.js';
import {
  lockProductStatus,
  missingForGoLive,
  notReady,
  offersFromProposal,
} from './product-go-live.js';
import { writeInventoryOutbox } from '../inventory/inventory-outbox.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StorageService } from '../storage/storage.service.js';
import { CategoryService } from './category.service.js';
import { TaxCodesService } from '../tax/tax-codes.service.js';
import { ShadowDraftService } from './services/shadow-draft.service.js';
import { SensitivityClassificationService } from './services/sensitivity-classification.service.js';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * The shared catalog product (plan/26 section 1–2). Admin-authored base products;
 * seller-proposed ones arrive through a moderation queue later. Price/stock are
 * per-seller `offer` rows (inventory context) — not here.
 */
@Injectable()
export class ProductService {
  private readonly record: ReturnType<typeof auditRecordFor>;
  private readonly recordOffer: ReturnType<typeof auditRecordFor>;
  private readonly buyboxService: BuyboxService;
  private readonly categoryService: CategoryService;
  private readonly taxCodes: TaxCodesService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() buybox?: BuyboxService,
    @Optional() private readonly storage?: StorageService,
    @Optional() categoryService?: CategoryService,
    @Optional() private readonly shadowDraftService?: ShadowDraftService,
    @Optional() private readonly classificationService?: SensitivityClassificationService,
    @Optional() taxCodes?: TaxCodesService,
  ) {
    this.record = auditRecordFor(this.audit, 'product');
    this.recordOffer = auditRecordFor(this.audit, 'offer');
    // Without the tax module (unit / integration tests) the fallback code list is used.
    this.taxCodes = taxCodes ?? new TaxCodesService(null);
    this.buyboxService = buybox ?? new BuyboxService(prisma);
    this.categoryService = categoryService ?? new CategoryService(prisma, audit, taxCodes);
  }

  async list(opts: {
    categoryId?: string;
    brandId?: string;
    status?: ProductListStatus;
    origin?: ProductOrigin;
    q?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ items: Product[]; nextCursor?: string }> {
    const limit = clampLimit(opts.limit ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
    const params: unknown[] = [];
    const where: string[] = [];

    if (opts.status === 'archived') {
      where.push("(deleted_at IS NOT NULL OR status = 'archived')");
    } else if (opts.status === 'active') {
      where.push("deleted_at IS NULL AND status = 'active'");
    } else if (opts.status === 'pending') {
      where.push("deleted_at IS NULL AND status = 'pending'");
    } else if (opts.status === 'draft') {
      where.push("deleted_at IS NULL AND status = 'draft'");
    } else if (opts.status === 'all') {
      // show all rows including archived
    } else {
      // default: live non-archived products
      where.push('deleted_at IS NULL');
    }

    if (opts.origin === '1p') {
      where.push('proposed_by_seller_id IS NULL');
    } else if (opts.origin === '3p') {
      where.push('proposed_by_seller_id IS NOT NULL');
    }

    if (opts.categoryId) {
      params.push(opts.categoryId);
      where.push(`category_id = $${params.length}::uuid`);
    }
    if (opts.brandId) {
      params.push(opts.brandId);
      where.push(`brand_id = $${params.length}::uuid`);
    }

    const tokens = opts.q ? tokenizeForSql(opts.q) : [];
    const isSearch = tokens.length > 0;
    let scoreExpr = '0';
    if (isSearch) {
      const primary = `lower(coalesce(title_i18n->>'en', ''))`;
      const haystack = `lower(coalesce(title_i18n->>'en', '') || ' ' || slug)`;
      const { whereSql, scoreSql } = buildTokenSearch(tokens, haystack, params, {
        primarySql: primary,
      });
      where.push(whereSql);
      scoreExpr = scoreSql;
    }
    if (opts.cursor && !isSearch) {
      params.push(opts.cursor);
      where.push(`id < $${params.length}::uuid`);
    }

    const offset = isSearch ? rankedOffsetFromCursor(opts.cursor) : 0;
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const idRows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id
         FROM catalog.product
        ${whereClause}
        ORDER BY ${isSearch ? `${scoreExpr} DESC, ` : ''}id DESC
        LIMIT ${limit + 1}${isSearch ? ` OFFSET ${offset}` : ''}`,
      ...params,
    );

    const { page: idPage, nextCursor: keysetCursor } = paginate(idRows, limit);
    const nextCursor = isSearch ? rankedNextCursor(idRows.length, limit, offset) : keysetCursor;

    const orderedIds = idPage.map((r) => r.id);
    const rows = orderedIds.length
      ? await this.prisma.product.findMany({ where: { id: { in: orderedIds } } })
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = orderedIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });

    return { items: ordered.map(toView), ...(nextCursor ? { nextCursor } : {}) };
  }

  async get(id: string): Promise<Product> {
    const row = await this.anyRowOrThrow(id);
    const view = toView(row);
    view.effectiveTaxCode = await this.effectiveTaxCode(row.taxCode, row.categoryId);
    if (this.shadowDraftService) {
      const pendingDraft = await this.prisma.productShadowDraft.findFirst({
        where: { ownerType: 'product', ownerId: id, status: 'pending_review' },
        orderBy: { updatedAt: 'desc' },
        include: { product: { select: { titleI18n: true, slug: true } } },
      });
      if (pendingDraft) {
        view.shadowDraft = this.shadowDraftService.toDto(pendingDraft);
      }
    }
    return view;
  }

  async create(input: CreateProductRequest, actor: Actor, meta: RequestMeta): Promise<Product> {
    const category = await this.categoryOrThrow(input.categoryId);
    const brandId = input.brandId ?? null;
    await this.assertBrandRule(category.brandRequirement, brandId);
    assertPriceCoherent(input.basePriceMinor ?? null, input.currency ?? null);
    await this.assertSlugFree(input.slug, null);
    await this.taxCodes.assertKnown(input.taxCode);

    if (input.status === 'active') {
      const requiredCategoryOptions = await this.prisma.categoryOption.findMany({
        where: { categoryId: input.categoryId, applicability: 'required' },
        select: { optionType: { select: { code: true } } },
      });
      if (requiredCategoryOptions.length > 0) {
        const first = requiredCategoryOptions[0]!;
        throw new AppError('PRODUCT_OPTION_NOT_CONFIGURED', 422, {
          detail: `required option axis "${first.optionType.code}" is not configured with values`,
        });
      }
    }

    // Photos and offers need a product to belong to: it starts as a draft (Q36).
    if (input.status === 'active') throw notReady(['photo', 'offer']);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.product.create({
        data: {
          categoryId: input.categoryId,
          brandId,
          titleI18n: input.title,
          ...(input.description ? { descriptionI18n: input.description } : {}),
          slug: input.slug,
          ...(input.status ? { status: input.status } : {}),
          ...(input.basePriceMinor != null ? { basePriceMinor: BigInt(input.basePriceMinor) } : {}),
          ...(input.currency ? { currency: input.currency } : {}),
          ...(input.spec ? { spec: input.spec as Prisma.InputJsonValue } : {}),
          ...(input.proposedBySellerId ? { proposedBySellerId: input.proposedBySellerId } : {}),
          ...(input.lastReviewNote ? { lastReviewNote: input.lastReviewNote } : {}),
          ...(input.taxCode ? { taxCode: input.taxCode } : {}),
          ...(input.kind ? { kind: input.kind } : {}),
        },
      });
      await writeCatalogOutbox(tx, 'product', 'product.created', row.id, {
        id: row.id,
        slug: row.slug,
        categoryId: row.categoryId,
        status: row.status,
      });
      return row;
    });

    // `categoryName`/`brandName` are audit-only — added alongside `view`,
    // not folded into `toView()` itself, since that builds the public
    // `Product` API shape (`@shopnetic/contracts`) a name field has no
    // business joining onto. `proposedBySellerId` stays a bare id — no
    // seller-facing name exists yet (that plane isn't built out), so
    // there's nothing meaningful to snapshot for it.
    const view = toView(created);
    const [categoryName, brandName] = await Promise.all([
      this.categoryNameOf(view.categoryId),
      this.brandNameOf(view.brandId),
    ]);
    await this.record(actor, 'catalog.product_created', created.id, meta, {
      after: this.toAuditSnapshot(view, categoryName, brandName),
    });
    return view;
  }

  /** plan/51 DG-T4: the kind changes only while the product has no offer at all. */
  private async changeKind(
    current: { id: string; kind: ProductKind },
    kind: ProductKind,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM catalog.product WHERE id = ${current.id}::uuid FOR UPDATE`;
      const variants = await tx.variant.findMany({
        where: { productId: current.id },
        select: { id: true },
      });
      const offers = await tx.offer.count({
        where: { variantId: { in: variants.map((v) => v.id) } },
      });
      if (offers > 0) {
        throw new AppError('PRODUCT_KIND_LOCKED', 409, {
          detail: 'the kind cannot change once the product has an offer',
        });
      }
      await tx.product.update({ where: { id: current.id }, data: { kind } });
    });
    await this.record(actor, 'catalog.product_kind_changed', current.id, meta, {
      before: { kind: current.kind },
      after: { kind },
    });
  }

  async update(
    id: string,
    input: UpdateProductRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<Product> {
    const current = await this.rowOrThrow(id);
    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== current.updatedAt.toISOString()) {
      throw new AppError('CONFLICT', 409, {
        detail: 'product was modified concurrently; reload and try again',
      });
    }
    if (input.kind !== undefined && input.kind !== current.kind) {
      await this.changeKind(current, input.kind, actor, meta);
      const { kind: _kind, expectedUpdatedAt: _seen, ...rest } = input;
      if (Object.keys(rest).length === 0) return this.get(id);
      return this.update(id, rest, actor, meta);
    }

    if (current.status === 'pending') {
      if (input.status === 'active') {
        if (!can(actor, Permission.PRODUCT_APPROVE)) {
          throw AppError.forbidden('FORBIDDEN', 'missing permission: product:approve');
        }
        if (
          input.title !== undefined ||
          input.description !== undefined ||
          input.slug !== undefined ||
          input.brandId !== undefined ||
          input.basePriceMinor !== undefined ||
          input.currency !== undefined ||
          input.spec !== undefined
        ) {
          throw new AppError('PRODUCT_IN_REVIEW', 422, {
            detail: 'cannot modify product fields while approving; status transition only',
          });
        }
      } else if (input.status === 'draft') {
        if (
          input.title !== undefined ||
          input.description !== undefined ||
          input.slug !== undefined ||
          input.brandId !== undefined ||
          input.basePriceMinor !== undefined ||
          input.currency !== undefined
        ) {
          throw new AppError('PRODUCT_IN_REVIEW', 422, {
            detail: 'cannot modify product fields while rejecting; status and rejection notes only',
          });
        }
      } else {
        throw new AppError('PRODUCT_IN_REVIEW', 422, {
          detail: 'cannot modify product while in review; approve or reject first',
        });
      }
    }

    if (input.status === 'active' && current.status !== 'active') {
      await this.assertRequiredCategoryOptionsConfigured(id, current.categoryId);
      await this.assertCategoryMediaRules(id, current.categoryId);
    }

    if (input.slug !== undefined && input.slug !== current.slug) {
      await this.assertSlugFree(input.slug, id);
    }

    const nextBrandId = input.brandId !== undefined ? input.brandId : current.brandId;
    if (input.brandId !== undefined) {
      const category = await this.categoryOrThrow(current.categoryId);
      await this.assertBrandRule(category.brandRequirement, nextBrandId);
    }
    const nextPrice =
      input.basePriceMinor !== undefined
        ? input.basePriceMinor
        : current.basePriceMinor === null
          ? null
          : Number(current.basePriceMinor);
    const nextCurrency = input.currency !== undefined ? input.currency : current.currency;
    assertPriceCoherent(nextPrice, nextCurrency);

    if (current.status === 'active' && this.classificationService && this.shadowDraftService) {
      const classification = this.classificationService.classifyProductUpdate(current, input);
      if (classification.requiresReview) {
        // Tier 3 changes must be diverted to shadow draft
        const tier3Changes: Record<string, unknown> = {};
        for (const change of classification.changes.filter((c) => c.tier === 3)) {
          tier3Changes[change.field] = change.proposedValue;
        }

        const liveData: Prisma.ProductUpdateInput = {};
        if (
          classification.tier2Fields.includes('description') ||
          classification.tier2Fields.includes('descriptionI18n')
        ) {
          const desc = input.description;
          liveData.descriptionI18n =
            desc === null ? Prisma.DbNull : (desc as Prisma.InputJsonValue);
        }
        if (classification.tier2Fields.includes('spec') && input.spec !== undefined) {
          liveData.spec = input.spec as Prisma.InputJsonValue;
        }
        // plan/33 TX-T3: the tax code is staff-only and never waits for review.
        if (input.taxCode !== undefined && input.taxCode !== current.taxCode) {
          await this.taxCodes.assertKnown(input.taxCode);
          liveData.taxCode = input.taxCode;
        }
        if (
          classification.tier1Fields.includes('basePriceMinor') &&
          input.basePriceMinor !== undefined
        ) {
          liveData.basePriceMinor =
            input.basePriceMinor === null ? null : BigInt(input.basePriceMinor);
        }

        if (Object.keys(liveData).length > 0) {
          await this.prisma.$transaction(async (tx) => {
            await tx.product.update({ where: { id }, data: liveData });
            await writeCatalogOutbox(tx, 'product', 'product.updated', id, {
              id,
              fields: Object.keys(liveData),
            });
          });
        }

        const tier3BaseValues: Record<string, unknown> = {};
        for (const change of classification.changes.filter((c) => c.tier === 3)) {
          tier3BaseValues[change.field] = change.currentValue;
        }

        const shadowDraft = await this.shadowDraftService.upsertShadowDraft(
          {
            ownerType: 'product',
            ownerId: id,
            productId: id,
            proposedChanges: tier3Changes,
            changedFields: Object.keys(tier3Changes),
            actor,
            baseValues: tier3BaseValues,
          },
          meta,
        );

        const view = await this.get(id);
        view.shadowDraft = shadowDraft;
        return view;
      }
    }

    const data: Prisma.ProductUpdateInput = {};
    if (input.title !== undefined) data.titleI18n = input.title;
    if (input.description !== undefined) {
      data.descriptionI18n = input.description === null ? Prisma.DbNull : input.description;
    }
    if (input.slug !== undefined) data.slug = input.slug;
    if (input.status !== undefined) data.status = input.status;
    if (input.brandId !== undefined) {
      data.brand = input.brandId ? { connect: { id: input.brandId } } : { disconnect: true };
    }
    if (input.basePriceMinor !== undefined) {
      data.basePriceMinor = input.basePriceMinor === null ? null : BigInt(input.basePriceMinor);
    }
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.spec !== undefined) data.spec = input.spec as Prisma.InputJsonValue;
    if (input.lastReviewNote !== undefined) data.lastReviewNote = input.lastReviewNote;
    if (input.taxCode !== undefined && input.taxCode !== current.taxCode) {
      await this.taxCodes.assertKnown(input.taxCode);
      data.taxCode = input.taxCode;
    }

    if (Object.keys(data).length === 0) {
      return toView(current);
    }

    const isApproval = current.status === 'pending' && input.status === 'active';
    const isRejection = current.status === 'pending' && input.status === 'draft';
    // A proposal with photos also starts as a draft; only a reviewed one comes back a second time.
    const isResubmission =
      current.status === 'draft' && input.status === 'pending' && Boolean(current.lastReviewNote);

    const outboxEvent = isApproval
      ? 'product.approved'
      : isRejection
        ? 'product.rejected'
        : 'product.updated';

    const auditAction = isApproval
      ? 'catalog.product_approved'
      : isRejection
        ? 'catalog.product_rejected'
        : isResubmission
          ? 'catalog.product_resubmitted'
          : 'catalog.product_updated';

    const rejectionNote =
      isRejection && input.spec && typeof input.spec === 'object' && 'rejectionNote' in input.spec
        ? String((input.spec as Record<string, unknown>)['rejectionNote'] ?? '')
        : undefined;

    await this.prisma.$transaction(async (tx) => {
      if (input.status !== undefined && input.status !== current.status) {
        // Two decisions at once: only the first one counts.
        await lockProductStatus(tx, id, current.status);
      }
      if (input.status === 'active' && current.status !== 'active') {
        await this.assertReadyToGoLive(tx, current, isApproval, actor, meta);
      }
      await tx.product.update({ where: { id }, data });
      await writeCatalogOutbox(tx, 'product', outboxEvent, id, {
        id,
        fields: Object.keys(data),
        ...(rejectionNote ? { rejectionNote } : {}),
      });
    });

    const view = await this.get(id);
    const beforeView = toView(current);
    const [beforeCategoryName, beforeBrandName, afterCategoryName, afterBrandName] =
      await Promise.all([
        this.categoryNameOf(beforeView.categoryId),
        this.brandNameOf(beforeView.brandId),
        this.categoryNameOf(view.categoryId),
        this.brandNameOf(view.brandId),
      ]);
    await this.record(actor, auditAction, id, meta, {
      before: this.toAuditSnapshot(beforeView, beforeCategoryName, beforeBrandName),
      after: this.toAuditSnapshot(view, afterCategoryName, afterBrandName),
      ...(rejectionNote ? { rejectionNote } : {}),
    });
    return view;
  }

  /** Q36: a photo and a priced offer. Approving a seller's proposal creates that offer first. */
  private async assertReadyToGoLive(
    tx: Prisma.TransactionClient,
    product: ProductRow,
    isApproval: boolean,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    const sellerId = product.proposedBySellerId;
    let priceMissing = false;
    if (isApproval && sellerId) {
      const offers = await offersFromProposal(tx, this.buyboxService, {
        ...product,
        proposedBySellerId: sellerId,
      });
      priceMissing = offers === null;
      for (const offer of offers ?? []) {
        await this.recordOffer(actor, 'offer.create', offer.id, meta, { after: offer }, tx);
      }
    }
    const missing = (await missingForGoLive(tx, product.id)).map((what) =>
      what === 'offer' && priceMissing ? ('price' as const) : what,
    );
    if (missing.length > 0) throw notReady(missing);
  }

  async remove(id: string, actor: Actor, meta: RequestMeta): Promise<void> {
    const current = await this.rowOrThrow(id);
    if (current.status === 'pending') {
      throw new AppError('PRODUCT_IN_REVIEW', 422, {
        detail: 'cannot delete a product while pending review; approve or reject to draft first',
      });
    }
    const currentSpec = (current.spec as Record<string, unknown>) ?? {};
    const deleteTime = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          deletedAt: deleteTime,
          status: 'archived',
          spec: { ...currentSpec, _previousStatus: current.status } as Prisma.InputJsonValue,
        },
      });
      await writeCatalogOutbox(tx, 'product', 'product.deleted', id, { id });

      if (this.shadowDraftService) {
        await this.shadowDraftService.cancelPendingDraftsForProduct(id, tx, 'Product was archived');
      } else {
        await tx.productShadowDraft.updateMany({
          where: { productId: id, status: 'pending_review' },
          data: {
            status: 'cancelled',
            lastReviewNote: 'Product was archived',
            reviewedAt: deleteTime,
          },
        });
      }

      // Invariant #4 (plan/32): Archiving a Product disables all active variants and attached Seller Offers
      const activeVariants = await tx.variant.findMany({
        where: { productId: id, deletedAt: null },
        select: { id: true },
      });
      if (activeVariants.length > 0) {
        const variantIds = activeVariants.map((v) => v.id);
        await tx.variant.updateMany({
          where: { productId: id, deletedAt: null },
          data: { deletedAt: deleteTime },
        });
        for (const v of activeVariants) {
          await writeCatalogOutbox(tx, 'variant', 'variant.deleted', v.id, { id: v.id });
        }
        const activeOffers = await tx.offer.findMany({
          where: { variantId: { in: variantIds }, deletedAt: null },
          select: { id: true, sellerId: true, variantId: true },
        });
        if (activeOffers.length > 0) {
          await tx.offer.updateMany({
            where: { variantId: { in: variantIds }, deletedAt: null },
            data: { deletedAt: deleteTime },
          });
          for (const o of activeOffers) {
            await writeInventoryOutbox(tx, 'offer', 'offer.deleted', o.id, {
              offerId: o.id,
              id: o.id,
              sellerId: o.sellerId,
              variantId: o.variantId,
              reason: 'product_deleted_cascade',
            });
          }
        }

        for (const vId of variantIds) {
          await this.buyboxService.recalculate(vId, tx);
        }
      }
    });

    const view = toView({ ...current, deletedAt: new Date(), status: 'archived' });
    const [categoryName, brandName] = await Promise.all([
      this.categoryNameOf(view.categoryId),
      this.brandNameOf(view.brandId),
    ]);
    await this.record(actor, 'catalog.product_deleted', id, meta, {
      before: this.toAuditSnapshot(toView(current), categoryName, brandName),
      reason: 'soft delete',
    });
  }

  async restore(id: string, actor: Actor, meta: RequestMeta): Promise<Product> {
    const current = await this.anyRowOrThrow(id);
    if (current.deletedAt === null && current.status !== 'archived') {
      return toView(current);
    }

    const category = await this.prisma.category.findUnique({
      where: { id: current.categoryId },
      select: { id: true, deletedAt: true, brandRequirement: true },
    });
    if (!category || category.deletedAt !== null) {
      throw new AppError('CATEGORY_PARENT_ARCHIVED', 409, {
        detail:
          'cannot restore product because its category is archived; restore the category first',
      });
    }

    if (current.brandId) {
      const brand = await this.prisma.brand.findUnique({
        where: { id: current.brandId },
        select: { id: true, deletedAt: true },
      });
      if (!brand || brand.deletedAt !== null) {
        throw new AppError('BRAND_PARENT_ARCHIVED', 409, {
          detail:
            'cannot restore product because its brand is archived; restore or change the brand first',
        });
      }
    } else if (category.brandRequirement === 'required') {
      throw new AppError('PRODUCT_BRAND_INVALID', 422, {
        detail: 'cannot restore product because its category now requires a brand',
      });
    }

    await this.assertSlugFree(current.slug, id);

    const currentSpec = { ...((current.spec as Record<string, unknown>) ?? {}) };
    const prevStatus = currentSpec._previousStatus as Product['status'] | undefined;
    delete currentSpec._previousStatus;

    const nextStatus =
      prevStatus && prevStatus !== 'archived'
        ? prevStatus
        : current.status === 'archived'
          ? 'active'
          : current.status;

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.product.update({
        where: { id },
        data: {
          deletedAt: null,
          status: nextStatus,
          spec: currentSpec as Prisma.InputJsonValue,
        },
      });
      await writeCatalogOutbox(tx, 'product', 'product.restored', id, { id });

      // Invariant #4 (plan/32): Restoring a Product restores variants and attached offers cascaded with it
      if (current.deletedAt) {
        const cascadedVariants = await tx.variant.findMany({
          where: { productId: id, deletedAt: current.deletedAt },
          select: { id: true },
        });
        if (cascadedVariants.length > 0) {
          const cascadedVariantIds = cascadedVariants.map((v) => v.id);
          await tx.variant.updateMany({
            where: { productId: id, deletedAt: current.deletedAt },
            data: { deletedAt: null },
          });
          for (const v of cascadedVariants) {
            await writeCatalogOutbox(tx, 'variant', 'variant.restored', v.id, {
              id: v.id,
              productId: id,
            });
          }

          const cascadedOffers = await tx.offer.findMany({
            where: { variantId: { in: cascadedVariantIds }, deletedAt: current.deletedAt },
            select: { id: true, sellerId: true, variantId: true },
          });
          if (cascadedOffers.length > 0) {
            await tx.offer.updateMany({
              where: { variantId: { in: cascadedVariantIds }, deletedAt: current.deletedAt },
              data: { deletedAt: null },
            });
            for (const o of cascadedOffers) {
              await writeInventoryOutbox(tx, 'offer', 'offer.restored', o.id, {
                offerId: o.id,
                id: o.id,
                sellerId: o.sellerId,
                variantId: o.variantId,
                reason: 'product_restored_cascade',
              });
            }
          }

          for (const vId of cascadedVariantIds) {
            await this.buyboxService.recalculate(vId, tx);
          }
        }
      }

      return row;
    });

    const view = toView(updated);
    const [categoryName, brandName] = await Promise.all([
      this.categoryNameOf(view.categoryId),
      this.brandNameOf(view.brandId),
    ]);
    await this.record(actor, 'catalog.product_restored', id, meta, {
      after: this.toAuditSnapshot(view, categoryName, brandName),
      reason: 'restore',
    });
    return view;
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private toAuditSnapshot(
    view: Product,
    categoryName: string | null,
    brandName: string | null,
  ): Record<string, unknown> {
    const descriptionText = view.description?.en ? docToPlainText(view.description.en) : null;
    const { effectiveTaxCode: _effective, ...rest } = view;
    return {
      ...rest,
      description: descriptionText,
      categoryName,
      brandName,
    };
  }

  /**
   * plan/33 TX-T3: the product's own code, else the nearest category up the tree with a code
   * (archived ancestors count; their code still applies), else general goods; with Stripe's name.
   */
  async effectiveTaxCode(
    productCode: string | null,
    categoryId: string,
  ): Promise<EffectiveTaxCode> {
    const chain = productCode
      ? []
      : await this.prisma.$queryRaw<{ id: string; tax_code: string | null }[]>(Prisma.sql`
          SELECT a.id, a.tax_code
            FROM catalog.category a
            JOIN catalog.category c ON c.id = ${categoryId}::uuid
           WHERE a.path @> c.path
           ORDER BY nlevel(a.path) DESC`);
    return this.taxCodes.withName(
      resolveTaxCode(
        productCode,
        chain.map((r) => ({ id: r.id, taxCode: r.tax_code })),
      ),
    );
  }

  private async rowOrThrow(id: string): Promise<ProductRow> {
    const row = await this.prisma.product.findFirst({ where: { id, deletedAt: null } });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'product not found' });
    return row;
  }

  private async anyRowOrThrow(id: string): Promise<ProductRow> {
    const row = await this.prisma.product.findUnique({ where: { id } });
    if (!row) throw new AppError('NOT_FOUND', 404, { detail: 'product not found' });
    return row;
  }

  private async categoryOrThrow(
    id: string,
  ): Promise<{ id: string; brandRequirement: 'required' | 'optional' | 'none' }> {
    const row = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, brandRequirement: true },
    });
    if (!row) {
      throw new AppError('PRODUCT_CATEGORY_INVALID', 422, { detail: 'category not found' });
    }
    return row;
  }

  private async assertBrandRule(
    requirement: 'required' | 'optional' | 'none',
    brandId: string | null,
  ): Promise<void> {
    if (requirement === 'required' && brandId === null) {
      throw new AppError('PRODUCT_BRAND_REQUIRED', 422, {
        detail: 'this category requires a brand',
      });
    }
    if (requirement === 'none' && brandId !== null) {
      throw new AppError('PRODUCT_BRAND_NOT_ALLOWED', 422, {
        detail: 'this category does not allow a brand',
      });
    }
    if (brandId !== null) {
      const brand = await this.prisma.brand.findFirst({
        where: { id: brandId, deletedAt: null },
        select: { id: true },
      });
      if (!brand) {
        throw new AppError('PRODUCT_BRAND_INVALID', 422, { detail: 'brand not found' });
      }
    }
  }

  /** Best-effort name lookups for audit-log snapshots — see the comment on
   * `create()`'s own use of these. No `deleted_at` filter on either: the
   * referenced row could itself be archived by the time someone reads the
   * log, and the name at write time is still correct to show. */
  private async categoryNameOf(id: string): Promise<string | null> {
    const row = await this.prisma.category.findUnique({
      where: { id },
      select: { nameI18n: true },
    });
    return (row?.nameI18n as Record<string, string> | undefined)?.['en'] ?? null;
  }

  private async brandNameOf(id: string | null): Promise<string | null> {
    if (!id) return null;
    const row = await this.prisma.brand.findUnique({
      where: { id },
      select: { name: true, mergedInto: { select: { name: true } } },
    });
    return row?.mergedInto?.name ?? row?.name ?? null;
  }

  private async assertSlugFree(slug: string, exceptId: string | null): Promise<void> {
    const clash = await this.prisma.product.findFirst({
      where: { slug, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (clash)
      throw new AppError('PRODUCT_SLUG_TAKEN', 409, { detail: `slug "${slug}" is in use` });
  }

  private async assertRequiredCategoryOptionsConfigured(
    productId: string,
    categoryId: string,
  ): Promise<void> {
    const requiredCategoryOptions = await this.prisma.categoryOption.findMany({
      where: { categoryId, applicability: 'required' },
      select: { optionTypeId: true, optionType: { select: { code: true } } },
    });
    if (requiredCategoryOptions.length === 0) return;

    const productOptions = await this.prisma.productOption.findMany({
      where: { productId },
      include: { values: true },
    });

    for (const req of requiredCategoryOptions) {
      const match = productOptions.find((po) => po.optionTypeId === req.optionTypeId);
      if (!match || (match.values.length === 0 && !match.requiredValueId)) {
        throw new AppError('PRODUCT_OPTION_NOT_CONFIGURED', 422, {
          detail: `required option axis "${req.optionType.code}" is not configured with values`,
        });
      }
    }
  }

  private async assertCategoryMediaRules(productId: string, categoryId: string): Promise<void> {
    const rules = await this.categoryService.getResolvedMediaRules(categoryId);

    const assets = await this.prisma.mediaAsset.findMany({
      where: { ownerType: 'product', ownerId: productId, status: 'active' },
      select: { kind: true, imageType: true, durationS: true },
    });

    const imageCount = assets.filter((a) => a.kind === 'image').length;
    const videoCount = assets.filter((a) => a.kind === 'video').length;
    const hasSizeChart = assets.some((a) => a.imageType === 'size_chart');

    if (rules.minImages !== undefined && imageCount < rules.minImages) {
      throw new AppError('MEDIA_RULES_VIOLATED', 422, {
        detail: `Category requires at least ${rules.minImages} images (currently ${imageCount})`,
      });
    }

    if (rules.maxImages !== undefined && imageCount > rules.maxImages) {
      throw new AppError('MEDIA_RULES_VIOLATED', 422, {
        detail: `Category allows at most ${rules.maxImages} images (currently ${imageCount})`,
      });
    }

    if (rules.allowVideo === false && videoCount > 0) {
      throw new AppError('MEDIA_RULES_VIOLATED', 422, {
        detail: 'Category does not allow video media',
      });
    }

    if (rules.maxVideos !== undefined && videoCount > rules.maxVideos) {
      throw new AppError('MEDIA_RULES_VIOLATED', 422, {
        detail: `Category allows at most ${rules.maxVideos} videos (currently ${videoCount})`,
      });
    }

    if (rules.requireSizeChart && !hasSizeChart) {
      throw new AppError('MEDIA_RULES_VIOLATED', 422, {
        detail: 'Category requires a size chart image before activation',
      });
    }

    if (rules.maxVideoDurationS !== undefined) {
      const oversizedVideo = assets.find(
        (a) => a.kind === 'video' && a.durationS != null && a.durationS > rules.maxVideoDurationS!,
      );
      if (oversizedVideo) {
        throw new AppError('MEDIA_RULES_VIOLATED', 422, {
          detail: `Video duration (${oversizedVideo.durationS}s) exceeds category limit (${rules.maxVideoDurationS}s)`,
        });
      }
    }
  }
}

function assertPriceCoherent(priceMinor: number | null, currency: string | null): void {
  if (priceMinor !== null && !currency) {
    throw new AppError('VALIDATION_ERROR', 422, {
      detail: 'currency is required when basePriceMinor is set',
      fields: [{ field: 'currency', rule: 'required', message: 'errors.field_required' }],
    });
  }
}

function toDescriptionView(raw: unknown): ProductDescription | null {
  if (!raw || typeof raw !== 'object') return null;
  const result: Record<string, ProductDescriptionDoc> = {};
  for (const [locale, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === 'string') {
      result[locale] = plainTextToDoc(val);
    } else if (val && typeof val === 'object' && (val as { type?: unknown }).type === 'doc') {
      result[locale] = val as ProductDescriptionDoc;
    }
  }
  return typeof result['en'] !== 'undefined' ? (result as ProductDescription) : null;
}

function toView(row: ProductRow): Product {
  const spec = { ...((row.spec as Record<string, unknown>) ?? {}) };
  delete spec['_previousStatus'];

  return {
    id: row.id,
    categoryId: row.categoryId,
    brandId: row.brandId,
    title: row.titleI18n as Record<string, string>,
    description: toDescriptionView(row.descriptionI18n),
    slug: row.slug,
    status: row.status,
    basePriceMinor: row.basePriceMinor === null ? null : row.basePriceMinor.toString(),
    currency: row.currency,
    spec,
    proposedBySellerId: row.proposedBySellerId,
    lastReviewNote: row.lastReviewNote,
    taxCode: row.taxCode,
    kind: row.kind,
    archivedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
