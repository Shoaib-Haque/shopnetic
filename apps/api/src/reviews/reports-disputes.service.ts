import { Injectable, Optional } from '@nestjs/common';
import { Permission, can, type Actor } from '@shopnetic/auth';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  DISPUTE_SELLER_SLA_HOURS,
  disputeReasonFits,
  adjudicateDisputeInputSchema,
  createDisputeInputSchema,
  createMisinformationReportInputSchema,
  postDisputeMessageInputSchema,
  reportStatusSchema,
  disputeStatusSchema,
  resolveMisinformationReportInputSchema,
  type AdminDisputeReturn,
  type DisputeRefusal,
  type ResolveMisinformationReportInput,
} from '@shopnetic/contracts';
import { StorageService } from '../storage/storage.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import {
  isContactAttemptsReport,
  lockThread,
  resolveMessageReportTarget,
  restrictAccount,
  warnInThread,
  type StaffMeta,
} from '../messaging/messaging-moderation.js';
import { disputeRefusals } from '../orders/dispute-window.js';
import { lineTitle } from '../orders/line-title.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { afterCursor } from './after-cursor.js';
import { ReviewsService } from './reviews.service.js';
import { makeCaseNumber } from './case-number.js';
import { throwZodValidation } from './validation-helper.js';
import { assertMemberCan, ownSellerWhere } from '../seller/acting-seller.js';

const DISPUTE_REFUSAL_TEXT: Record<DisputeRefusal, string> = {
  not_delivered: 'A dispute can be opened once the parcel is delivered',
  not_card: 'Cash on delivery parcels are settled by support, not by a dispute',
  window_closed: 'The dispute window for this parcel has closed',
  released: 'The money for this parcel was already paid to the seller',
  open: 'A dispute for this parcel is already open',
  return_open: 'A return for this parcel is currently open',
};

const MESSAGE_ACTIONS = ['message_warned', 'thread_locked', 'sender_restricted'] as const;
type MessageReportAction = (typeof MESSAGE_ACTIONS)[number];

function messageActionOf(action: string | undefined): MessageReportAction | undefined {
  return MESSAGE_ACTIONS.find((a) => a === action);
}

@Injectable()
export class ReportsDisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly paymentOps: PaymentOperationsService,
    private readonly reviews: ReviewsService,
    @Optional() private readonly buybox?: BuyboxService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  /** Signed links for return photos (10 minutes); none without storage (tests). */
  private async viewUrls(keys: readonly string[]): Promise<string[]> {
    const storage = this.storage;
    if (!storage) return [];
    return Promise.all(keys.map((k) => storage.createViewUrl(k, 600)));
  }

  async createReport(reporterAccountId: string, rawInput: unknown) {
    const parsed = createMisinformationReportInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid report');
    }
    const input = parsed.data;

    let resolvedOfferId: string | null = null;
    let resolvedSellerId: string | null = null;

    if (input.targetType === 'product') {
      const prod = await this.prisma.product.findUnique({
        where: { id: input.targetId },
        select: { id: true },
      });
      if (!prod) throw new AppError('NOT_FOUND', 404, { detail: 'Product not found' });

      if (input.offerId && this.prisma.offer && this.prisma.variant) {
        const offer = await this.prisma.offer.findUnique({
          where: { id: input.offerId },
          select: { id: true, sellerId: true, variantId: true },
        });
        if (offer) {
          const variant = await this.prisma.variant.findUnique({
            where: { id: offer.variantId },
            select: { productId: true },
          });
          if (variant?.productId === input.targetId) {
            // The offer decides the seller; a different sellerId from the client is ignored.
            resolvedOfferId = offer.id;
            resolvedSellerId = offer.sellerId;
          }
        }
      } else if (input.sellerId && this.prisma.offer && this.prisma.variant) {
        // Only a seller that sells this product can be the reported seller.
        const variants = await this.prisma.variant.findMany({
          where: { productId: input.targetId },
          select: { id: true },
        });
        const sellerOffer =
          variants.length > 0
            ? await this.prisma.offer.findFirst({
                where: {
                  sellerId: input.sellerId,
                  variantId: { in: variants.map((v) => v.id) },
                  deletedAt: null,
                },
                select: { sellerId: true },
              })
            : null;
        resolvedSellerId = sellerOffer?.sellerId ?? null;
      }
    } else if (input.targetType === 'seller') {
      const seller = await this.prisma.seller.findUnique({
        where: { id: input.targetId },
        select: { id: true },
      });
      if (!seller) throw new AppError('NOT_FOUND', 404, { detail: 'Seller not found' });
    } else if (input.targetType === 'review') {
      const rev = await this.prisma.productReview.findUnique({
        where: { id: input.targetId },
        select: { id: true },
      });
      if (!rev) throw new AppError('NOT_FOUND', 404, { detail: 'Review not found' });
    } else if (input.targetType === 'message') {
      // Messages are reported inside their conversation, where membership is checked (MS-T10).
      throw AppError.validation(
        [{ field: 'targetType', rule: 'custom', message: 'errors.field.invalid' }],
        'Report a message from its conversation',
      );
    }

    const report = await this.prisma.$transaction(async (tx) => {
      // Lock the target row so concurrent duplicate reports from the same reporter return one open report (RV-95).
      if (input.targetType === 'product') {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "catalog"."product" WHERE "id" = ${input.targetId}::uuid FOR UPDATE`,
        );
      } else if (input.targetType === 'seller') {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "seller"."seller" WHERE "id" = ${input.targetId}::uuid FOR UPDATE`,
        );
      } else if (input.targetType === 'review') {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "review"."product_review" WHERE "id" = ${input.targetId}::uuid FOR UPDATE`,
        );
      }

      const open = await tx.misinformationReport.findFirst({
        where: {
          reporterAccountId,
          targetType: input.targetType,
          targetId: input.targetId,
          offerId: resolvedOfferId,
          sellerId: resolvedSellerId,
          status: { in: ['pending', 'investigating'] },
        },
      });
      if (open) return open;

      const created = await tx.misinformationReport.create({
        data: {
          reporterAccountId,
          targetType: input.targetType,
          targetId: input.targetId,
          offerId: resolvedOfferId,
          sellerId: resolvedSellerId,
          reasonCategory: input.reasonCategory,
          evidenceText: input.evidenceText,
          evidenceKeys: input.evidenceKeys,
          status: 'pending',
        },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'misinformation_report',
          aggregateId: created.id,
          eventType: DomainEvent.REPORT_SUBMITTED,
          payload: {
            reportId: created.id,
            targetType: created.targetType,
            targetId: created.targetId,
            offerId: created.offerId,
            sellerId: created.sellerId,
            reasonCategory: created.reasonCategory,
          },
        },
      });
      return created;
    });

    return {
      id: report.id,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
    };
  }

  async listAdminReports(params: { status?: string; cursor?: string }) {
    const parsedStatus = reportStatusSchema.safeParse(params.status ?? 'pending');
    const status = parsedStatus.success ? parsedStatus.data : 'pending';
    const take = 20;

    const rows = await this.prisma.misinformationReport.findMany({
      where: { status, ...afterCursor(params.cursor).where },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...afterCursor(params.cursor).page,
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const productIds = pageRows.filter((r) => r.targetType === 'product').map((r) => r.targetId);
    const sellerIds = pageRows.filter((r) => r.targetType === 'seller').map((r) => r.targetId);
    const reviewIds = pageRows.filter((r) => r.targetType === 'review').map((r) => r.targetId);
    const [products, sellers, reviews, productVariants, messageTargets] = await Promise.all([
      productIds.length > 0
        ? this.prisma.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, titleI18n: true },
          })
        : Promise.resolve([]),
      sellerIds.length > 0
        ? this.prisma.seller.findMany({
            where: { id: { in: sellerIds } },
            select: { id: true, legalName: true },
          })
        : Promise.resolve([]),
      reviewIds.length > 0
        ? this.prisma.productReview.findMany({
            where: { id: { in: reviewIds } },
            select: { id: true, title: true, body: true },
          })
        : Promise.resolve([]),
      productIds.length > 0 && this.prisma.variant
        ? this.prisma.variant.findMany({
            where: { productId: { in: productIds } },
            select: { id: true, productId: true },
          })
        : Promise.resolve([]),
      Promise.all(
        pageRows
          .filter((r) => r.targetType === 'message')
          .map(async (r) => [r.id, await resolveMessageReportTarget(this.prisma, r)] as const),
      ),
    ]);
    const messageTargetByReport = new Map(messageTargets);

    const variantToProduct = new Map(productVariants.map((v) => [v.id, v.productId]));
    const productOffers =
      productVariants.length > 0 && this.prisma.offer
        ? await this.prisma.offer.findMany({
            where: {
              variantId: { in: productVariants.map((v) => v.id) },
              deletedAt: null,
              status: { not: 'suppressed' },
            },
            select: { sellerId: true, variantId: true },
          })
        : [];
    const offerSellerIds = [...new Set(productOffers.map((o) => o.sellerId))];
    const offerSellers =
      offerSellerIds.length > 0 && this.prisma.seller
        ? await this.prisma.seller.findMany({
            where: { id: { in: offerSellerIds } },
            select: { id: true, legalName: true, shop: { select: { displayName: true } } },
          })
        : [];
    const offerSellerName = new Map(
      offerSellers.map((s) => [
        s.id,
        s.shop?.displayName?.trim() || s.legalName?.trim() || '(deleted)',
      ]),
    );

    const productSellersMap = new Map<string, Map<string, string>>();
    for (const o of productOffers) {
      const pid = variantToProduct.get(o.variantId);
      if (!pid) continue;
      let sellersForProd = productSellersMap.get(pid);
      if (!sellersForProd) {
        sellersForProd = new Map();
        productSellersMap.set(pid, sellersForProd);
      }
      if (!sellersForProd.has(o.sellerId)) {
        sellersForProd.set(o.sellerId, offerSellerName.get(o.sellerId) ?? '(deleted)');
      }
    }

    const productMap = new Map(
      products.map((p) => {
        const titleObj = p.titleI18n as Record<string, string> | null;
        return [p.id, titleObj?.['en'] || Object.values(titleObj ?? {})[0] || '(deleted)'];
      }),
    );
    const sellerMap = new Map(sellers.map((s) => [s.id, s.legalName || '(deleted)']));
    const reviewMap = new Map(
      reviews.map((rv) => [rv.id, rv.title?.trim() || rv.body.slice(0, 60) || '(deleted)']),
    );

    const resolveTargetLabel = (targetType: string, targetId: string): string => {
      if (targetType === 'product') return productMap.get(targetId) ?? '(deleted)';
      if (targetType === 'seller') return sellerMap.get(targetId) ?? '(deleted)';
      if (targetType === 'review') return reviewMap.get(targetId) ?? '(deleted)';
      if (targetType === 'message') return 'Message';
      return '(deleted)';
    };

    return {
      items: pageRows.map((r) => {
        const sellerMapForProd =
          r.targetType === 'product' ? productSellersMap.get(r.targetId) : undefined;
        const sellerOptions = sellerMapForProd
          ? [...sellerMapForProd.entries()].map(([sellerId, sellerName]) => ({
              sellerId,
              sellerName,
            }))
          : [];
        return {
          id: r.id,
          targetType: r.targetType,
          targetId: r.targetId,
          targetLabel: resolveTargetLabel(r.targetType, r.targetId),
          reasonCategory: r.reasonCategory,
          evidenceText: r.evidenceText,
          status: r.status,
          actionTaken: r.actionTaken,
          resolutionNote: r.resolutionNote,
          createdAt: r.createdAt.toISOString(),
          ...(r.targetType === 'message'
            ? {
                threadId: messageTargetByReport.get(r.id)?.threadId ?? null,
                highlightMessageId: isContactAttemptsReport(r) ? null : r.targetId,
                contactAttempts: isContactAttemptsReport(r),
              }
            : {}),
          ...(r.targetType === 'product'
            ? {
                offerId: r.offerId ?? null,
                sellerId: r.sellerId ?? null,
                sellerOptions,
                defaultSellerId:
                  (r.sellerId && sellerOptions.some((o) => o.sellerId === r.sellerId)
                    ? r.sellerId
                    : null) ?? (sellerOptions.length === 1 ? sellerOptions[0]!.sellerId : null),
              }
            : {}),
        };
      }),
      nextCursor,
    };
  }

  async resolveReport(
    staff: Actor,
    reportId: string,
    rawInput: unknown,
    meta: { ip?: string; correlationId?: string },
  ) {
    const parsed = resolveMisinformationReportInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid resolution');
    }
    const input = parsed.data;
    const staffAccountId = staff.accountId;

    const existing = await this.prisma.misinformationReport.findUnique({
      where: { id: reportId },
    });
    if (!existing) {
      throw new AppError('NOT_FOUND', 404, { detail: 'Report not found' });
    }

    // Only `actioned` carries out an action, so nothing else may store one.
    const actionTaken = input.status === 'actioned' ? (input.actionTaken ?? 'none') : 'none';
    const messageAction = messageActionOf(actionTaken);
    const isMessage = existing.targetType === 'message';
    // A message report takes message actions only, and no other report takes them.
    if (input.status === 'actioned' && (isMessage ? !messageAction : messageAction)) {
      throw AppError.validation(
        [{ field: 'actionTaken', rule: 'custom', message: 'errors.field.invalid' }],
        'This action does not fit this report',
      );
    }

    // MS-T9: warn, lock and restrict belong to `message:moderate`, not to report work alone.
    if (messageAction && !can(staff, Permission.MESSAGE_MODERATE)) {
      throw new AppError('FORBIDDEN', 403, { detail: 'message:moderate is required' });
    }

    let suppressedSellerId: string | undefined;
    let suppressedOfferCount = 0;

    const updated = await this.prisma.$transaction(async (tx) => {
      // Two clicks or two staff must not act twice on one report.
      const open = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "review"."misinformation_report"
                    WHERE "id" = ${reportId}::uuid AND "status" IN ('pending', 'investigating')
                      FOR UPDATE`,
      );
      if (open.length === 0) {
        throw AppError.conflict('CONFLICT', 'This report is already resolved');
      }
      const res = await tx.misinformationReport.update({
        where: { id: reportId },
        data: {
          status: input.status,
          actionTaken,
          resolutionNote: input.resolutionNote,
          reviewerAccountId: staffAccountId,
        },
      });

      if (input.status === 'actioned') {
        if (input.actionTaken === 'review_hidden' && existing.targetType === 'review') {
          const rev = await tx.productReview.findUnique({
            where: { id: existing.targetId },
            select: { id: true, productId: true, orderLineId: true },
          });
          if (rev) {
            await tx.productReview.update({
              where: { id: rev.id },
              data: { status: 'hidden', moderatedBy: staffAccountId, moderatedAt: new Date() },
            });
            await this.reviews.recalculateProductRating(
              tx,
              rev.productId,
              DomainEvent.REVIEW_MODERATED,
            );
            await this.reviews.recalculateSellerRatingForLine(tx, rev.orderLineId);
          }
        } else if (
          input.actionTaken === 'listing_suppressed' &&
          existing.targetType === 'product'
        ) {
          const prodVariants = await tx.variant.findMany({
            where: { productId: existing.targetId },
            select: { id: true },
          });
          const activeOffers =
            prodVariants.length > 0
              ? await tx.offer.findMany({
                  where: {
                    variantId: { in: prodVariants.map((v) => v.id) },
                    deletedAt: null,
                    status: { not: 'suppressed' },
                  },
                  select: { id: true, sellerId: true, variantId: true },
                })
              : [];
          const distinctSellers = [...new Set(activeOffers.map((o) => o.sellerId))];
          const targetSellerId =
            input.sellerId ?? (distinctSellers.length === 1 ? distinctSellers[0] : undefined);
          if (!targetSellerId && distinctSellers.length > 1) {
            throw AppError.validation(
              [{ field: 'sellerId', rule: 'custom', message: 'errors.field.required' }],
              'Select the seller whose offers should be suppressed',
            );
          }
          if (targetSellerId) {
            suppressedSellerId = targetSellerId;
            const toSuppress = activeOffers.filter((o) => o.sellerId === targetSellerId);
            if (toSuppress.length === 0) {
              throw AppError.validation(
                [{ field: 'sellerId', rule: 'custom', message: 'errors.field.invalid' }],
                'Selected seller has no active offers for this product',
              );
            }
            if (toSuppress.length > 0) {
              suppressedOfferCount = toSuppress.length;
              await tx.offer.updateMany({
                where: { id: { in: toSuppress.map((o) => o.id) } },
                data: { status: 'suppressed' },
              });
              const variantIds = [...new Set(toSuppress.map((o) => o.variantId))];
              for (const o of toSuppress) {
                await tx.inventoryOutbox.create({
                  data: {
                    aggregateType: 'offer',
                    aggregateId: o.id,
                    eventType: 'offer.updated',
                    payload: {
                      offerId: o.id,
                      sellerId: targetSellerId,
                      variantId: o.variantId,
                      productId: existing.targetId,
                      status: 'suppressed',
                      statusChanged: true,
                    },
                  },
                });
              }
              if (this.buybox) {
                for (const variantId of variantIds) {
                  await this.buybox.recalculate(variantId, tx);
                }
              }
            }
          }
        } else if (messageAction) {
          await this.applyMessageAction(tx, existing, messageAction, input, staffAccountId, meta);
        }
      }

      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'misinformation_report',
          aggregateId: reportId,
          eventType: DomainEvent.REPORT_RESOLVED,
          payload: {
            reportId,
            status: input.status,
            actionTaken,
            ...(suppressedSellerId ? { suppressedSellerId } : {}),
          },
        },
      });
      return res;
    });

    await this.audit.record({
      actorAccountId: staffAccountId,
      action: 'report.resolved',
      targetType: 'misinformation_report',
      targetId: reportId,
      before: { status: existing.status },
      after: {
        status: updated.status,
        actionTaken: updated.actionTaken,
        ...(suppressedSellerId ? { suppressedSellerId, suppressedOfferCount } : {}),
      },
      reason: input.resolutionNote,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    });

    return { id: updated.id, status: updated.status, actionTaken: updated.actionTaken };
  }

  /** plan/48 MS-T10: warn the sender, lock the thread or restrict the sender. Same transaction. */
  private async applyMessageAction(
    tx: Prisma.TransactionClient,
    report: { targetType: string; targetId: string; reporterAccountId: string },
    action: MessageReportAction,
    input: ResolveMisinformationReportInput,
    staffAccountId: string,
    meta: StaffMeta,
  ): Promise<void> {
    const target = await resolveMessageReportTarget(tx, report);
    if (!target) {
      throw AppError.conflict('CONFLICT', 'This conversation no longer exists; dismiss the report');
    }
    const reason = input.resolutionNote;
    const { threadId, accountId, side } = target;
    if (action === 'message_warned') {
      await warnInThread(tx, { threadId, side, text: reason, staffAccountId, meta });
    } else if (action === 'thread_locked') {
      await lockThread(tx, { threadId, reason, staffAccountId, meta });
    } else {
      const duration = input.restrictionDuration ?? '7d';
      await restrictAccount(tx, { accountId, duration, reason, staffAccountId, meta });
    }
  }

  async createDispute(buyerAccountId: string, rawInput: unknown) {
    const parsed = createDisputeInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid dispute');
    }
    const input = parsed.data;

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${input.subOrderId}::uuid FOR UPDATE`,
      );

      const sub = await tx.subOrder.findUnique({
        where: { id: input.subOrderId },
        select: {
          id: true,
          orderId: true,
          sellerId: true,
          status: true,
          deliveredAt: true,
          kind: true,
          totalMinor: true,
          order: { select: { accountId: true, orderNumber: true, paymentMethodType: true } },
        },
      });
      if (!sub || sub.order.accountId !== buyerAccountId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Sub-order not found' });
      }
      // plan/51 DG-T16: a digital part is "faulty or not as described", a parcel "not received".
      if (!disputeReasonFits(sub.kind, input.claimReason)) {
        throw new AppError('VALIDATION_ERROR', 422, {
          detail: 'This reason does not fit this order part',
          extra: { field: 'claimReason' },
        });
      }
      // Under the sub-order lock, so the escrow release cannot run between check and insert.
      const refusal = (await disputeRefusals(tx, sub.order.paymentMethodType, [sub])).get(sub.id);
      if (refusal) {
        throw new AppError('DISPUTE_NOT_ALLOWED', 409, {
          detail: DISPUTE_REFUSAL_TEXT[refusal],
          extra: { reason: refusal },
        });
      }

      const deadline = new Date(Date.now() + DISPUTE_SELLER_SLA_HOURS * 3_600_000);
      const created = await tx.disputeCase.create({
        data: {
          caseNumber: makeCaseNumber(),
          orderId: sub.orderId,
          subOrderId: sub.id,
          buyerAccountId,
          sellerId: sub.sellerId,
          claimReason: input.claimReason,
          disputedAmountMinor: sub.totalMinor,
          status: 'seller_response_pending',
          sellerDeadlineAt: deadline,
          messages: {
            create: {
              senderAccountId: buyerAccountId,
              senderRole: 'buyer',
              body: input.message,
              attachmentKeys: input.attachmentKeys,
            },
          },
        },
      });

      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'dispute_case',
          aggregateId: created.id,
          eventType: DomainEvent.DISPUTE_OPENED,
          payload: {
            disputeId: created.id,
            caseNumber: created.caseNumber,
            subOrderId: created.subOrderId,
            sellerId: created.sellerId,
            buyerAccountId,
            orderNumber: sub.order.orderNumber,
          },
        },
      });

      return {
        id: created.id,
        caseNumber: created.caseNumber,
        status: created.status,
        disputedAmountMinor: Number(created.disputedAmountMinor),
        sellerDeadlineAt: created.sellerDeadlineAt.toISOString(),
        createdAt: created.createdAt.toISOString(),
      };
    });
  }

  async listBuyerDisputes(buyerAccountId: string) {
    const rows = await this.prisma.disputeCase.findMany({
      where: { buyerAccountId },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return rows.map((d) => ({
      id: d.id,
      caseNumber: d.caseNumber,
      subOrderId: d.subOrderId,
      claimReason: d.claimReason,
      disputedAmountMinor: Number(d.disputedAmountMinor),
      status: d.status,
      sellerDeadlineAt: d.sellerDeadlineAt.toISOString(),
      resolutionSummary: d.resolutionSummary,
      createdAt: d.createdAt.toISOString(),
    }));
  }

  async withdrawDispute(buyerAccountId: string, disputeId: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${disputeId}::uuid FOR UPDATE`,
      );
      const d = await tx.disputeCase.findUnique({ where: { id: disputeId } });
      if (!d || d.buyerAccountId !== buyerAccountId) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Dispute not found' });
      }
      if (d.status !== 'opened' && d.status !== 'seller_response_pending') {
        throw AppError.conflict('CONFLICT', 'Dispute can no longer be withdrawn');
      }
      const res = await tx.disputeCase.update({
        where: { id: disputeId },
        data: { status: 'withdrawn' },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'dispute_case',
          aggregateId: disputeId,
          eventType: DomainEvent.DISPUTE_WITHDRAWN,
          payload: { disputeId, caseNumber: d.caseNumber, subOrderId: d.subOrderId },
        },
      });
      return res;
    });
    return { id: updated.id, status: updated.status };
  }

  async listSellerDisputes(actor: Actor, params: { cursor?: string } = {}) {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true },
    });
    if (!seller || seller.status !== 'approved') {
      throw AppError.forbidden('FORBIDDEN', 'Approved seller account required');
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_RETURNS_MANAGE);

    const take = 20;
    const rows = await this.prisma.disputeCase.findMany({
      where: { sellerId: seller.id, ...afterCursor(params.cursor).where },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...afterCursor(params.cursor).page,
    });
    const pageRows = rows.slice(0, take);
    const items = pageRows.map((d) => ({
      id: d.id,
      caseNumber: d.caseNumber,
      subOrderId: d.subOrderId,
      claimReason: d.claimReason,
      disputedAmountMinor: Number(d.disputedAmountMinor),
      status: d.status,
      sellerDeadlineAt: d.sellerDeadlineAt.toISOString(),
      resolutionSummary: d.resolutionSummary,
      createdAt: d.createdAt.toISOString(),
      messages: d.messages.map((m) => ({
        id: m.id,
        senderRole: m.senderRole,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      })),
    }));
    return { items, nextCursor: rows.length > take ? (pageRows.at(-1)?.id ?? null) : null };
  }

  async respondToDispute(actor: Actor, disputeId: string, rawInput: unknown) {
    const parsed = postDisputeMessageInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid response');
    }
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true },
    });
    if (!seller || seller.status !== 'approved') {
      throw AppError.forbidden('FORBIDDEN', 'Approved seller account required');
    }
    assertMemberCan(actor, seller.id, Permission.SELLER_RETURNS_MANAGE);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${disputeId}::uuid FOR UPDATE`,
      );
      const d = await tx.disputeCase.findUnique({ where: { id: disputeId } });
      if (!d || d.sellerId !== seller.id) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Dispute not found' });
      }
      if (
        d.status !== 'opened' &&
        d.status !== 'seller_response_pending' &&
        d.status !== 'under_review'
      ) {
        throw AppError.conflict('CONFLICT', 'Dispute is already closed');
      }

      const nextStatus =
        d.status === 'seller_response_pending' || d.status === 'opened' ? 'under_review' : d.status;

      await tx.disputeMessage.create({
        data: {
          disputeId,
          senderAccountId: actor.accountId,
          senderRole: 'seller',
          body: parsed.data.body,
          attachmentKeys: parsed.data.attachmentKeys,
        },
      });
      const res = await tx.disputeCase.update({
        where: { id: disputeId },
        data: { status: nextStatus },
      });
      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'dispute_case',
          aggregateId: disputeId,
          eventType: DomainEvent.DISPUTE_RESPONDED,
          payload: { disputeId, caseNumber: d.caseNumber, status: nextStatus },
        },
      });
      return res;
    });

    return { id: updated.id, status: updated.status };
  }

  async listAdminDisputes(params: { status?: string; cursor?: string }) {
    const parsedStatus = disputeStatusSchema.safeParse(params.status);
    const take = 20;
    const rows = await this.prisma.disputeCase.findMany({
      where: {
        status: parsedStatus.success
          ? parsedStatus.data
          : { in: ['opened', 'seller_response_pending', 'under_review'] },
        ...afterCursor(params.cursor).where,
      },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: [{ sellerDeadlineAt: 'asc' }, { id: 'asc' }],
      take: take + 1,
      ...afterCursor(params.cursor).page,
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;
    const returnCases = await this.returnCases(pageRows);

    return {
      items: pageRows.map((d) => ({
        id: d.id,
        caseNumber: d.caseNumber,
        orderId: d.orderId,
        subOrderId: d.subOrderId,
        claimReason: d.claimReason,
        disputedAmountMinor: Number(d.disputedAmountMinor),
        status: d.status,
        sellerDeadlineAt: d.sellerDeadlineAt.toISOString(),
        resolutionSummary: d.resolutionSummary,
        createdAt: d.createdAt.toISOString(),
        messages: d.messages.map((m) => ({
          id: m.id,
          senderRole: m.senderRole,
          body: m.body,
          createdAt: m.createdAt.toISOString(),
        })),
        returnCase: d.returnId ? (returnCases.get(d.returnId) ?? null) : null,
      })),
      nextCursor,
    };
  }

  /** plan/47 RT5 (RT-T17): the returns behind `return_rejected` cases, both sides' evidence. */
  private async returnCases(
    rows: readonly { returnId: string | null }[],
  ): Promise<Map<string, AdminDisputeReturn>> {
    const ids = rows.flatMap((r) => (r.returnId ? [r.returnId] : []));
    if (ids.length === 0) return new Map();
    const returns = await this.prisma.returnRequest.findMany({
      where: { id: { in: ids } },
      include: {
        lines: {
          include: { orderLine: { select: { titleSnapshot: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    const entries = await Promise.all(
      returns.map(
        async (r): Promise<[string, AdminDisputeReturn]> => [
          r.id,
          {
            id: r.id,
            returnNumber: r.returnNumber,
            status: r.status,
            reasonKind: r.reasonKind,
            resolution: r.resolution,
            lines: await Promise.all(
              r.lines.map(async (l) => ({
                id: l.id,
                title: lineTitle(l.orderLine.titleSnapshot),
                qty: l.qty,
                reason: l.reason,
                note: l.note,
                photos: l.photos,
                inspection: l.inspection,
                inspectionNote: l.inspectionNote,
                inspectionPhotos: l.inspectionPhotos,
                photoUrls: await this.viewUrls(l.photos),
                inspectionPhotoUrls: await this.viewUrls(l.inspectionPhotos),
              })),
            ),
          },
        ],
      ),
    );
    return new Map(entries);
  }

  async adjudicateDispute(
    staffAccountId: string,
    disputeId: string,
    rawInput: unknown,
    meta: { ip?: string; correlationId?: string },
  ) {
    const parsed = adjudicateDisputeInputSchema.safeParse(rawInput);
    if (!parsed.success) {
      throwZodValidation(parsed.error, parsed.error.issues[0]?.message ?? 'Invalid adjudication');
    }
    const { decision, resolutionSummary } = parsed.data;

    const { result, refundCall } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "review"."dispute_case" WHERE "id" = ${disputeId}::uuid FOR UPDATE`,
      );
      const d = await tx.disputeCase.findUnique({ where: { id: disputeId } });
      if (!d) {
        throw new AppError('NOT_FOUND', 404, { detail: 'Dispute not found' });
      }
      if (
        d.status !== 'opened' &&
        d.status !== 'seller_response_pending' &&
        d.status !== 'under_review'
      ) {
        throw AppError.conflict('CONFLICT', 'Dispute is already resolved');
      }

      // plan/47 RT5 (RT-P10): an escalated return; the return follows the decision. No COD limit:
      // cash on delivery is paid back to the wallet (RT-D4).
      if (d.claimReason === 'return_rejected') {
        if (!d.returnId) throw new AppError('INVALID_STATE', 409, { detail: 'no return linked' });
        const returnCall = await this.paymentOps.decideReturnEscalation(
          tx,
          d.returnId,
          decision === 'resolved_refund' ? 'refund' : 'uphold',
          staffAccountId,
        );
        await tx.disputeMessage.create({
          data: {
            disputeId,
            senderAccountId: staffAccountId,
            senderRole: 'staff',
            body: resolutionSummary,
          },
        });
        const resolved = await tx.disputeCase.update({
          where: { id: disputeId },
          data: { status: decision, adjudicatorAccountId: staffAccountId, resolutionSummary },
        });
        // The return events notify buyer and seller (plan/47 RT-T18); no dispute mail on top.
        return {
          result: { id: resolved.id, status: resolved.status, before: d.status },
          refundCall: returnCall,
        };
      }

      if (decision === 'resolved_refund') {
        // Cash on delivery: nothing to pay back by card; beginRefund would return null and the
        // case would read "refunded" with no money moved.
        const order = await tx.order.findUnique({
          where: { id: d.orderId },
          select: { paymentMethodType: true },
        });
        if (order?.paymentMethodType !== 'card') {
          throw new AppError('DISPUTE_NOT_ALLOWED', 409, {
            detail: 'No card refund is possible for a cash on delivery parcel; settle it by hand',
            extra: { reason: 'not_card' },
          });
        }
      }
      const call =
        decision === 'resolved_refund'
          ? await this.paymentOps.beginRefund(tx, d.subOrderId, 'full')
          : null;

      await tx.disputeMessage.create({
        data: {
          disputeId,
          senderAccountId: staffAccountId,
          senderRole: 'staff',
          body: resolutionSummary,
        },
      });

      const updated = await tx.disputeCase.update({
        where: { id: disputeId },
        data: {
          status: decision,
          adjudicatorAccountId: staffAccountId,
          resolutionSummary,
        },
      });

      await tx.reviewOutbox.create({
        data: {
          aggregateType: 'dispute_case',
          aggregateId: disputeId,
          eventType: DomainEvent.DISPUTE_RESOLVED,
          payload: {
            disputeId,
            caseNumber: d.caseNumber,
            subOrderId: d.subOrderId,
            decision,
          },
        },
      });

      return {
        result: { id: updated.id, status: updated.status, before: d.status },
        refundCall: call,
      };
    });

    if (refundCall) {
      await this.paymentOps.finishRefund(refundCall, {
        type: 'staff',
        accountId: staffAccountId,
      });
    }

    await this.audit.record({
      actorAccountId: staffAccountId,
      action: 'dispute.adjudicated',
      targetType: 'dispute_case',
      targetId: disputeId,
      before: { status: result.before },
      after: { status: result.status },
      reason: resolutionSummary,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.correlationId ? { correlationId: meta.correlationId } : {}),
    });

    return { id: result.id, status: result.status };
  }
}
