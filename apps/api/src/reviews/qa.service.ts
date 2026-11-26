import { Injectable } from '@nestjs/common';
import { DomainEvent } from '@shopnetic/events';

type QaAuthorType = 'buyer' | 'seller' | 'staff';
type QaStatus = 'published' | 'under_review' | 'hidden' | 'deleted';
import {
  createAnswerInputSchema,
  createQuestionInputSchema,
  sellerReviewReplyInputSchema,
  type ProductQuestionDto,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { screenReviewText } from './review-screening.js';

function maskEmail(email: string | null | undefined, fallback: string): string {
  if (!email) return fallback;
  const local = email.split('@')[0]?.trim() ?? '';
  if (local.length <= 2) return local || fallback;
  return `${local.slice(0, 2)}***`;
}

function localizedTitle(titleI18n: unknown, slug: string): string {
  if (titleI18n && typeof titleI18n === 'object' && 'en' in titleI18n) {
    const en = (titleI18n as { en?: unknown }).en;
    if (typeof en === 'string' && en.trim()) return en;
  }
  return slug;
}

@Injectable()
export class QaService {
  constructor(private readonly prisma: PrismaService) {}

  async listProductQuestions(
    productId: string,
    params: { cursor?: string; limit?: string },
  ): Promise<{ items: ProductQuestionDto[]; nextCursor: string | null }> {
    const take = Math.min(Math.max(Number(params.limit ?? 10) || 10, 1), 50);

    const rows = await this.prisma.productQuestion.findMany({
      where: { productId, status: 'published' },
      include: {
        answers: {
          where: { status: 'published' },
          orderBy: [{ isAccepted: 'desc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const accountIds = [
      ...new Set([
        ...pageRows.map((q) => q.accountId),
        ...pageRows.flatMap((q) => q.answers.map((a) => a.accountId)),
      ]),
    ];

    const accounts =
      accountIds.length > 0
        ? await this.prisma.account.findMany({
            where: { id: { in: accountIds } },
            select: { id: true, email: true },
          })
        : [];
    const emailMap = new Map(accounts.map((a) => [a.id, a.email]));

    return {
      items: pageRows.map((q) => ({
        id: q.id,
        productId: q.productId,
        authorLabel: maskEmail(emailMap.get(q.accountId), 'Customer'),
        questionText: q.questionText,
        upvotes: q.upvotes,
        createdAt: q.createdAt.toISOString(),
        answers: q.answers.map((a) => ({
          id: a.id,
          authorType: a.authorType,
          authorLabel:
            a.authorType === 'seller'
              ? 'Seller'
              : a.authorType === 'staff'
                ? 'Shopnetic Staff'
                : maskEmail(emailMap.get(a.accountId), 'Customer'),
          isVerifiedPurchase: a.isVerifiedPurchase,
          answerText: a.answerText,
          isAccepted: a.isAccepted,
          upvotes: a.upvotes,
          createdAt: a.createdAt.toISOString(),
        })),
      })),
      nextCursor,
    };
  }

  async createQuestion(accountId: string, rawInput: unknown): Promise<ProductQuestionDto> {
    const parsed = createQuestionInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: parsed.error.issues[0]?.message ?? 'Invalid question',
      });
    }
    const { productId, questionText } = parsed.data;

    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!product) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    }

    const screening = screenReviewText('', questionText);
    const status: QaStatus = screening.flagged ? 'under_review' : 'published';

    const created = await this.prisma.$transaction(async (tx) => {
      const q = await tx.productQuestion.create({
        data: { productId, accountId, questionText, status },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'product_question',
          aggregateId: q.id,
          eventType: DomainEvent.QUESTION_CREATED,
          payload: { questionId: q.id, productId, status },
        },
      });
      return q;
    });

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });

    return {
      id: created.id,
      productId: created.productId,
      authorLabel: maskEmail(account?.email, 'Customer'),
      questionText: created.questionText,
      upvotes: created.upvotes,
      createdAt: created.createdAt.toISOString(),
      answers: [],
    };
  }

  async createAnswer(
    accountId: string,
    questionId: string,
    rawInput: unknown,
    opts: { asSeller?: boolean; asStaff?: boolean } = {},
  ) {
    const parsed = createAnswerInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: parsed.error.issues[0]?.message ?? 'Invalid answer',
      });
    }
    const { answerText } = parsed.data;

    const question = await this.prisma.productQuestion.findUnique({
      where: { id: questionId },
      select: { id: true, productId: true, status: true },
    });
    if (!question || question.status === 'deleted' || question.status === 'hidden') {
      throw new AppError('NOT_FOUND', 404, { detail: 'Question not found' });
    }

    let authorType: QaAuthorType = 'buyer';
    let isVerifiedPurchase = false;

    if (opts.asStaff) {
      authorType = 'staff';
    } else if (opts.asSeller) {
      await this.assertSellerOwnsProduct(accountId, question.productId);
      authorType = 'seller';
    } else {
      const delivered = await this.prisma.orderLine.findFirst({
        where: {
          productId: question.productId,
          subOrder: { status: 'delivered', order: { accountId } },
        },
        select: { id: true },
      });
      isVerifiedPurchase = Boolean(delivered);
    }

    const screening = screenReviewText('', answerText);
    const status: QaStatus = screening.flagged ? 'under_review' : 'published';

    const created = await this.prisma.$transaction(async (tx) => {
      const ans = await tx.productAnswer.create({
        data: {
          questionId,
          accountId,
          authorType,
          isVerifiedPurchase,
          answerText,
          status,
        },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'product_answer',
          aggregateId: ans.id,
          eventType: DomainEvent.ANSWER_CREATED,
          payload: { answerId: ans.id, questionId, productId: question.productId, authorType },
        },
      });
      return ans;
    });

    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { email: true },
    });

    return {
      id: created.id,
      authorType: created.authorType,
      authorLabel:
        created.authorType === 'seller'
          ? 'Seller'
          : created.authorType === 'staff'
            ? 'Shopnetic Staff'
            : maskEmail(account?.email, 'Customer'),
      isVerifiedPurchase: created.isVerifiedPurchase,
      answerText: created.answerText,
      isAccepted: created.isAccepted,
      upvotes: created.upvotes,
      createdAt: created.createdAt.toISOString(),
    };
  }

  private async resolveSellerProductIds(accountId: string): Promise<{
    sellerId: string;
    productIds: string[];
  }> {
    const seller = await this.prisma.seller.findUnique({
      where: { accountId },
      select: { id: true, status: true },
    });
    if (!seller || seller.status !== 'approved') {
      throw AppError.forbidden('FORBIDDEN', 'Approved seller account required');
    }

    const offers = await this.prisma.offer.findMany({
      where: { sellerId: seller.id, deletedAt: null },
      select: { variantId: true },
    });
    const variantIds = [...new Set(offers.map((o) => o.variantId))];
    if (variantIds.length === 0) {
      return { sellerId: seller.id, productIds: [] };
    }
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      select: { productId: true },
    });
    const productIds = [...new Set(variants.map((v) => v.productId))];
    return { sellerId: seller.id, productIds };
  }

  private async assertSellerOwnsProduct(accountId: string, productId: string): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: { accountId },
      select: { id: true, status: true },
    });
    if (!seller || seller.status !== 'approved') {
      throw AppError.forbidden('FORBIDDEN', 'Approved seller account required');
    }
    const variants = await this.prisma.variant.findMany({
      where: { productId },
      select: { id: true },
    });
    const variantIds = variants.map((v) => v.id);
    const offer =
      variantIds.length > 0
        ? await this.prisma.offer.findFirst({
            where: { sellerId: seller.id, deletedAt: null, variantId: { in: variantIds } },
            select: { id: true },
          })
        : null;
    if (!offer) {
      throw AppError.forbidden('FORBIDDEN', 'You do not sell this product');
    }
    return seller.id;
  }

  async listSellerReviews(accountId: string, params: { status?: string; cursor?: string }) {
    const { productIds } = await this.resolveSellerProductIds(accountId);
    if (productIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    const take = 20;
    const rows = await this.prisma.productReview.findMany({
      where: {
        productId: { in: productIds },
        status: 'published',
        ...(params.status === 'unanswered'
          ? { sellerResponse: null }
          : params.status === 'answered'
            ? { sellerResponse: { not: null } }
            : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(pageRows.map((r) => r.productId))] } },
      select: { id: true, titleI18n: true, slug: true },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    return {
      items: pageRows.map((r) => {
        const prod = productMap.get(r.productId);
        return {
          id: r.id,
          productId: r.productId,
          productTitle: prod ? localizedTitle(prod.titleI18n, prod.slug) : r.productId,
          rating: r.rating,
          title: r.title,
          body: r.body,
          sellerResponse: r.sellerResponse,
          sellerRespondedAt: r.sellerRespondedAt?.toISOString() ?? null,
          createdAt: r.createdAt.toISOString(),
        };
      }),
      nextCursor,
    };
  }

  async replyToReview(accountId: string, reviewId: string, rawInput: unknown) {
    const parsed = sellerReviewReplyInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: parsed.error.issues[0]?.message ?? 'Invalid reply',
      });
    }

    const review = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { id: true, productId: true, status: true },
    });
    if (!review || review.status !== 'published') {
      throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
    }

    await this.assertSellerOwnsProduct(accountId, review.productId);

    const screening = screenReviewText('', parsed.data.response);
    if (screening.flagged) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Reply cannot contain external links, contact details, or prohibited language',
      });
    }

    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      const res = await tx.productReview.update({
        where: { id: reviewId },
        data: {
          sellerResponse: parsed.data.response,
          sellerRespondedAt: now,
        },
        select: { id: true, sellerResponse: true, sellerRespondedAt: true },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'product_review',
          aggregateId: reviewId,
          eventType: DomainEvent.REVIEW_REPLIED,
          payload: { reviewId, productId: review.productId },
        },
      });
      return res;
    });

    return {
      id: updated.id,
      sellerResponse: updated.sellerResponse,
      sellerRespondedAt: updated.sellerRespondedAt?.toISOString() ?? null,
    };
  }

  async listSellerQuestions(accountId: string, params: { cursor?: string }) {
    const { productIds } = await this.resolveSellerProductIds(accountId);
    if (productIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    const take = 20;
    const rows = await this.prisma.productQuestion.findMany({
      where: { productId: { in: productIds }, status: 'published' },
      include: {
        answers: {
          where: { status: 'published' },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: take + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(pageRows.map((q) => q.productId))] } },
      select: { id: true, titleI18n: true, slug: true },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    return {
      items: pageRows.map((q) => {
        const prod = productMap.get(q.productId);
        return {
          id: q.id,
          productId: q.productId,
          productTitle: prod ? localizedTitle(prod.titleI18n, prod.slug) : q.productId,
          questionText: q.questionText,
          createdAt: q.createdAt.toISOString(),
          answers: q.answers.map((a) => ({
            id: a.id,
            authorType: a.authorType,
            answerText: a.answerText,
            createdAt: a.createdAt.toISOString(),
          })),
        };
      }),
      nextCursor,
    };
  }
}
