import { Injectable } from '@nestjs/common';
import { Permission, type Actor } from '@shopnetic/auth';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';

type QaAuthorType = 'buyer' | 'seller' | 'staff';
type QaStatus = 'published' | 'under_review' | 'hidden' | 'deleted';
import {
  createAnswerInputSchema,
  createQuestionInputSchema,
  isAnonymizedEmail,
  moderateReviewInputSchema,
  sellerReviewReplyInputSchema,
  type HeldQaItem,
  type ProductQuestionDto,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { ARRIVED_LINE } from '../orders/arrived.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { localizedTitle, maskEmail } from './author-label.js';
import { flagReasonOf } from './review-screening.js';
import { screenUserText } from '../common/text-screening.js';
import { throwZodValidation } from './validation-helper.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

@Injectable()
export class QaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Questions and answers the text check held back, the longest waiting first. Ids are time-sorted
   * (UUID v7), so one id is the cursor over both tables.
   */
  async listHeld(params: {
    cursor?: string;
  }): Promise<{ items: HeldQaItem[]; nextCursor: string | null }> {
    const take = 20;
    const after = params.cursor ? Prisma.sql`AND t."id" > ${params.cursor}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        kind: 'question' | 'answer';
        text: string;
        questionText: string | null;
        authorType: QaAuthorType;
        accountId: string;
        productId: string;
        createdAt: Date;
      }[]
    >(Prisma.sql`
      (SELECT t."id", 'question' AS "kind", t."question_text" AS "text", NULL AS "questionText",
              'buyer' AS "authorType", t."account_id" AS "accountId",
              t."product_id" AS "productId", t."created_at" AS "createdAt"
         FROM "review"."product_question" t
        WHERE t."status" = 'under_review' ${after}
        ORDER BY t."id" LIMIT ${take + 1})
      UNION ALL
      (SELECT t."id", 'answer', t."answer_text", q."question_text", t."author_type"::text,
              t."account_id", q."product_id", t."created_at"
         FROM "review"."product_answer" t
         JOIN "review"."product_question" q ON q."id" = t."question_id"
        WHERE t."status" = 'under_review' ${after}
        ORDER BY t."id" LIMIT ${take + 1})
      ORDER BY "id" LIMIT ${take + 1}`);
    const page = rows.slice(0, take);

    const productIds = [...new Set(page.map((r) => r.productId))];
    const accountIds = [...new Set(page.map((r) => r.accountId))];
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
      items: page.map((r) => {
        const prod = productMap.get(r.productId);
        const acct = accountMap.get(r.accountId);
        const anonymized = acct ? isAnonymizedEmail(acct.email) : false;
        return {
          id: r.id,
          kind: r.kind,
          text: r.text,
          questionText: r.questionText,
          authorType: r.authorType,
          authorLabel: acct ? maskEmail(acct.email, 'Customer') : '',
          authorDeleted: !acct || anonymized || acct.deletedAt !== null,
          productTitle: prod ? localizedTitle(prod.titleI18n, prod.slug) : '',
          productDeleted: !prod || prod.deletedAt !== null,
          flagReason: flagReasonOf(screenUserText(r.text, { context: 'qa' }).reason),
          createdAt: r.createdAt.toISOString(),
        };
      }),
      nextCursor: rows.length > take ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /** Staff publish or hide a held question or answer. Of two decisions only the first counts. */
  async moderateHeld(
    staffAccountId: string,
    kind: HeldQaItem['kind'],
    id: string,
    rawInput: unknown,
    meta: { ip?: string; correlationId?: string },
  ): Promise<{ id: string; status: QaStatus }> {
    const parsed = moderateReviewInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid moderation');
    }
    const { action, note } = parsed.data;
    const status: QaStatus = action === 'publish' ? 'published' : 'hidden';

    await this.prisma.$transaction(async (tx) => {
      const held = { where: { id, status: 'under_review' as const }, data: { status } };
      const decided =
        kind === 'question'
          ? await tx.productQuestion.updateMany(held)
          : await tx.productAnswer.updateMany(held);
      if (decided.count === 0) {
        const known =
          kind === 'question'
            ? await tx.productQuestion.count({ where: { id } })
            : await tx.productAnswer.count({ where: { id } });
        if (known === 0) throw new AppError('NOT_FOUND', 404, { detail: `No such ${kind}` });
        throw AppError.conflict('CONFLICT', `This ${kind} is already decided`);
      }
      if (action === 'publish') {
        // The same event as at sending: only a published text gives a bell.
        await tx.reviewOutbox.create({
          data: {
            aggregateType: `product_${kind}`,
            aggregateId: id,
            eventType:
              kind === 'question' ? DomainEvent.QUESTION_CREATED : DomainEvent.ANSWER_CREATED,
            payload: { [`${kind}Id`]: id, status },
          },
        });
      }
      await this.audit.record(
        {
          actorAccountId: staffAccountId,
          action: `review.${kind}_moderated`,
          targetType: `product_${kind}`,
          targetId: id,
          before: { status: 'under_review' },
          after: { status },
          ...(note ? { reason: note } : {}),
          ...(meta.ip ? { ip: meta.ip } : {}),
          ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
        },
        tx,
      );
    });
    return { id, status };
  }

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
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid question');
    }
    const { productId, questionText } = parsed.data;

    // Only a live product has a page to show the question on.
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { status: true, deletedAt: true },
    });
    if (product?.status !== 'active' || product.deletedAt) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });
    }

    const screening = screenUserText(questionText, { context: 'qa' });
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
      held: screening.flagged,
    };
  }

  async createAnswer(
    accountId: string,
    questionId: string,
    rawInput: unknown,
    opts: { asSeller?: Actor; asStaff?: boolean } = {},
  ) {
    const parsed = createAnswerInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid answer');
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
      await this.assertSellerOwnsProduct(opts.asSeller, question.productId);
      authorType = 'seller';
    } else {
      const delivered = await this.prisma.orderLine.findFirst({
        where: {
          productId: question.productId,
          subOrder: { order: { accountId } },
          ...ARRIVED_LINE,
        },
        select: { id: true },
      });
      isVerifiedPurchase = Boolean(delivered);
    }

    const screening = screenUserText(answerText, { context: 'qa' });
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
      held: screening.flagged,
    };
  }

  private async approvedSellerId(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true },
    });
    if (!seller || seller.status !== 'approved') {
      throw AppError.forbidden('FORBIDDEN', 'Approved seller account required');
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_MESSAGES_REPLY);
    return seller.id;
  }

  private async resolveSellerProductIds(actor: Actor): Promise<{
    sellerId: string;
    productIds: string[];
  }> {
    const sellerId = await this.approvedSellerId(actor);

    const offers = await this.prisma.offer.findMany({
      where: { sellerId, deletedAt: null },
      select: { variantId: true },
    });
    const variantIds = [...new Set(offers.map((o) => o.variantId))];
    if (variantIds.length === 0) {
      return { sellerId, productIds: [] };
    }
    const variants = await this.prisma.variant.findMany({
      where: { id: { in: variantIds } },
      select: { productId: true },
    });
    const productIds = [...new Set(variants.map((v) => v.productId))];
    return { sellerId, productIds };
  }

  private async assertSellerOwnsProduct(actor: Actor, productId: string): Promise<string> {
    const sellerId = await this.approvedSellerId(actor);
    const variants = await this.prisma.variant.findMany({
      where: { productId },
      select: { id: true },
    });
    const variantIds = variants.map((v) => v.id);
    const offer =
      variantIds.length > 0
        ? await this.prisma.offer.findFirst({
            where: { sellerId, deletedAt: null, variantId: { in: variantIds } },
            select: { id: true },
          })
        : null;
    if (!offer) {
      throw AppError.forbidden('FORBIDDEN', 'You do not sell this product');
    }
    return sellerId;
  }

  /**
   * Reviews of parcels this seller sold. The catalog is shared, so owning an offer on the product
   * is not enough: the review's order line must belong to one of the seller's sub-orders.
   */
  async listSellerReviews(actor: Actor, params: { status?: string; cursor?: string }) {
    const sellerId = await this.approvedSellerId(actor);
    const take = 20;
    const answered =
      params.status === 'unanswered'
        ? Prisma.sql`AND r."seller_response" IS NULL`
        : params.status === 'answered'
          ? Prisma.sql`AND r."seller_response" IS NOT NULL`
          : Prisma.empty;
    const after = params.cursor
      ? Prisma.sql`AND (r."created_at", r."id") < (
          SELECT c."created_at", c."id" FROM "review"."product_review" c WHERE c."id" = ${params.cursor}::uuid)`
      : Prisma.empty;
    const ids = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT r."id"
      FROM "review"."product_review" r
      JOIN "orders"."order_line" l ON l."id" = r."order_line_id"
      JOIN "orders"."sub_order" s ON s."id" = l."sub_order_id"
      WHERE s."seller_id" = ${sellerId}::uuid
        AND r."status" = 'published'
        ${answered}
        ${after}
      ORDER BY r."created_at" DESC, r."id" DESC
      LIMIT ${take + 1}`);
    const found = await this.prisma.productReview.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
    });
    const byId = new Map(found.map((r) => [r.id, r]));
    const rows = ids.flatMap((r) => {
      const row = byId.get(r.id);
      return row ? [row] : [];
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const reviewProductIds = [...new Set(pageRows.map((r) => r.productId))];
    const products =
      reviewProductIds.length > 0
        ? await this.prisma.product.findMany({
            where: { id: { in: reviewProductIds } },
            select: { id: true, titleI18n: true, slug: true, deletedAt: true },
          })
        : [];
    const productMap = new Map(products.map((p) => [p.id, p]));

    return {
      items: pageRows.map((r) => {
        const prod = productMap.get(r.productId);
        return {
          id: r.id,
          productId: r.productId,
          productTitle: prod ? localizedTitle(prod.titleI18n, prod.slug) : '',
          productDeleted: !prod || prod.deletedAt !== null,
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

  async replyToReview(actor: Actor, reviewId: string, rawInput: unknown) {
    const parsed = sellerReviewReplyInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid reply');
    }

    const review = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      select: { id: true, productId: true, status: true, orderLineId: true },
    });
    if (!review || review.status !== 'published') {
      throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
    }

    const sellerId = await this.approvedSellerId(actor);
    const soldBy = review.orderLineId
      ? await this.prisma.orderLine.findUnique({
          where: { id: review.orderLineId },
          select: { subOrder: { select: { sellerId: true } } },
        })
      : null;
    if (soldBy?.subOrder.sellerId !== sellerId) {
      throw AppError.forbidden('FORBIDDEN', 'Only the seller of this purchase can reply');
    }

    const screening = screenUserText(parsed.data.response, { context: 'qa' });
    if (screening.flagged) {
      throw AppError.validation(
        [{ field: 'response', rule: 'custom', message: 'errors.field.prohibited_content' }],
        'Reply cannot contain external links, contact details, or prohibited language',
      );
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

  async listSellerQuestions(actor: Actor, params: { cursor?: string }) {
    const { productIds } = await this.resolveSellerProductIds(actor);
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
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(params.cursor ? { cursor: { id: params.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const questionProductIds = [...new Set(pageRows.map((q) => q.productId))];
    const products =
      questionProductIds.length > 0
        ? await this.prisma.product.findMany({
            where: { id: { in: questionProductIds } },
            select: { id: true, titleI18n: true, slug: true, deletedAt: true },
          })
        : [];
    const productMap = new Map(products.map((p) => [p.id, p]));

    return {
      items: pageRows.map((q) => {
        const prod = productMap.get(q.productId);
        return {
          id: q.id,
          productId: q.productId,
          productTitle: prod ? localizedTitle(prod.titleI18n, prod.slug) : '',
          productDeleted: !prod || prod.deletedAt !== null,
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
