import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { recalculateSellerRatings, sellerIdForOrderLine } from '@shopnetic/payments';
import {
  MAX_REVIEW_MEDIA,
  createReviewInputSchema,
  isAnonymizedEmail,
  moderateReviewInputSchema,
  reviewFitVoteSchema,
  reviewSortSchema,
  reviewStatusSchema,
  reviewVoteInputSchema,
  updateReviewInputSchema,
  type CreateReviewInput,
  type ModerateReviewInput,
  type ProductReviewsResponse,
  type RatingDistribution,
  type ReviewEligibility,
  type ReviewFitVote,
  type ReviewItemDto,
  type ReviewMediaDto,
  type ReviewSort,
  type ReviewStatus,
  type UpdateReviewInput,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { ARRIVED_LINE } from '../orders/arrived.js';
import { loadSizeCharts } from '../catalog/size-chart-lookup.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SearchIndexQueueService } from '../queue/search-index-queue.service.js';
import { StorageService } from '../storage/storage.service.js';
import { afterCursor } from './after-cursor.js';
import { localizedTitle, maskEmail } from './author-label.js';
import { screenUserText } from '../common/text-screening.js';
import { throwZodValidation } from './validation-helper.js';

export interface AdminReviewItem {
  id: string;
  productId: string;
  productTitle: string;
  productDeleted: boolean;
  productSlug: string;
  accountId: string;
  authorLabel: string;
  authorDeleted: boolean;
  rating: number;
  title: string;
  body: string;
  status: ReviewStatus;
  flagReason: string | null;
  moderationNote: string | null;
  media: ReviewMediaDto[];
  createdAt: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly searchIndexQueue: SearchIndexQueueService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private publicUrlForKey(storageKey: string): string {
    const base = this.env.STORAGE_PUBLIC_BASE_URL.replace(/\/$/, '');
    return `${base}/${storageKey}`;
  }

  /** Photos must be the buyer's own uploads from `createUploadUrl` and must exist. */
  private async assertOwnMedia(accountId: string, keys: readonly string[]): Promise<void> {
    const prefix = `reviews/${accountId}/`;
    for (const key of keys) {
      if (!key.startsWith(prefix) || key.includes('..') || !(await this.storage.fileExists(key))) {
        throw AppError.validation(
          [{ field: 'mediaKeys', rule: 'custom', message: 'errors.field.invalid' }],
          'Unknown review photo',
        );
      }
    }
  }

  private mapMedia(
    rows: Array<{
      id: string;
      mediaType: 'image' | 'video';
      storageKey: string;
      thumbnailKey: string | null;
      sortOrder: number;
    }>,
  ): ReviewMediaDto[] {
    return rows
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((m) => ({
        id: m.id,
        mediaType: m.mediaType,
        storageKey: m.storageKey,
        thumbnailKey: m.thumbnailKey,
        url: this.publicUrlForKey(m.storageKey),
        thumbnailUrl: m.thumbnailKey ? this.publicUrlForKey(m.thumbnailKey) : null,
        sortOrder: m.sortOrder,
      }));
  }

  private mapReviewRow(
    row: {
      id: string;
      productId: string;
      variantId: string | null;
      accountId: string;
      isVerifiedPurchase: boolean;
      rating: number;
      title: string;
      body: string;
      helpfulCount: number;
      unhelpfulCount: number;
      status: ReviewStatus;
      sellerResponse: string | null;
      sellerRespondedAt: Date | null;
      editedAt: Date | null;
      createdAt: Date;
      fitVote: string | null;
      media: Array<{
        id: string;
        mediaType: 'image' | 'video';
        storageKey: string;
        thumbnailKey: string | null;
        sortOrder: number;
      }>;
    },
    authorEmail: string | null | undefined,
    viewerVote: 'helpful' | 'unhelpful' | null,
  ): ReviewItemDto {
    return {
      id: row.id,
      productId: row.productId,
      variantId: row.variantId,
      authorLabel: maskEmail(authorEmail, 'Verified Buyer'),
      isVerifiedPurchase: row.isVerifiedPurchase,
      rating: row.rating,
      title: row.title,
      body: row.body,
      helpfulCount: row.helpfulCount,
      unhelpfulCount: row.unhelpfulCount,
      viewerVote,
      status: row.status,
      sellerResponse: row.sellerResponse,
      sellerRespondedAt: row.sellerRespondedAt?.toISOString() ?? null,
      media: this.mapMedia(row.media),
      editedAt: row.editedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      fitVote: reviewFitVoteSchema.safeParse(row.fitVote).data ?? null,
    };
  }

  async recalculateProductRating(
    tx: Prisma.TransactionClient,
    productId: string,
    eventType: string,
  ): Promise<{ ratingAvg: number; ratingCount: number }> {
    // Serialises recalculations of one product, so two reviews written at once both count.
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "catalog"."product" WHERE "id" = ${productId}::uuid FOR UPDATE`,
    );
    const agg = await tx.productReview.aggregate({
      where: { productId, status: 'published' },
      _avg: { rating: true },
      _count: { rating: true },
    });
    const ratingCount = agg._count.rating;
    const rawAvg = agg._avg.rating ?? 0;
    const ratingAvg = ratingCount > 0 ? Math.round(rawAvg * 100) / 100 : 0;

    await tx.product.update({
      where: { id: productId },
      data: {
        ratingAvg: new Prisma.Decimal(ratingAvg.toFixed(2)),
        ratingCount,
      },
    });

    await tx.reviewOutbox.create({
      data: {
        aggregateType: 'product',
        aggregateId: productId,
        eventType,
        payload: {
          productId,
          ratingAvg,
          ratingCount,
        },
      },
    });

    return { ratingAvg, ratingCount };
  }

  /** plan/43 BM-D6: the seller rating follows its verified reviews (no-op without an order line). */
  async recalculateSellerRatingForLine(
    tx: Prisma.TransactionClient,
    orderLineId: string | null,
  ): Promise<void> {
    const sellerId = await sellerIdForOrderLine(tx, orderLineId);
    if (sellerId) await recalculateSellerRatings(tx, sellerId);
  }

  private enqueueSearchSync(productId: string, sourceEvent: string): void {
    void this.searchIndexQueue
      .enqueue({
        action: 'upsert',
        productId,
        sourceEvent,
        timestamp: new Date().toISOString(),
      })
      .catch(() => {
        // Non-blocking: search-indexer can also reconcile asynchronously.
      });
  }

  async listProductReviews(
    productId: string,
    params: { sort?: string; rating?: string; cursor?: string; limit?: string },
    viewerAccountId?: string,
  ): Promise<ProductReviewsResponse> {
    const sortParsed = reviewSortSchema.safeParse(params.sort ?? 'helpful');
    const sort: ReviewSort = sortParsed.success ? sortParsed.data : 'helpful';
    const ratingFilter =
      params.rating && /^[1-5]$/.test(params.rating) ? Number(params.rating) : undefined;
    const take = Math.min(Math.max(Number(params.limit ?? 10) || 10, 1), 50);

    const [product, grouped, rows] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: productId },
        select: { id: true, ratingAvg: true, ratingCount: true },
      }),
      this.prisma.productReview.groupBy({
        by: ['rating'],
        where: { productId, status: 'published' },
        _count: { rating: true },
      }),
      this.prisma.productReview.findMany({
        where: {
          productId,
          status: 'published',
          ...(ratingFilter ? { rating: ratingFilter } : {}),
        },
        include: { media: { orderBy: { sortOrder: 'asc' } } },
        orderBy:
          sort === 'helpful'
            ? [{ helpfulCount: 'desc' }, { createdAt: 'desc' }]
            : sort === 'rating_high'
              ? [{ rating: 'desc' }, { createdAt: 'desc' }]
              : sort === 'rating_low'
                ? [{ rating: 'asc' }, { createdAt: 'desc' }]
                : [{ createdAt: 'desc' }],
        take: take + 1,
        ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
      }),
    ]);

    if (!product) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    }

    const distribution: RatingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const g of grouped) {
      if (g.rating === 1) distribution[1] = g._count.rating;
      else if (g.rating === 2) distribution[2] = g._count.rating;
      else if (g.rating === 3) distribution[3] = g._count.rating;
      else if (g.rating === 4) distribution[4] = g._count.rating;
      else if (g.rating === 5) distribution[5] = g._count.rating;
    }

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const accountIds = [...new Set(pageRows.map((r) => r.accountId))];
    const reviewIds = pageRows.map((r) => r.id);

    const [accounts, votes] = await Promise.all([
      accountIds.length > 0
        ? this.prisma.account.findMany({
            where: { id: { in: accountIds } },
            select: { id: true, email: true },
          })
        : Promise.resolve([]),
      viewerAccountId && reviewIds.length > 0
        ? this.prisma.reviewVote.findMany({
            where: { accountId: viewerAccountId, reviewId: { in: reviewIds } },
            select: { reviewId: true, helpful: true },
          })
        : Promise.resolve([]),
    ]);

    const emailMap = new Map(accounts.map((a) => [a.id, a.email]));
    const voteMap = new Map(
      votes.map((v) => [v.reviewId, v.helpful ? ('helpful' as const) : ('unhelpful' as const)]),
    );

    return {
      summary: {
        ratingAvg: Number(product.ratingAvg ?? 0),
        ratingCount: product.ratingCount ?? 0,
        distribution,
      },
      items: pageRows.map((row) =>
        this.mapReviewRow(row, emailMap.get(row.accountId), voteMap.get(row.id) ?? null),
      ),
      nextCursor,
    };
  }

  async getEligibility(accountId: string, productId: string): Promise<ReviewEligibility> {
    const [deliveredLine, existing, account, asksFit] = await Promise.all([
      this.prisma.orderLine.findFirst({
        where: {
          productId,
          subOrder: { order: { accountId } },
          ...ARRIVED_LINE,
        },
        orderBy: { createdAt: 'desc' },
        select: { id: true, variantId: true },
      }),
      this.prisma.productReview.findUnique({
        where: { productId_accountId: { productId, accountId } },
        include: { media: { orderBy: { sortOrder: 'asc' } } },
      }),
      this.prisma.account.findUnique({
        where: { id: accountId },
        select: { email: true },
      }),
      this.hasSizeTable(productId),
    ]);

    return {
      eligible: Boolean(deliveredLine),
      orderLineId: deliveredLine?.id ?? null,
      variantId: deliveredLine?.variantId ?? null,
      existingReview: existing ? this.mapReviewRow(existing, account?.email, null) : null,
      asksFit,
    };
  }

  /** plan/54 SR-D16: buyers are asked how it fits only where there is a size table. */
  private async hasSizeTable(productId: string): Promise<boolean> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { categoryId: true, brandId: true },
    });
    return product !== null && (await loadSizeCharts(this.prisma, product)).length > 0;
  }

  /** What to save: nothing when the question does not belong to this product, or was not answered. */
  private async fitVoteData(
    productId: string,
    vote: ReviewFitVote | null | undefined,
  ): Promise<{ fitVote?: ReviewFitVote | null }> {
    if (vote === undefined) return {};
    if (vote === null) return { fitVote: null };
    return (await this.hasSizeTable(productId)) ? { fitVote: vote } : {};
  }

  async createUploadUrl(
    accountId: string,
    fileName: string,
    contentType: string,
    purpose: 'review' | 'return' = 'review',
  ) {
    if (!ALLOWED_IMAGE_TYPES.has(contentType)) {
      throw AppError.validation(
        [{ field: 'contentType', rule: 'custom', message: 'errors.field.invalid_type' }],
        'Only JPEG, PNG, and WebP review photos are supported',
      );
    }
    const prefix = purpose === 'return' ? 'returns' : 'reviews';
    return this.storage.createUploadUrl({
      ownerType: prefix,
      ownerId: accountId,
      fileName,
      contentType,
      customPrefix: prefix,
    });
  }

  async createReview(accountId: string, rawInput: unknown): Promise<ReviewItemDto> {
    const parsed = createReviewInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid review');
    }
    const input: CreateReviewInput = parsed.data;
    if (input.mediaKeys.length > MAX_REVIEW_MEDIA) {
      throw AppError.validation(
        [{ field: 'mediaKeys', rule: 'too_big', message: 'errors.field.too_big' }],
        `Maximum ${MAX_REVIEW_MEDIA} photos allowed`,
      );
    }

    const deliveredLine = await this.prisma.orderLine.findFirst({
      where: {
        productId: input.productId,
        subOrder: { order: { accountId } },
        ...ARRIVED_LINE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, variantId: true },
    });

    if (!deliveredLine) {
      throw AppError.forbidden(
        'FORBIDDEN',
        'Only verified buyers with a delivered order can review this product',
      );
    }

    if (input.variantId) {
      const variant = await this.prisma.variant.findUnique({
        where: { id: input.variantId },
        select: { productId: true },
      });
      if (variant?.productId !== input.productId) {
        throw AppError.validation(
          [{ field: 'variantId', rule: 'custom', message: 'errors.field.invalid' }],
          'Variant is not part of this product',
        );
      }
    }
    await this.assertOwnMedia(accountId, input.mediaKeys);

    const existing = await this.prisma.productReview.findUnique({
      where: { productId_accountId: { productId: input.productId, accountId } },
      select: { id: true },
    });
    if (existing) {
      throw AppError.conflict('CONFLICT', 'You have already reviewed this product');
    }

    const fit = await this.fitVoteData(input.productId, input.fitVote);
    const screening = screenUserText(`${input.title}\n${input.body}`, { context: 'review' });
    const status: ReviewStatus = screening.flagged ? 'under_review' : 'published';

    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const review = await tx.productReview.create({
          data: {
            productId: input.productId,
            variantId: input.variantId ?? deliveredLine.variantId,
            accountId,
            orderLineId: deliveredLine.id,
            isVerifiedPurchase: true,
            rating: input.rating,
            title: input.title,
            body: input.body,
            ...fit,
            status,
            flagReason: screening.reason,
            media: {
              create: input.mediaKeys.map((storageKey, idx) => ({
                mediaType: 'image',
                storageKey,
                sortOrder: idx,
              })),
            },
          },
          include: { media: { orderBy: { sortOrder: 'asc' } } },
        });

        if (status === 'published') {
          await this.recalculateProductRating(tx, input.productId, DomainEvent.REVIEW_PUBLISHED);
          await this.recalculateSellerRatingForLine(tx, deliveredLine.id);
        }
        return review;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw AppError.conflict('CONFLICT', 'You have already reviewed this product');
      }
      throw err;
    }

    if (status === 'published') {
      this.enqueueSearchSync(input.productId, DomainEvent.REVIEW_PUBLISHED);
    }

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    return this.mapReviewRow(created, account?.email, null);
  }

  async updateReview(
    accountId: string,
    reviewId: string,
    rawInput: unknown,
  ): Promise<ReviewItemDto> {
    const parsed = updateReviewInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid review');
    }
    const input: UpdateReviewInput = parsed.data;

    const existing = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { id: true, accountId: true, productId: true, status: true, orderLineId: true },
    });
    if (!existing || existing.status === 'deleted') {
      throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
    }
    if (existing.accountId !== accountId) {
      throw AppError.forbidden('FORBIDDEN', 'You can only edit your own review');
    }

    await this.assertOwnMedia(accountId, input.mediaKeys);
    const fit = await this.fitVoteData(existing.productId, input.fitVote);
    const screening = screenUserText(`${input.title}\n${input.body}`, { context: 'review' });

    const updated = await this.prisma.$transaction(async (tx) => {
      // Locked, so a moderation running at the same time is not overwritten.
      const [current] = await tx.$queryRaw<{ status: ReviewStatus }[]>(
        Prisma.sql`SELECT "status" FROM "review"."product_review" WHERE "id" = ${reviewId}::uuid FOR UPDATE`,
      );
      if (!current || current.status === 'deleted') {
        throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
      }
      // A review hidden by staff stays hidden when its author edits it.
      const nextStatus: ReviewStatus =
        current.status === 'hidden' ? 'hidden' : screening.flagged ? 'under_review' : 'published';
      await tx.reviewMedia.deleteMany({ where: { reviewId } });
      const review = await tx.productReview.update({
        where: { id: reviewId },
        data: {
          rating: input.rating,
          title: input.title,
          body: input.body,
          ...fit,
          status: nextStatus,
          flagReason: screening.reason,
          editedAt: new Date(),
          media: {
            create: input.mediaKeys.map((storageKey, idx) => ({
              mediaType: 'image',
              storageKey,
              sortOrder: idx,
            })),
          },
        },
        include: { media: { orderBy: { sortOrder: 'asc' } } },
      });

      await this.recalculateProductRating(tx, existing.productId, DomainEvent.REVIEW_PUBLISHED);
      await this.recalculateSellerRatingForLine(tx, existing.orderLineId);
      return review;
    });

    this.enqueueSearchSync(existing.productId, DomainEvent.REVIEW_PUBLISHED);

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });
    return this.mapReviewRow(updated, account?.email, null);
  }

  async voteReview(
    accountId: string,
    reviewId: string,
    rawInput: unknown,
  ): Promise<{
    helpfulCount: number;
    unhelpfulCount: number;
    viewerVote: 'helpful' | 'unhelpful' | null;
  }> {
    const parsed = reviewVoteInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, 'Invalid vote payload');
    }
    const { helpful } = parsed.data;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Lock the review row so concurrent votes serialize cleanly without races or P2002.
        const [locked] = await tx.$queryRaw<
          { id: string; status: ReviewStatus; helpful_count: number; unhelpful_count: number }[]
        >(
          Prisma.sql`SELECT "id", "status", "helpful_count", "unhelpful_count" FROM "review"."product_review" WHERE "id" = ${reviewId}::uuid FOR UPDATE`,
        );
        if (!locked || locked.status !== 'published') {
          throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
        }

        const existing = await tx.reviewVote.findUnique({
          where: { reviewId_accountId: { reviewId, accountId } },
        });

        let helpfulDelta = 0;
        let unhelpfulDelta = 0;
        let viewerVote: 'helpful' | 'unhelpful' | null = helpful ? 'helpful' : 'unhelpful';

        if (!existing) {
          await tx.reviewVote.create({
            data: { reviewId, accountId, helpful },
          });
          if (helpful) helpfulDelta = 1;
          else unhelpfulDelta = 1;
        } else if (existing.helpful === helpful) {
          await tx.reviewVote.delete({
            where: { reviewId_accountId: { reviewId, accountId } },
          });
          if (helpful) helpfulDelta = -1;
          else unhelpfulDelta = -1;
          viewerVote = null;
        } else {
          await tx.reviewVote.update({
            where: { reviewId_accountId: { reviewId, accountId } },
            data: { helpful },
          });
          if (helpful) {
            helpfulDelta = 1;
            unhelpfulDelta = -1;
          } else {
            helpfulDelta = -1;
            unhelpfulDelta = 1;
          }
        }

        const updated = await tx.productReview.update({
          where: { id: reviewId },
          data: {
            helpfulCount: { increment: helpfulDelta },
            unhelpfulCount: { increment: unhelpfulDelta },
          },
          select: { helpfulCount: true, unhelpfulCount: true },
        });

        return {
          helpfulCount: Math.max(0, updated.helpfulCount),
          unhelpfulCount: Math.max(0, updated.unhelpfulCount),
          viewerVote,
        };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const [review, vote] = await Promise.all([
          this.prisma.productReview.findUnique({
            where: { id: reviewId },
            select: { helpfulCount: true, unhelpfulCount: true },
          }),
          this.prisma.reviewVote.findUnique({
            where: { reviewId_accountId: { reviewId, accountId } },
            select: { helpful: true },
          }),
        ]);
        if (!review) {
          throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
        }
        return {
          helpfulCount: Math.max(0, review.helpfulCount),
          unhelpfulCount: Math.max(0, review.unhelpfulCount),
          viewerVote: vote ? (vote.helpful ? 'helpful' : 'unhelpful') : null,
        };
      }
      throw err;
    }
  }

  async listAdminReviews(params: {
    status?: string;
    cursor?: string;
    limit?: string;
  }): Promise<{ items: AdminReviewItem[]; nextCursor: string | null }> {
    const parsedStatus = reviewStatusSchema.safeParse(params.status ?? 'under_review');
    const status: ReviewStatus = parsedStatus.success ? parsedStatus.data : 'under_review';
    const take = Math.min(Math.max(Number(params.limit ?? 20) || 20, 1), 50);

    const rows = await this.prisma.productReview.findMany({
      where: { status, ...afterCursor(params.cursor).where },
      include: { media: { orderBy: { sortOrder: 'asc' } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...afterCursor(params.cursor).page,
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const productIds = [...new Set(pageRows.map((r) => r.productId))];
    const accountIds = [...new Set(pageRows.map((r) => r.accountId))];

    const [products, accounts] = await Promise.all([
      productIds.length > 0
        ? this.prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, titleI18n: true, slug: true, deletedAt: true },
          })
        : Promise.resolve([]),
      accountIds.length > 0
        ? this.prisma.account.findMany({
            where: { id: { in: accountIds } },
            select: { id: true, email: true, deletedAt: true },
          })
        : Promise.resolve([]),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const accountMap = new Map(accounts.map((a) => [a.id, a]));

    return {
      items: pageRows.map((r) => {
        const product = productMap.get(r.productId);
        const account = accountMap.get(r.accountId);
        const anonymized = account ? isAnonymizedEmail(account.email) : false;
        return {
          id: r.id,
          productId: r.productId,
          productTitle: product ? localizedTitle(product.titleI18n, product.slug) : '',
          productDeleted: !product || product.deletedAt !== null,
          productSlug: product?.slug ?? '',
          accountId: r.accountId,
          authorLabel: account && !anonymized ? account.email : '',
          authorDeleted: !account || anonymized || account.deletedAt !== null,
          rating: r.rating,
          title: r.title,
          body: r.body,
          status: r.status,
          flagReason: r.flagReason,
          moderationNote: r.moderationNote,
          media: this.mapMedia(r.media),
          createdAt: r.createdAt.toISOString(),
        };
      }),
      nextCursor,
    };
  }

  async moderateReview(
    staffAccountId: string,
    reviewId: string,
    rawInput: unknown,
    meta: { ip?: string; correlationId?: string },
  ): Promise<{ id: string; status: ReviewStatus }> {
    const parsed = moderateReviewInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid moderation');
    }
    const input: ModerateReviewInput = parsed.data;
    const nextStatus: ReviewStatus = input.action === 'publish' ? 'published' : 'hidden';

    const existing = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { id: true, productId: true, status: true, orderLineId: true },
    });
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productReview.update({
        where: { id: reviewId },
        data: {
          status: nextStatus,
          moderatedBy: staffAccountId,
          moderatedAt: new Date(),
          moderationNote: input.note ?? null,
        },
      });
      await this.recalculateProductRating(tx, existing.productId, DomainEvent.REVIEW_MODERATED);
      await this.recalculateSellerRatingForLine(tx, existing.orderLineId);
    });

    this.enqueueSearchSync(existing.productId, DomainEvent.REVIEW_MODERATED);

    await this.audit.record({
      actorAccountId: staffAccountId,
      action: 'review.moderated',
      targetType: 'product_review',
      targetId: reviewId,
      before: { status: existing.status },
      after: { status: nextStatus },
      ...(input.note ? { reason: input.note } : {}),
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    });

    return { id: reviewId, status: nextStatus };
  }
}
