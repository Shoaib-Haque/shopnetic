import { forwardRef, Inject, Injectable, Optional } from '@nestjs/common';
import { assertCan, Permission, type Actor } from '@shopnetic/auth';
import {
  createOfferRequestSchema,
  currencySchema,
  digitalReviewState,
  isValidDateYearRange,
  type ProductKind,
  updateOfferRequestSchema,
  type CreateOfferRequest,
  type ListedCampaignPrice,
  type ListOffersQuery,
  type Offer,
  type StockLevel,
  type UpdateOfferRequest,
} from '@shopnetic/contracts';
import { catchUpOfferPrice, loadListedCampaignPrices, recordOfferPrice } from '@shopnetic/db';
import type {
  Offer as OfferRow,
  Prisma,
  Stock as StockRow,
  Warehouse as WarehouseRow,
} from '@shopnetic/db';
import {
  DIGITAL_FILE_AVAILABLE,
  freeKeyCounts,
  refreshDigitalOfferStatus,
} from '@shopnetic/payments';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { AuditService } from '../audit/audit.service.js';
import { auditRecordFor } from '../audit/audit-record-for.js';
import { clampLimit } from '../common/pagination.js';
import {
  buildTokenSearch,
  rankedNextCursor,
  rankedOffsetFromCursor,
  tokenizeForSql,
} from '../common/text-search.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { BuyboxService } from './buybox.service.js';
import { writeInventoryOutbox } from './inventory-outbox.js';
import { ShadowDraftService } from '../catalog/services/shadow-draft.service.js';
import { SensitivityClassificationService } from '../catalog/services/sensitivity-classification.service.js';

type OfferWithRelations = OfferRow & {
  stocks: (StockRow & { warehouse: WarehouseRow })[];
};

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

@Injectable()
export class OfferService {
  private readonly record: ReturnType<typeof auditRecordFor>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly buybox: BuyboxService,
    @Optional()
    @Inject(forwardRef(() => ShadowDraftService))
    private readonly shadowDraftService?: ShadowDraftService,
    @Optional()
    private readonly classificationService?: SensitivityClassificationService,
  ) {
    this.record = auditRecordFor(this.audit, 'offer');
  }

  private async serializeAll(offers: readonly OfferWithRelations[]): Promise<Offer[]> {
    const campaigns = await this.campaignPrices(offers.map((o) => o.id));
    return Promise.all(offers.map((o) => this.serialize(o, campaigns)));
  }

  /** The same view as the buy box: units in open checkouts are not counted. */
  private campaignPrices(offerIds: readonly string[]): Promise<Map<string, ListedCampaignPrice>> {
    return loadListedCampaignPrices(this.prisma, { offerIds }, { countHeld: false });
  }

  private async serialize(
    offer: OfferWithRelations,
    campaigns?: ReadonlyMap<string, ListedCampaignPrice>,
  ): Promise<Offer> {
    const campaign = (campaigns ?? (await this.campaignPrices([offer.id]))).get(offer.id);
    const seller = await this.prisma.seller.findUnique({
      where: { id: offer.sellerId },
      include: { shop: true },
    });
    const variant = await this.prisma.variant.findUnique({
      where: { id: offer.variantId },
      include: { product: true },
    });
    const buybox = await this.prisma.buybox.findUnique({
      where: { variantId: offer.variantId },
    });

    const isProductLive = Boolean(
      variant &&
        !variant.deletedAt &&
        variant.status === 'active' &&
        variant.product &&
        !variant.product.deletedAt &&
        variant.product.status === 'active',
    );
    const productTitle = (variant?.product?.titleI18n as Record<string, string> | null) ?? null;

    const stocks: StockLevel[] = offer.stocks.map((s) => ({
      id: s.id,
      warehouseId: s.warehouseId,
      warehouseName: s.warehouse.name,
      onHand: s.onHand,
      reserved: s.reserved,
      available: Math.max(0, s.onHand - s.reserved),
      safetyStock: s.safetyStock,
      backorder: s.backorder,
      restockEta: s.restockEta ? s.restockEta.toISOString() : null,
      updatedAt: s.updatedAt.toISOString(),
    }));

    // plan/51 DG-T8: a digital offer has no stock rows; free keys are its stock, a file is always
    // available.
    const productKind = variant?.product.kind ?? 'physical';
    const digitalUnits =
      productKind === 'digital_key'
        ? ((await freeKeyCounts(this.prisma, [offer.id])).get(offer.id) ?? 0)
        : productKind === 'digital_file'
          ? DIGITAL_FILE_AVAILABLE
          : null;
    const totalOnHand = digitalUnits ?? stocks.reduce((sum, s) => sum + s.onHand, 0);
    const totalAvailable = digitalUnits ?? stocks.reduce((sum, s) => sum + s.available, 0);
    const isBuyboxWinner = buybox?.winningOfferId === offer.id;

    return {
      id: offer.id,
      sellerId: offer.sellerId,
      sellerName: seller?.shop?.displayName ?? seller?.legalName ?? 'Unknown Seller',
      shopSlug: seller?.shop?.slug ?? '',
      variantId: offer.variantId,
      skuCode: variant?.skuCode ?? '',
      priceMinor: offer.priceMinor.toString(),
      currency: currencySchema.parse(offer.currency),
      salePriceMinor: offer.salePriceMinor != null ? offer.salePriceMinor.toString() : null,
      saleStartsAt: offer.saleStartsAt ? offer.saleStartsAt.toISOString() : null,
      saleEndsAt: offer.saleEndsAt ? offer.saleEndsAt.toISOString() : null,
      compareAtMinor: offer.compareAtMinor != null ? offer.compareAtMinor.toString() : null,
      campaign: campaign
        ? {
            name: campaign.campaignName,
            priceMinor: campaign.priceMinor.toString(),
            soldOut: campaign.soldOut,
          }
        : null,
      condition: offer.condition,
      conditionNotes: offer.conditionNotes,
      handlingDays: offer.handlingDays,
      changedMindReturnable: offer.changedMindReturnable,
      status: offer.status,
      minQty: offer.minQty,
      maxQty: offer.maxQty,
      stocks,
      totalOnHand,
      totalAvailable,
      isBuyboxWinner,
      isProductLive,
      productTitle,
      productKind,
      digitalReview:
        !variant || variant.product.kind === 'physical'
          ? null
          : digitalReviewState({
              approvedAt: offer.digitalApprovedAt,
              reviewNote: offer.digitalReviewNote,
            }),
      digitalReviewNote: offer.digitalReviewNote,
      createdAt: offer.createdAt.toISOString(),
      updatedAt: offer.updatedAt.toISOString(),
      deletedAt: offer.deletedAt ? offer.deletedAt.toISOString() : null,
    };
  }

  async get(id: string): Promise<Offer> {
    const offer = await this.prisma.offer.findUnique({
      where: { id },
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
    });
    if (!offer || offer.deletedAt) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }
    return this.serialize(offer);
  }

  async list(
    query: Partial<ListOffersQuery> = {},
  ): Promise<{ items: Offer[]; total: number; nextCursor?: string }> {
    const limit = clampLimit(query.limit ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
    const where: Prisma.OfferWhereInput = {
      deletedAt: null,
      ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
    };

    if (query.variantId) {
      where.variantId = query.variantId;
    } else if (query.productId) {
      const variants = await this.prisma.variant.findMany({
        where: { productId: query.productId, deletedAt: null },
        select: { id: true },
      });
      if (variants.length === 0) {
        return { items: [], total: 0 };
      }
      where.variantId = { in: variants.map((v) => v.id) };
    }

    const isOffsetCursor = Boolean(query.cursor && /^\d+$/.test(query.cursor));
    const offset = isOffsetCursor ? rankedOffsetFromCursor(query.cursor) : 0;

    if (query.q) {
      const tokens = tokenizeForSql(query.q);
      if (tokens.length > 0) {
        const params: unknown[] = [];
        const primary = `lower(concat_ws(' ', coalesce(p.title_i18n->>'en', ''), coalesce(v.sku_code, ''), s.legal_name))`;
        const haystack = `lower(concat_ws(' ', coalesce(p.title_i18n->>'en', ''), coalesce(p.title_i18n::text, ''), coalesce(p.slug, ''), coalesce(v.sku_code, ''), coalesce(v.gtin, ''), s.legal_name, sh.display_name, sh.slug))`;
        const { whereSql, scoreSql } = buildTokenSearch(tokens, haystack, params, {
          primarySql: primary,
        });

        const offerWheres: string[] = [
          'o.deleted_at IS NULL',
          's.deleted_at IS NULL',
          `(${whereSql})`,
        ];

        if (query.status && query.status !== 'all') {
          params.push(query.status);
          offerWheres.push(`o.status = $${params.length}::inventory."OfferStatus"`);
        }
        if (query.variantId) {
          params.push(query.variantId);
          offerWheres.push(`o.variant_id = $${params.length}::uuid`);
        } else if (query.productId) {
          const variants = await this.prisma.variant.findMany({
            where: { productId: query.productId, deletedAt: null },
            select: { id: true },
          });
          if (variants.length === 0) {
            return { items: [], total: 0 };
          }
          const vIds = variants.map((v) => v.id);
          params.push(vIds);
          offerWheres.push(`o.variant_id = ANY($${params.length}::uuid[])`);
        }
        if (query.sellerId) {
          params.push(query.sellerId);
          offerWheres.push(`o.seller_id = $${params.length}::uuid`);
        }

        const whereClause = offerWheres.join(' AND ');

        const countRows = await this.prisma.$queryRawUnsafe<{ count: string | bigint }[]>(
          `
          SELECT COUNT(*)::bigint AS count
          FROM inventory.offer o
          JOIN seller.seller s ON s.id = o.seller_id
          LEFT JOIN seller.shop sh ON sh.seller_id = s.id AND sh.deleted_at IS NULL
          LEFT JOIN catalog.variant v ON v.id = o.variant_id
          LEFT JOIN catalog.product p ON p.id = v.product_id
          WHERE ${whereClause}
          `,
          ...params,
        );
        const total = Number(countRows[0]?.count ?? 0);
        if (total === 0) {
          return { items: [], total: 0 };
        }

        params.push(limit);
        const limitParamIndex = params.length;
        params.push(offset);
        const offsetParamIndex = params.length;

        const pageIdRows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(
          `
          SELECT o.id
          FROM inventory.offer o
          JOIN seller.seller s ON s.id = o.seller_id
          LEFT JOIN seller.shop sh ON sh.seller_id = s.id AND sh.deleted_at IS NULL
          LEFT JOIN catalog.variant v ON v.id = o.variant_id
          LEFT JOIN catalog.product p ON p.id = v.product_id
          WHERE ${whereClause}
          ORDER BY ${scoreSql} DESC, o.price_minor ASC, o.id ASC
          LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}
          `,
          ...params,
        );

        const pageIds = pageIdRows.map((r) => r.id);
        if (pageIds.length === 0) {
          return { items: [], total };
        }

        const hydratedOffers = (await this.prisma.offer.findMany({
          where: { id: { in: pageIds } },
          include: {
            stocks: {
              include: { warehouse: true },
            },
          },
        })) as OfferWithRelations[];

        const byId = new Map(hydratedOffers.map((o) => [o.id, o]));
        const orderedOffers = pageIds.flatMap((id) => {
          const o = byId.get(id);
          return o ? [o] : [];
        });

        const nextCursor = rankedNextCursor(total - offset, limit, offset);
        const serialized = await this.serializeAll(orderedOffers);
        return {
          items: serialized,
          total,
          ...(nextCursor ? { nextCursor } : {}),
        };
      }
    }

    const total = await this.prisma.offer.count({ where });

    const findArgs: Prisma.OfferFindManyArgs & {
      include: { stocks: { include: { warehouse: true } } };
    } = {
      where,
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
      take: limit + 1,
      orderBy: [{ priceMinor: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    };
    if (offset > 0) {
      findArgs.skip = offset;
    } else if (query.cursor && !isOffsetCursor) {
      findArgs.cursor = { id: query.cursor };
      findArgs.skip = 1;
    }

    const offers = (await this.prisma.offer.findMany(findArgs)) as OfferWithRelations[];

    const hasMore = offers.length > limit;
    const items = hasMore ? offers.slice(0, limit) : offers;
    const nextCursor = hasMore ? rankedNextCursor(offers.length, limit, offset) : undefined;

    const serialized = await this.serializeAll(items);
    return {
      items: serialized,
      total,
      ...(nextCursor ? { nextCursor } : {}),
    };
  }

  async getVariantOfferCounts(productId: string): Promise<Record<string, number>> {
    const variants = await this.prisma.variant.findMany({
      where: { productId, deletedAt: null },
      select: { id: true },
    });
    if (variants.length === 0) return {};

    const variantIds = variants.map((v) => v.id);
    const grouped = await this.prisma.offer.groupBy({
      by: ['variantId'],
      where: {
        variantId: { in: variantIds },
        status: 'active',
        deletedAt: null,
      },
      _count: { id: true },
    });

    const counts: Record<string, number> = {};
    for (const vId of variantIds) {
      counts[vId] = 0;
    }
    for (const g of grouped) {
      counts[g.variantId] = g._count.id;
    }
    return counts;
  }

  async listByVariant(variantId: string): Promise<Offer[]> {
    const rawOffers = await this.prisma.offer.findMany({
      where: {
        variantId,
        status: 'active',
        deletedAt: null,
      },
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
      orderBy: [{ priceMinor: 'asc' }],
    });

    const sellerIds = [...new Set(rawOffers.map((o) => o.sellerId))];
    const approvedSellers =
      sellerIds.length > 0
        ? await this.prisma.seller.findMany({
            where: { id: { in: sellerIds }, status: 'approved', deletedAt: null },
            select: { id: true },
          })
        : [];
    const approvedSellerIds = new Set(approvedSellers.map((s) => s.id));
    const offers = rawOffers.filter((o) => approvedSellerIds.has(o.sellerId));
    return Promise.all(offers.map((o) => this.serialize(o)));
  }

  async listByProduct(productId: string): Promise<Offer[]> {
    const variants = await this.prisma.variant.findMany({
      where: { productId, deletedAt: null },
      select: { id: true },
    });
    if (variants.length === 0) return [];

    const variantIds = variants.map((v) => v.id);
    const rawOffers = await this.prisma.offer.findMany({
      where: {
        variantId: { in: variantIds },
        status: 'active',
        deletedAt: null,
      },
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
      orderBy: [{ priceMinor: 'asc' }, { createdAt: 'asc' }],
    });

    const sellerIds = [...new Set(rawOffers.map((o) => o.sellerId))];
    const approvedSellers =
      sellerIds.length > 0
        ? await this.prisma.seller.findMany({
            where: { id: { in: sellerIds }, status: 'approved', deletedAt: null },
            select: { id: true },
          })
        : [];
    const approvedSellerIds = new Set(approvedSellers.map((s) => s.id));
    const offers = rawOffers.filter((o) => approvedSellerIds.has(o.sellerId));
    return Promise.all(offers.map((o) => this.serialize(o)));
  }

  async create(
    sellerId: string,
    raw: CreateOfferRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<Offer> {
    assertCan(actor, Permission.OFFER_MANAGE, { sellerId });
    const data = createOfferRequestSchema.parse(raw);

    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
    });
    if (!seller || seller.deletedAt) {
      throw new AppError('SELLER_NOT_FOUND', 404, { detail: `seller ${sellerId} not found` });
    }
    if (seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: `seller ${sellerId} is not approved (status: ${seller.status})`,
      });
    }

    const kind = await this.assertVariantAndProductLive(data.variantId);
    const digital = kind !== 'physical';
    if (digital) {
      // plan/51 DG-D4, DG-T28: only an allowed seller; no stock; staff review first.
      if (seller.digitalAllowedAt === null) {
        throw new AppError('DIGITAL_NOT_ALLOWED', 403, {
          detail: 'this seller may not sell digital goods',
        });
      }
      if (data.initialStock > 0 || data.warehouseId) {
        throw new AppError('DIGITAL_NO_STOCK', 422, { detail: 'a digital offer has no stock' });
      }
    }

    const existing = await this.prisma.offer.findFirst({
      where: { sellerId, variantId: data.variantId, deletedAt: null },
    });
    if (existing) {
      throw new AppError('OFFER_ALREADY_EXISTS', 409, {
        detail: `active offer already exists for seller ${sellerId} and variant ${data.variantId}`,
      });
    }

    const priceMinor = BigInt(data.priceMinor);
    if (priceMinor <= 0n) {
      throw new AppError('OFFER_PRICE_INVALID', 422, { detail: 'price must be positive' });
    }

    const salePriceMinor = data.salePriceMinor ? BigInt(data.salePriceMinor) : null;
    if (salePriceMinor !== null && salePriceMinor >= priceMinor) {
      throw new AppError('OFFER_SALE_PRICE_INVALID', 422, {
        detail: 'sale price must be less than list price',
      });
    }

    if (data.saleStartsAt) {
      if (!isValidDateYearRange(data.saleStartsAt)) {
        throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
          detail: 'invalid sale start date',
        });
      }
    }
    if (data.saleEndsAt) {
      if (!isValidDateYearRange(data.saleEndsAt)) {
        throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
          detail: 'invalid sale end date',
        });
      }
    }

    if (data.saleStartsAt && data.saleEndsAt) {
      if (new Date(data.saleEndsAt) <= new Date(data.saleStartsAt)) {
        throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
          detail: 'sale end date must be after sale start date',
        });
      }
    }

    if (data.maxQty !== undefined && data.maxQty !== null) {
      if (data.maxQty < data.minQty) {
        throw new AppError('OFFER_ORDER_LIMITS_INVALID', 422, {
          detail: 'max order quantity must be greater than or equal to minimum order quantity',
        });
      }
    }

    if (data.initialStock > 0) {
      if (!data.warehouseId) {
        throw new AppError('OFFER_WAREHOUSE_REQUIRED', 422, {
          detail: 'warehouseId is required when initial stock is greater than 0',
        });
      }
      const warehouse = await this.prisma.warehouse.findFirst({
        where: { id: data.warehouseId, sellerId, deletedAt: null },
      });
      if (!warehouse) {
        throw new AppError('WAREHOUSE_NOT_FOUND', 404, {
          detail: `warehouse ${data.warehouseId} not found for seller ${sellerId}`,
        });
      }
    }

    const compareAtMinor = data.compareAtMinor ? BigInt(data.compareAtMinor) : null;

    const created = await this.prisma.$transaction(async (tx) => {
      const initialStatus = digital
        ? 'under_review'
        : (data.status ?? (data.initialStock > 0 && data.warehouseId ? 'active' : 'out_of_stock'));

      const offer = await tx.offer.create({
        data: {
          sellerId,
          variantId: data.variantId,
          priceMinor,
          currency: data.currency,
          salePriceMinor,
          saleStartsAt: data.saleStartsAt ? new Date(data.saleStartsAt) : null,
          saleEndsAt: data.saleEndsAt ? new Date(data.saleEndsAt) : null,
          compareAtMinor,
          condition: data.condition,
          conditionNotes: data.conditionNotes ?? null,
          handlingDays: digital ? 0 : data.handlingDays,
          changedMindReturnable: digital ? false : data.changedMindReturnable,
          status: initialStatus,
          minQty: data.minQty,
          maxQty: data.maxQty ?? null,
        },
      });

      if (data.initialStock > 0 && data.warehouseId) {
        await tx.stock.create({
          data: {
            offerId: offer.id,
            warehouseId: data.warehouseId,
            onHand: data.initialStock,
          },
        });
      }

      await recordOfferPrice(tx, offer.id);
      await this.buybox.recalculate(data.variantId, tx);

      await writeInventoryOutbox(tx, 'offer', 'offer.created', offer.id, {
        offerId: offer.id,
        sellerId,
        variantId: data.variantId,
        priceMinor: data.priceMinor,
        currency: data.currency,
      });

      return tx.offer.findUniqueOrThrow({
        where: { id: offer.id },
        include: {
          stocks: {
            include: { warehouse: true },
          },
        },
      });
    });

    await this.record(actor, 'offer.create', created.id, meta, {
      after: created,
    });

    return this.serialize(created);
  }

  /**
   * plan/51 DG-T28: a digital offer's status follows its review and what it can sell. The seller
   * may only pause it; any other status asks for the status to be worked out again.
   */
  async update(
    id: string,
    raw: UpdateOfferRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<Offer> {
    if (raw.status === undefined) return this.updateOffer(id, raw, actor, meta);
    const row = await this.prisma.offer.findUnique({
      where: { id },
      select: { variantId: true },
    });
    const kind = row ? await this.productKindOf(row.variantId) : 'physical';
    if (kind === 'physical') return this.updateOffer(id, raw, actor, meta);
    const status = raw.status === 'paused' ? 'paused' : 'out_of_stock';
    await this.updateOffer(id, { ...raw, status }, actor, meta);
    await this.prisma.$transaction((tx) => refreshDigitalOfferStatus(tx, id));
    return this.get(id);
  }

  private async productKindOf(variantId: string): Promise<ProductKind> {
    const variant = await this.prisma.variant.findUnique({
      where: { id: variantId },
      select: { product: { select: { kind: true } } },
    });
    return variant?.product.kind ?? 'physical';
  }

  private async updateOffer(
    id: string,
    raw: UpdateOfferRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<Offer> {
    const data = updateOfferRequestSchema.parse(raw);
    const existing = await this.prisma.offer.findUnique({
      where: { id },
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
    });
    if (!existing || existing.deletedAt) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }
    await this.assertVariantAndProductLive(existing.variantId);

    assertCan(actor, Permission.OFFER_MANAGE, { sellerId: existing.sellerId });

    if (data.expectedUpdatedAt !== undefined) {
      if (data.expectedUpdatedAt !== existing.updatedAt.toISOString()) {
        throw new AppError('CONFLICT', 409, {
          detail: 'the offer has been modified by another request; reload and retry',
        });
      }
    }

    const effectivePriceMinor = data.priceMinor ? BigInt(data.priceMinor) : existing.priceMinor;
    if (data.priceMinor && effectivePriceMinor <= 0n) {
      throw new AppError('OFFER_PRICE_INVALID', 422, { detail: 'price must be positive' });
    }

    const effectiveSalePriceMinor =
      data.salePriceMinor !== undefined
        ? data.salePriceMinor
          ? BigInt(data.salePriceMinor)
          : null
        : existing.salePriceMinor;

    if (effectiveSalePriceMinor !== null && effectiveSalePriceMinor >= effectivePriceMinor) {
      throw new AppError('OFFER_SALE_PRICE_INVALID', 422, {
        detail: 'sale price must be less than list price',
      });
    }

    if (data.saleStartsAt) {
      if (!isValidDateYearRange(data.saleStartsAt)) {
        throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
          detail: 'invalid sale start date',
        });
      }
    }
    if (data.saleEndsAt) {
      if (!isValidDateYearRange(data.saleEndsAt)) {
        throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
          detail: 'invalid sale end date',
        });
      }
    }

    const effectiveStartsAt =
      data.saleStartsAt !== undefined
        ? data.saleStartsAt
          ? new Date(data.saleStartsAt)
          : null
        : existing.saleStartsAt;
    const effectiveEndsAt =
      data.saleEndsAt !== undefined
        ? data.saleEndsAt
          ? new Date(data.saleEndsAt)
          : null
        : existing.saleEndsAt;

    if (effectiveStartsAt && effectiveEndsAt && effectiveEndsAt <= effectiveStartsAt) {
      throw new AppError('OFFER_SALE_DATES_INVALID', 422, {
        detail: 'sale end date must be after sale start date',
      });
    }

    const effectiveMinQty = data.minQty !== undefined ? data.minQty : existing.minQty;
    const effectiveMaxQty = data.maxQty !== undefined ? data.maxQty : existing.maxQty;

    if (effectiveMaxQty !== null && effectiveMaxQty < effectiveMinQty) {
      throw new AppError('OFFER_ORDER_LIMITS_INVALID', 422, {
        detail: 'max order quantity must be greater than or equal to minimum order quantity',
      });
    }

    if (this.classificationService && this.shadowDraftService) {
      const classification = this.classificationService.classifyOfferUpdate(
        {
          priceMinor: existing.priceMinor,
          currency: existing.currency,
          condition: existing.condition,
          conditionNotes: existing.conditionNotes,
          salePriceMinor: existing.salePriceMinor,
          saleStartsAt: existing.saleStartsAt,
          saleEndsAt: existing.saleEndsAt,
          compareAtMinor: existing.compareAtMinor,
          handlingDays: existing.handlingDays,
          minQty: existing.minQty,
          maxQty: existing.maxQty,
        },
        {
          ...(data.priceMinor !== undefined ? { priceMinor: Number(data.priceMinor) } : {}),
          ...(data.currency !== undefined ? { currency: data.currency } : {}),
          ...(data.condition !== undefined ? { condition: data.condition } : {}),
          ...(data.conditionNotes !== undefined ? { conditionNotes: data.conditionNotes } : {}),
          ...(data.salePriceMinor !== undefined
            ? { salePriceMinor: data.salePriceMinor ? Number(data.salePriceMinor) : null }
            : {}),
          ...(data.saleStartsAt !== undefined ? { saleStartsAt: data.saleStartsAt } : {}),
          ...(data.saleEndsAt !== undefined ? { saleEndsAt: data.saleEndsAt } : {}),
          ...(data.compareAtMinor !== undefined
            ? { compareAtMinor: data.compareAtMinor ? Number(data.compareAtMinor) : null }
            : {}),
          ...(data.handlingDays !== undefined ? { handlingDays: data.handlingDays } : {}),
          ...(data.minQty !== undefined ? { minQty: data.minQty } : {}),
          ...(data.maxQty !== undefined ? { maxQty: data.maxQty } : {}),
        },
      );

      if (classification.requiresReview) {
        const variant = await this.prisma.variant.findUnique({
          where: { id: existing.variantId },
          select: { productId: true },
        });
        if (!variant) {
          throw new AppError('OFFER_VARIANT_INVALID', 422, {
            detail: `variant ${existing.variantId} not found`,
          });
        }

        const tier3Changes: Record<string, unknown> = {};
        for (const change of classification.changes.filter((c) => c.tier === 3)) {
          tier3Changes[change.field] = change.proposedValue;
        }

        const liveData: Prisma.OfferUpdateInput = {};
        if (
          classification.tier2Fields.includes('conditionNotes') &&
          data.conditionNotes !== undefined
        ) {
          liveData.conditionNotes = data.conditionNotes;
        }
        if (classification.tier1Fields.includes('priceMinor') && data.priceMinor !== undefined) {
          liveData.priceMinor = BigInt(data.priceMinor);
        }
        if (data.salePriceMinor !== undefined) {
          liveData.salePriceMinor = data.salePriceMinor ? BigInt(data.salePriceMinor) : null;
        }
        if (data.saleStartsAt !== undefined) {
          liveData.saleStartsAt = data.saleStartsAt ? new Date(data.saleStartsAt) : null;
        }
        if (data.saleEndsAt !== undefined) {
          liveData.saleEndsAt = data.saleEndsAt ? new Date(data.saleEndsAt) : null;
        }
        if (data.compareAtMinor !== undefined) {
          liveData.compareAtMinor = data.compareAtMinor ? BigInt(data.compareAtMinor) : null;
        }
        if (data.handlingDays !== undefined) {
          liveData.handlingDays = data.handlingDays;
        }
        if (data.changedMindReturnable !== undefined) {
          liveData.changedMindReturnable = data.changedMindReturnable;
        }
        if (data.status !== undefined) {
          liveData.status = data.status;
        }
        if (data.minQty !== undefined) {
          liveData.minQty = data.minQty;
        }
        if (data.maxQty !== undefined) {
          liveData.maxQty = data.maxQty;
        }

        let liveOffer = existing;
        if (Object.keys(liveData).length > 0) {
          liveOffer = await this.prisma.$transaction(async (tx) => {
            await catchUpOfferPrice(tx, id);
            const off = await tx.offer.update({
              where: { id },
              data: liveData,
              include: { stocks: { include: { warehouse: true } } },
            });
            await recordOfferPrice(tx, id);
            await this.buybox.recalculate(existing.variantId, tx);
            await writeInventoryOutbox(tx, 'offer', 'offer.updated', off.id, {
              offerId: off.id,
              sellerId: existing.sellerId,
              variantId: existing.variantId,
              priceChanged:
                off.priceMinor !== existing.priceMinor ||
                off.salePriceMinor !== existing.salePriceMinor,
              statusChanged: off.status !== existing.status,
            });
            return off;
          });
        }

        const tier3BaseValues: Record<string, unknown> = {};
        for (const change of classification.changes.filter((c) => c.tier === 3)) {
          tier3BaseValues[change.field] = change.currentValue;
        }

        const shadowDraft = await this.shadowDraftService.upsertShadowDraft(
          {
            ownerType: 'offer',
            ownerId: id,
            productId: variant.productId,
            proposedChanges: tier3Changes,
            changedFields: Object.keys(tier3Changes),
            actor,
            baseValues: tier3BaseValues,
          },
          meta,
        );

        await this.record(actor, 'offer.update_queued_for_review', id, meta, {
          before: existing,
          after: {
            liveUpdated: liveData,
            shadowDraftId: shadowDraft.id,
            queuedChanges: tier3Changes,
          },
        });

        const serialized = await this.serialize(liveOffer);
        return {
          ...serialized,
          shadowDraft,
        };
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await catchUpOfferPrice(tx, id);
      const offer = await tx.offer.update({
        where: { id },
        data: {
          ...(data.priceMinor ? { priceMinor: BigInt(data.priceMinor) } : {}),
          ...(data.currency ? { currency: data.currency } : {}),
          ...(data.salePriceMinor !== undefined
            ? { salePriceMinor: data.salePriceMinor ? BigInt(data.salePriceMinor) : null }
            : {}),
          ...(data.saleStartsAt !== undefined
            ? { saleStartsAt: data.saleStartsAt ? new Date(data.saleStartsAt) : null }
            : {}),
          ...(data.saleEndsAt !== undefined
            ? { saleEndsAt: data.saleEndsAt ? new Date(data.saleEndsAt) : null }
            : {}),
          ...(data.compareAtMinor !== undefined
            ? { compareAtMinor: data.compareAtMinor ? BigInt(data.compareAtMinor) : null }
            : {}),
          ...(data.condition ? { condition: data.condition } : {}),
          ...(data.conditionNotes !== undefined ? { conditionNotes: data.conditionNotes } : {}),
          ...(data.handlingDays !== undefined ? { handlingDays: data.handlingDays } : {}),
          ...(data.changedMindReturnable !== undefined
            ? { changedMindReturnable: data.changedMindReturnable }
            : {}),
          ...(data.status ? { status: data.status } : {}),
          ...(data.minQty !== undefined ? { minQty: data.minQty } : {}),
          ...(data.maxQty !== undefined ? { maxQty: data.maxQty } : {}),
        },
        include: {
          stocks: {
            include: { warehouse: true },
          },
        },
      });

      await recordOfferPrice(tx, id);
      await this.buybox.recalculate(existing.variantId, tx);

      await writeInventoryOutbox(tx, 'offer', 'offer.updated', offer.id, {
        offerId: offer.id,
        sellerId: existing.sellerId,
        variantId: existing.variantId,
        priceChanged:
          offer.priceMinor !== existing.priceMinor ||
          offer.salePriceMinor !== existing.salePriceMinor,
        statusChanged: offer.status !== existing.status,
      });

      return offer;
    });

    await this.record(actor, 'offer.update', updated.id, meta, {
      before: existing,
      after: updated,
    });

    return this.serialize(updated);
  }

  async remove(id: string, actor: Actor, meta: RequestMeta): Promise<void> {
    const existing = await this.prisma.offer.findUnique({
      where: { id },
    });
    if (!existing || existing.deletedAt) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }
    await this.assertVariantAndProductLive(existing.variantId);

    assertCan(actor, Permission.OFFER_MANAGE, { sellerId: existing.sellerId });

    const updated = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.offer.update({
        where: { id },
        data: { deletedAt: new Date() },
      });

      await this.buybox.recalculate(existing.variantId, tx);

      await writeInventoryOutbox(tx, 'offer', 'offer.deleted', offer.id, {
        offerId: offer.id,
        sellerId: existing.sellerId,
        variantId: existing.variantId,
      });

      return offer;
    });

    await this.record(actor, 'offer.delete', updated.id, meta, {
      before: existing,
      after: updated,
    });
  }

  async restore(id: string, actor: Actor, meta: RequestMeta): Promise<Offer> {
    const existing = await this.prisma.offer.findUnique({
      where: { id },
      include: {
        stocks: {
          include: { warehouse: true },
        },
      },
    });
    if (!existing) {
      throw new AppError('OFFER_NOT_FOUND', 404, { detail: `offer ${id} not found` });
    }
    if (!existing.deletedAt) {
      return this.serialize(existing);
    }
    await this.assertVariantAndProductLive(existing.variantId);

    assertCan(actor, Permission.OFFER_MANAGE, { sellerId: existing.sellerId });

    const activeExists = await this.prisma.offer.findFirst({
      where: { sellerId: existing.sellerId, variantId: existing.variantId, deletedAt: null },
    });
    if (activeExists) {
      throw new AppError('OFFER_ALREADY_EXISTS', 409, {
        detail: `cannot restore offer: active offer already exists for seller and variant`,
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.offer.update({
        where: { id },
        data: { deletedAt: null },
        include: {
          stocks: {
            include: { warehouse: true },
          },
        },
      });

      await this.buybox.recalculate(existing.variantId, tx);

      await writeInventoryOutbox(tx, 'offer', 'offer.restored', offer.id, {
        offerId: offer.id,
        sellerId: existing.sellerId,
        variantId: existing.variantId,
      });

      return offer;
    });

    await this.record(actor, 'offer.restore', updated.id, meta, {
      before: existing,
      after: updated,
    });

    return this.serialize(updated);
  }

  private async assertVariantAndProductLive(variantId: string): Promise<ProductKind> {
    const variant = await this.prisma.variant.findUnique({
      where: { id: variantId },
      include: { product: true },
    });
    if (!variant || variant.deletedAt || variant.status !== 'active') {
      throw new AppError('OFFER_VARIANT_INVALID', 422, {
        detail: `variant ${variantId} is invalid or inactive`,
      });
    }
    if (variant.product.deletedAt || variant.product.status === 'archived') {
      throw new AppError('PRODUCT_PARENT_ARCHIVED', 409, {
        detail: 'cannot modify offer on an archived product',
      });
    }
    if (variant.product.status === 'pending') {
      throw new AppError('PRODUCT_IN_REVIEW', 409, {
        detail: 'cannot modify offer on a pending product',
      });
    }
    return variant.product.kind;
  }
}
