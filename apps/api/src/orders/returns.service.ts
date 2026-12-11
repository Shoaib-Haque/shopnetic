import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  reasonKindFor,
  type AdminReturnListItem,
  type AdminReturnListQuery,
  type AdminReturnView,
  type BuyerReturnView,
  type CreateReturnRequest,
  type InspectReturnRequest,
  type ParcelReturnSummary,
  type RefundBreakdown,
  type ReturnRefundState,
  type ReturnNotAllowedReason,
  type ReturnPreviewRequest,
  type ReturnReasonKind,
  type SellerReturnListItem,
  type SellerReturnListQuery,
  type SellerReturnView,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  providerShippingTax,
  returnCommittedStock,
  returnLineItemTaxes,
  returnRefundPreview,
  splitTax,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { StorageService } from '../storage/storage.service.js';
import { generateDeliveryCode } from './delivery-code.service.js';
import { generateReturnNumber } from './return-number.js';

const OPEN_DISPUTE_STATUSES = ['opened', 'seller_response_pending', 'under_review'] as const;
const SELLER_COMING_STATUSES = ['approved', 'pickup_assigned', 'in_transit'] as const;
const SELLER_DECIDED_STATUSES = [
  'accepted',
  'rejected',
  'under_review',
  'sending_back',
  'refunded',
  'replacement_sent',
  'closed',
] as const;
const ALLOWED_INSPECTION_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function lineTitle(snapshot: unknown): string {
  if (snapshot && typeof snapshot === 'object') {
    const rec = snapshot as Record<string, unknown>;
    if (typeof rec['en'] === 'string' && rec['en']) return rec['en'];
    for (const v of Object.values(rec)) {
      if (typeof v === 'string' && v) return v;
    }
  }
  return 'Item';
}

function throwNotAllowed(reason: ReturnNotAllowedReason): never {
  throw new AppError('RETURN_NOT_ALLOWED', 409, {
    detail: `Return not allowed: ${reason}`,
    extra: { reason },
  });
}

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly shipping: ShippingPriceService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly payments: PaymentOperationsService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private windowDays(): number {
    return this.env.RETURN_WINDOW_DAYS ?? 14;
  }

  private decryptCode(encrypted: string | null): string | null {
    if (!encrypted) return null;
    try {
      return this.secretBox.decrypt(encrypted);
    } catch {
      return null;
    }
  }

  private computeParcelBreakdown(
    sub: {
      itemsSubtotalMinor: bigint;
      platformDiscountMinor: bigint;
      sellerDiscountMinor: bigint;
      pointsDiscountMinor: bigint;
      shippingMinor: bigint;
      platformShippingDiscountMinor: bigint;
      sellerShippingDiscountMinor: bigint;
      taxMinor: bigint;
      shippingTaxMinor: bigint;
      taxCalculationRef: string | null;
      totalMinor: bigint;
      lines: {
        id: string;
        qty: number;
        lineTotalMinor: bigint;
        platformDiscountMinor: bigint;
        sellerDiscountMinor: bigint;
        taxMinor: bigint;
      }[];
    },
    requested: readonly { orderLineId: string; qty: number }[],
    reasonKind: ReturnReasonKind,
    pickupFeeConfigMinor: bigint,
  ): RefundBreakdown {
    const provShipTax = providerShippingTax(sub);
    const taxSplit = splitTax({
      itemsMinor: sub.itemsSubtotalMinor,
      platformDiscountMinor: sub.platformDiscountMinor,
      pointsDiscountMinor: sub.pointsDiscountMinor,
      sellerDiscountMinor: sub.sellerDiscountMinor,
      shippingMinor: sub.shippingMinor,
      platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
      sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
      taxMinor: sub.taxMinor,
      shippingTaxMinor: provShipTax,
      totalMinor: sub.totalMinor,
    });

    const lineById = new Map(sub.lines.map((l) => [l.id, l]));

    // Item-only tax per line: with Stripe Tax each line keeps its own tax (lines can be taxed
    // differently); without it, a proportional split (plan/47 RT-T7).
    const itemTaxByLineId = returnLineItemTaxes(
      {
        itemsSubtotalMinor: sub.itemsSubtotalMinor,
        itemsTaxMinor: taxSplit.itemsTaxMinor,
        shippingTaxMinor: taxSplit.shippingTaxMinor,
      },
      sub.lines.map((l) => ({
        id: l.id,
        lineTotalMinor: l.lineTotalMinor,
        netItemsMinor: l.lineTotalMinor - l.platformDiscountMinor - l.sellerDiscountMinor,
        taxMinor: l.taxMinor,
      })),
      provShipTax !== null,
    );

    const seenPreviewIds = new Set<string>();
    const reqByLineId = new Map<string, number>();
    for (const r of requested) {
      if (seenPreviewIds.has(r.orderLineId)) {
        throw AppError.validation(
          [{ field: 'lines', rule: 'duplicate', message: 'errors.field.invalid' }],
          'Duplicate order line in return preview',
        );
      }
      seenPreviewIds.add(r.orderLineId);
      reqByLineId.set(r.orderLineId, r.qty);
    }
    const isWholeParcel =
      sub.lines.length > 0 && sub.lines.every((l) => reqByLineId.get(l.id) === l.qty);

    const previewLines = requested.map((r) => {
      const l = lineById.get(r.orderLineId);
      if (!l) {
        throw AppError.validation(
          [{ field: 'lines', rule: 'invalid', message: 'errors.field.invalid' }],
          'Order line does not belong to this parcel',
        );
      }
      if (r.qty > l.qty) {
        throw AppError.validation(
          [{ field: 'qty', rule: 'max', message: 'errors.field.too_big' }],
          `Requested quantity (${r.qty}) exceeds ordered quantity (${l.qty})`,
        );
      }
      return {
        qty: r.qty,
        lineQty: l.qty,
        lineTotalMinor: l.lineTotalMinor,
        platformDiscountMinor: l.platformDiscountMinor,
        sellerDiscountMinor: l.sellerDiscountMinor,
        itemTaxMinor: itemTaxByLineId.get(l.id) ?? 0n,
      };
    });

    const preview = returnRefundPreview(
      {
        shippingMinor: sub.shippingMinor,
        platformShippingDiscountMinor: sub.platformShippingDiscountMinor,
        sellerShippingDiscountMinor: sub.sellerShippingDiscountMinor,
        shippingTaxMinor: taxSplit.shippingTaxMinor,
      },
      previewLines,
      reasonKind,
      isWholeParcel,
      pickupFeeConfigMinor,
    );

    return {
      itemsMinor: Number(preview.itemsMinor),
      itemTaxMinor: Number(preview.itemTaxMinor),
      shippingMinor: Number(preview.shippingMinor),
      shippingTaxMinor: Number(preview.shippingTaxMinor),
      pickupFeeMinor: Number(preview.pickupFeeMinor),
      walletPartMinor: 0,
      totalMinor: Number(preview.totalMinor),
    };
  }

  async previewBuyerReturn(
    buyerAccountId: string,
    orderNumber: string,
    subOrderId: string,
    body: ReturnPreviewRequest,
  ): Promise<RefundBreakdown> {
    const sub = await this.prisma.subOrder.findUnique({
      where: { id: subOrderId },
      include: {
        order: { select: { accountId: true, orderNumber: true } },
        lines: true,
      },
    });
    if (!sub || sub.order.orderNumber !== orderNumber || sub.order.accountId !== buyerAccountId) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'Parcel not found' });
    }
    const shipCfg = await this.shipping.getPrice();
    return this.computeParcelBreakdown(sub, body.lines, body.reasonKind, shipCfg.flatRateMinor);
  }

  async createBuyerReturn(
    buyerAccountId: string,
    orderNumber: string,
    subOrderId: string,
    body: CreateReturnRequest,
  ): Promise<BuyerReturnView> {
    const shipCfg = await this.shipping.getPrice();
    const now = new Date();

    // Validate photo keys belong to this buyer (before transaction)
    for (const line of body.lines) {
      for (const key of line.photos) {
        const expectedPrefix = `returns/${buyerAccountId}/`;
        if (!key.startsWith(expectedPrefix) || key.includes('..')) {
          throw AppError.validation(
            [{ field: 'photos', rule: 'invalid', message: 'errors.field.invalid' }],
            'Invalid return photo key',
          );
        }
        if (this.storage && !(await this.storage.fileExists(key))) {
          throw AppError.validation(
            [{ field: 'photos', rule: 'invalid', message: 'errors.field.invalid' }],
            'Uploaded return photo not found',
          );
        }
      }
    }

    const createdId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."sub_order" WHERE "id" = ${subOrderId}::uuid FOR UPDATE`,
      );

      const sub = await tx.subOrder.findUnique({
        where: { id: subOrderId },
        include: {
          order: { select: { id: true, accountId: true, orderNumber: true } },
          lines: true,
          returnRequests: {
            include: { lines: true },
          },
        },
      });
      if (!sub || sub.order.orderNumber !== orderNumber || sub.order.accountId !== buyerAccountId) {
        throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'Parcel not found' });
      }

      if (sub.status !== 'delivered' || sub.deliveredAt === null) {
        throwNotAllowed('not_delivered');
      }

      const deadlineMs = sub.deliveredAt.getTime() + this.windowDays() * 86_400_000;
      if (now.getTime() > deadlineMs) {
        throwNotAllowed('window_closed');
      }

      const openDispute = await tx.disputeCase.findFirst({
        where: { subOrderId, status: { in: [...OPEN_DISPUTE_STATUSES] } },
        select: { id: true },
      });
      if (openDispute) {
        throwNotAllowed('dispute_open');
      }

      // Build map of existing lines and already-returned quantities
      const orderLineMap = new Map(sub.lines.map((l) => [l.id, l]));
      const returnedQtyByLine = new Map<string, number>();
      const openLineIds = new Set<string>();
      for (const ret of sub.returnRequests) {
        if (ret.status === 'cancelled') continue;
        for (const rl of ret.lines) {
          returnedQtyByLine.set(
            rl.orderLineId,
            (returnedQtyByLine.get(rl.orderLineId) ?? 0) + rl.qty,
          );
          if (rl.isOpen) openLineIds.add(rl.orderLineId);
        }
      }

      const seenLineIds = new Set<string>();
      const reasonKinds = new Set<ReturnReasonKind>();

      for (const reqLine of body.lines) {
        if (seenLineIds.has(reqLine.orderLineId)) {
          throw AppError.validation(
            [{ field: 'lines', rule: 'duplicate', message: 'errors.field.invalid' }],
            'Duplicate order line in return request',
          );
        }
        seenLineIds.add(reqLine.orderLineId);

        const ol = orderLineMap.get(reqLine.orderLineId);
        if (!ol) {
          throw AppError.validation(
            [{ field: 'lines', rule: 'invalid', message: 'errors.field.invalid' }],
            'Order line does not belong to this parcel',
          );
        }

        if (openLineIds.has(ol.id)) {
          throwNotAllowed('already_returned');
        }
        const usedQty = returnedQtyByLine.get(ol.id) ?? 0;
        const remaining = ol.qty - usedQty;
        if (remaining <= 0) {
          throwNotAllowed('already_returned');
        }
        if (reqLine.qty > remaining) {
          throw AppError.validation(
            [{ field: 'qty', rule: 'max', message: 'errors.field.too_big' }],
            `Requested quantity (${reqLine.qty}) exceeds remaining returnable quantity (${remaining})`,
          );
        }

        const rk = reasonKindFor(reqLine.reason);
        reasonKinds.add(rk);
        if (rk === 'changed_mind' && !ol.changedMindReturnable) {
          throwNotAllowed('not_returnable');
        }
      }

      if (reasonKinds.size > 1) {
        throw AppError.validation(
          [{ field: 'lines', rule: 'mixed_reasons', message: 'errors.field.invalid' }],
          'Cannot mix seller-fault and changed-mind reasons in one return request',
        );
      }
      const reasonKind: ReturnReasonKind = reasonKinds.has('changed_mind')
        ? 'changed_mind'
        : 'seller_fault';

      if (body.resolution === 'replace') {
        if (reasonKind !== 'seller_fault') {
          throw AppError.validation(
            [{ field: 'resolution', rule: 'invalid', message: 'errors.field.invalid' }],
            'Replacement is only offered for seller-fault reasons',
          );
        }

        // RT-D9: one replacement per item (this parcel cannot itself be a replacement parcel)
        const wasReplacement = await tx.returnRequest.findFirst({
          where: { replacementSubOrderId: sub.id },
          select: { id: true },
        });
        if (wasReplacement) {
          throwNotAllowed('already_returned');
        }

        // RT-D9: replacement offered only when the offer has stock for every line
        const offerIds = body.lines.map((l) => orderLineMap.get(l.orderLineId)!.offerId);
        const offers = await tx.offer.findMany({
          where: { id: { in: offerIds }, deletedAt: null },
          include: { stocks: true },
        });
        const offerById = new Map(offers.map((o) => [o.id, o]));
        for (const reqLine of body.lines) {
          const ol = orderLineMap.get(reqLine.orderLineId)!;
          const offer = offerById.get(ol.offerId);
          const available = (offer?.stocks ?? []).reduce(
            (sum, s) => sum + Math.max(0, s.onHand - s.reserved),
            0,
          );
          if (!offer || offer.status !== 'active' || available < reqLine.qty) {
            throw AppError.validation(
              [
                {
                  field: 'resolution',
                  rule: 'out_of_stock',
                  message: 'errors.return.replace_out_of_stock',
                },
              ],
              'Item is out of stock for replacement',
            );
          }
        }
      }

      const breakdown = this.computeParcelBreakdown(
        sub,
        body.lines.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
        reasonKind,
        shipCfg.flatRateMinor,
      );

      const code = generateDeliveryCode();
      const returnNumber = generateReturnNumber(now);
      const pickupFeeMinor =
        reasonKind === 'changed_mind' ? BigInt(breakdown.pickupFeeMinor) : shipCfg.flatRateMinor;

      const created = await tx.returnRequest.create({
        data: {
          returnNumber,
          orderId: sub.orderId,
          subOrderId: sub.id,
          buyerAccountId,
          sellerId: sub.sellerId,
          status: 'approved',
          resolution: body.resolution,
          reasonKind,
          returnCodeHash: this.secretBox.encrypt(code),
          pickupFeeMinor,
          pickupFeePayer: reasonKind === 'changed_mind' ? 'buyer' : 'seller',
          approvedAt: now,
          lines: {
            create: body.lines.map((l) => ({
              orderLineId: l.orderLineId,
              qty: l.qty,
              reason: l.reason,
              note: l.note ?? null,
              photos: l.photos,
              isOpen: true,
            })),
          },
          events: {
            create: [
              {
                type: 'return.requested',
                payload: { resolution: body.resolution, reasonKind },
                actorType: 'buyer',
                actorAccountId: buyerAccountId,
              },
              {
                type: 'return.approved',
                payload: { autoApproved: true },
                actorType: 'system',
              },
            ],
          },
        },
      });

      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: created.id,
          eventType: DomainEvent.RETURN_REQUESTED,
          payload: {
            orderId: sub.orderId,
            subOrderId: sub.id,
            returnId: created.id,
            returnNumber: created.returnNumber,
            reasonSummary: body.lines.map((l) => l.reason).join(', '),
          },
        },
      });

      return created.id;
    });

    const row = await this.prisma.returnRequest.findUniqueOrThrow({
      where: { id: createdId },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        attempts: { orderBy: { attemptNo: 'asc' } },
        subOrder: { include: { lines: true } },
      },
    });
    return this.toBuyerView(row, shipCfg.flatRateMinor, await this.refundOf(row));
  }

  async getBuyerReturn(buyerAccountId: string, returnNumber: string): Promise<BuyerReturnView> {
    const row = await this.prisma.returnRequest.findFirst({
      where: { returnNumber, buyerAccountId },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        attempts: { orderBy: { attemptNo: 'asc' } },
        subOrder: { include: { lines: true } },
      },
    });
    if (!row) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const shipCfg = await this.shipping.getPrice();
    return this.toBuyerView(row, shipCfg.flatRateMinor, await this.refundOf(row));
  }

  async cancelBuyerReturn(buyerAccountId: string, returnNumber: string): Promise<BuyerReturnView> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ret = await tx.returnRequest.findFirst({
        where: { returnNumber, buyerAccountId },
        select: { id: true },
      });
      if (!ret) {
        throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${ret.id}::uuid FOR UPDATE`,
      );
      const locked = await tx.returnRequest.findUniqueOrThrow({
        where: { id: ret.id },
        select: { id: true, status: true, orderId: true, subOrderId: true, returnNumber: true },
      });
      if (locked.status !== 'approved') {
        throw new AppError('INVALID_STATE', 409, {
          detail: 'Return can only be cancelled before pickup',
        });
      }

      await tx.returnRequest.update({
        where: { id: locked.id },
        data: { status: 'cancelled', cancelledAt: now },
      });
      await tx.returnLine.updateMany({
        where: { returnId: locked.id, isOpen: true },
        data: { isOpen: false },
      });
      await tx.returnEvent.create({
        data: {
          returnId: locked.id,
          type: 'return.cancelled',
          payload: {},
          actorType: 'buyer',
          actorAccountId: buyerAccountId,
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: locked.id,
          eventType: DomainEvent.RETURN_CANCELLED,
          payload: {
            orderId: locked.orderId,
            subOrderId: locked.subOrderId,
            returnId: locked.id,
            returnNumber: locked.returnNumber,
          },
        },
      });
    });

    return this.getBuyerReturn(buyerAccountId, returnNumber);
  }

  async listSellerReturns(
    actor: Actor,
    query: SellerReturnListQuery,
  ): Promise<{ data: SellerReturnListItem[]; nextCursor: string | null }> {
    const sellerId = await this.sellerIdOf(actor);
    const tabFilter: Prisma.ReturnRequestWhereInput =
      query.tab === 'coming'
        ? { status: { in: [...SELLER_COMING_STATUSES] } }
        : query.tab === 'to_inspect'
          ? { status: 'received' }
          : query.tab === 'decided'
            ? { status: { in: [...SELLER_DECIDED_STATUSES] } }
            : {};
    const where: Prisma.ReturnRequestWhereInput = {
      sellerId,
      ...tabFilter,
    };
    const rows = await this.prisma.returnRequest.findMany({
      where,
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        order: { select: { orderNumber: true } },
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      data: slice.map((r) => ({
        id: r.id,
        returnNumber: r.returnNumber,
        orderNumber: r.order.orderNumber,
        subOrderId: r.subOrderId,
        status: r.status,
        resolution: r.resolution,
        reasonKind: r.reasonKind,
        itemCount: r.lines.reduce((s, l) => s + l.qty, 0),
        rejectedLinesCount: r.lines.filter((l) => l.inspection === 'rejected').length,
        sellerDeadlineAt: r.sellerDeadlineAt?.toISOString() ?? null,
        firstItemTitle: lineTitle(r.lines[0]?.orderLine.titleSnapshot),
        firstReason: r.lines[0]?.reason ?? 'damaged',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      nextCursor: hasMore ? (slice[slice.length - 1]?.id ?? null) : null,
    };
  }

  async getSellerReturn(actor: Actor, returnNumber: string): Promise<SellerReturnView> {
    const sellerId = await this.sellerIdOf(actor);
    const row = await this.prisma.returnRequest.findFirst({
      where: { returnNumber, sellerId },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        attempts: { orderBy: { attemptNo: 'asc' } },
      },
    });
    if (!row) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const stored = await this.refundOf(row);
    return {
      refund: stored.refund,
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      subOrderId: row.subOrderId,
      status: row.status,
      resolution: row.resolution,
      reasonKind: row.reasonKind,
      pickupFeeMinor: Number(row.pickupFeeMinor),
      pickupFeePayer: row.pickupFeePayer,
      assignedTo: row.assignedTo,
      attemptCount: row.attemptCount,
      rejectedLinesCount: row.lines.filter((l) => l.inspection === 'rejected').length,
      sellerDeadlineAt: row.sellerDeadlineAt?.toISOString() ?? null,
      escalationDeadlineAt: row.escalationDeadlineAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
      receivedAt: row.receivedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lines: row.lines.map((l) => ({
        id: l.id,
        orderLineId: l.orderLineId,
        title: lineTitle(l.orderLine.titleSnapshot),
        qty: l.qty,
        reason: l.reason,
        note: l.note,
        photos: l.photos,
        inspection: l.inspection,
        inspectionNote: l.inspectionNote,
        inspectionPhotos: l.inspectionPhotos,
      })),
      events: row.events.map((e) => ({
        id: e.id,
        type: e.type,
        payload: (e.payload && typeof e.payload === 'object' ? e.payload : {}) as Record<
          string,
          unknown
        >,
        actorType: e.actorType,
        createdAt: e.createdAt.toISOString(),
      })),
      attempts: row.attempts.map((a) => ({
        id: a.id,
        attemptNo: a.attemptNo,
        reason: a.reason,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async createSellerUploadUrl(actor: Actor, fileName: string, contentType: string) {
    if (!ALLOWED_INSPECTION_PHOTO_TYPES.has(contentType)) {
      throw AppError.validation(
        [{ field: 'contentType', rule: 'custom', message: 'errors.field.invalid_type' }],
        'Only JPEG, PNG, and WebP photos are supported',
      );
    }
    if (!this.storage) {
      throw new AppError('INTERNAL', 500, { detail: 'Storage service unavailable' });
    }
    return this.storage.createUploadUrl({
      ownerType: 'returns',
      ownerId: actor.accountId,
      fileName,
      contentType,
      customPrefix: 'returns',
    });
  }

  async inspectSellerReturn(
    actor: Actor,
    returnNumber: string,
    body: InspectReturnRequest,
  ): Promise<SellerReturnView> {
    const sellerId = await this.sellerIdOf(actor);
    const now = new Date();

    for (const l of body.lines) {
      if (l.inspection === 'rejected') {
        for (const key of l.photos) {
          const expectedPrefix = `returns/${actor.accountId}/`;
          if (!key.startsWith(expectedPrefix) || key.includes('..')) {
            throw AppError.validation(
              [{ field: 'photos', rule: 'invalid', message: 'errors.field.invalid' }],
              'Invalid inspection photo key',
            );
          }
          if (this.storage && !(await this.storage.fileExists(key))) {
            throw AppError.validation(
              [{ field: 'photos', rule: 'invalid', message: 'errors.field.invalid' }],
              'Uploaded inspection photo not found',
            );
          }
        }
      }
    }

    const refundCall = await this.prisma.$transaction(async (tx) => {
      const target = await tx.returnRequest.findFirst({
        where: { returnNumber, sellerId },
        select: { id: true },
      });
      if (!target) {
        throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${target.id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUniqueOrThrow({
        where: { id: target.id },
        include: {
          order: { select: { checkoutSessionId: true } },
          lines: { include: { orderLine: { select: { offerId: true } } } },
        },
      });
      if (ret.status !== 'received') {
        throw new AppError('INVALID_STATE', 409, {
          detail: `Return is ${ret.status} and cannot be inspected`,
        });
      }
      if (ret.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'Return was updated; reload and try again');
      }

      const lineById = new Map(ret.lines.map((l) => [l.id, l]));
      const seenIds = new Set<string>();
      for (const item of body.lines) {
        if (seenIds.has(item.returnLineId)) {
          throw AppError.validation(
            [{ field: 'lines', rule: 'duplicate', message: 'errors.field.invalid' }],
            'Duplicate return line in inspection',
          );
        }
        seenIds.add(item.returnLineId);
        if (!lineById.has(item.returnLineId)) {
          throw AppError.validation(
            [{ field: 'lines', rule: 'invalid', message: 'errors.field.invalid' }],
            'Return line does not belong to this return',
          );
        }
      }
      if (seenIds.size !== ret.lines.length) {
        throw AppError.validation(
          [{ field: 'lines', rule: 'incomplete', message: 'errors.field.required' }],
          'Every return line must be inspected',
        );
      }

      const resellableQtyByOffer = new Map<string, number>();
      let acceptedCount = 0;
      let rejectedCount = 0;

      for (const item of body.lines) {
        const line = lineById.get(item.returnLineId)!;
        await tx.returnLine.update({
          where: { id: line.id },
          data: {
            inspection: item.inspection,
            inspectionNote: item.inspection === 'rejected' ? (item.note ?? null) : null,
            inspectionPhotos: item.inspection === 'rejected' ? item.photos : [],
          },
        });
        if (item.inspection === 'resellable') {
          acceptedCount += 1;
          resellableQtyByOffer.set(
            line.orderLine.offerId,
            (resellableQtyByOffer.get(line.orderLine.offerId) ?? 0) + line.qty,
          );
        } else if (item.inspection === 'damaged') {
          acceptedCount += 1;
        } else {
          rejectedCount += 1;
        }
      }

      if (resellableQtyByOffer.size > 0) {
        await returnCommittedStock(
          tx,
          ret.order.checkoutSessionId,
          [...resellableQtyByOffer.keys()],
          resellableQtyByOffer,
        );
      }

      const nextStatus = acceptedCount === 0 ? 'rejected' : 'accepted';
      const escalationDeadlineAt =
        rejectedCount > 0 ? new Date(now.getTime() + 7 * 86_400_000) : null;
      const outcome =
        acceptedCount === 0 ? 'rejected' : rejectedCount > 0 ? 'partly_rejected' : 'accepted';

      await tx.returnRequest.update({
        where: { id: ret.id },
        data: {
          status: nextStatus,
          decidedAt: now,
          escalationDeadlineAt,
        },
      });

      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.inspected',
          payload: { status: nextStatus, outcome, acceptedCount, rejectedCount },
          actorType: 'seller',
          actorAccountId: actor.accountId,
        },
      });

      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: ret.id,
          eventType: DomainEvent.RETURN_INSPECTED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: ret.id,
            returnNumber: ret.returnNumber,
            outcome,
          },
        },
      });

      // plan/47 RT-T8: the card refund is written with the acceptance; paid after the commit.
      return nextStatus === 'accepted' ? this.payments.beginReturnRefund(tx, ret.id) : null;
    });
    if (refundCall) {
      await this.payments.finishRefund(refundCall, { type: 'seller', accountId: actor.accountId });
    }

    return this.getSellerReturn(actor, returnNumber);
  }

  async listAdminReturns(
    query: AdminReturnListQuery,
  ): Promise<{ data: AdminReturnListItem[]; nextCursor: string | null }> {
    const where: Prisma.ReturnRequestWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(query.reasonKind ? { reasonKind: query.reasonKind } : {}),
    };
    const rows = await this.prisma.returnRequest.findMany({
      where,
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        order: { select: { orderNumber: true } },
        subOrder: { select: { sellerNameSnapshot: true } },
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    return {
      data: slice.map((r) => ({
        id: r.id,
        returnNumber: r.returnNumber,
        orderNumber: r.order.orderNumber,
        subOrderId: r.subOrderId,
        buyerAccountId: r.buyerAccountId,
        sellerId: r.sellerId,
        sellerName: r.subOrder.sellerNameSnapshot,
        status: r.status,
        resolution: r.resolution,
        reasonKind: r.reasonKind,
        itemCount: r.lines.reduce((s, l) => s + l.qty, 0),
        firstItemTitle: lineTitle(r.lines[0]?.orderLine.titleSnapshot),
        firstReason: r.lines[0]?.reason ?? 'damaged',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      nextCursor: hasMore ? (slice[slice.length - 1]?.id ?? null) : null,
    };
  }

  /** Admin retry of a card refund that was refused for good (plan/47 RT3). */
  async retryAdminReturnRefund(actor: Actor, returnNumber: string): Promise<AdminReturnView> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { returnNumber },
      select: { id: true, refundId: true },
    });
    if (!row) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    const refund = row.refundId
      ? await this.prisma.paymentRefund.findUnique({
          where: { id: row.refundId },
          select: { status: true },
        })
      : null;
    if (refund?.status !== 'failed') {
      throw AppError.conflict('CONFLICT', `the refund is ${refund?.status ?? 'missing'}`);
    }
    await this.prisma.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'returns.refund_retried',
        targetType: 'return_request',
        targetId: row.id,
      },
    });
    await this.payments.returnRefund(row.id, { type: 'staff', accountId: actor.accountId });
    return this.getAdminReturn(returnNumber);
  }

  async getAdminReturn(returnNumber: string): Promise<AdminReturnView> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { returnNumber },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        attempts: { orderBy: { attemptNo: 'asc' } },
        subOrder: { include: { lines: true } },
      },
    });
    if (!row) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const shipCfg = await this.shipping.getPrice();
    const stored = await this.refundOf(row);
    const breakdown =
      stored.breakdown ??
      this.computeParcelBreakdown(
        row.subOrder,
        row.lines.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
        row.reasonKind,
        shipCfg.flatRateMinor,
      );
    return {
      refund: stored.refund,
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      subOrderId: row.subOrderId,
      buyerAccountId: row.buyerAccountId,
      sellerId: row.sellerId,
      status: row.status,
      resolution: row.resolution,
      reasonKind: row.reasonKind,
      pickupFeeMinor: Number(row.pickupFeeMinor),
      pickupFeePayer: row.pickupFeePayer,
      assignedTo: row.assignedTo,
      attemptCount: row.attemptCount,
      rejectedLinesCount: row.lines.filter((l) => l.inspection === 'rejected').length,
      sellerDeadlineAt: row.sellerDeadlineAt?.toISOString() ?? null,
      escalationDeadlineAt: row.escalationDeadlineAt?.toISOString() ?? null,
      disputeId: row.disputeId,
      refundId: row.refundId,
      walletEntryId: row.walletEntryId,
      replacementSubOrderId: row.replacementSubOrderId,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
      receivedAt: row.receivedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      refundBreakdown: breakdown,
      lines: row.lines.map((l) => ({
        id: l.id,
        orderLineId: l.orderLineId,
        title: lineTitle(l.orderLine.titleSnapshot),
        qty: l.qty,
        reason: l.reason,
        note: l.note,
        photos: l.photos,
        inspection: l.inspection,
        inspectionNote: l.inspectionNote,
        inspectionPhotos: l.inspectionPhotos,
      })),
      events: row.events.map((e) => ({
        id: e.id,
        type: e.type,
        payload: (e.payload && typeof e.payload === 'object' ? e.payload : {}) as Record<
          string,
          unknown
        >,
        actorType: e.actorType,
        createdAt: e.createdAt.toISOString(),
      })),
      attempts: row.attempts.map((a) => ({
        id: a.id,
        attemptNo: a.attemptNo,
        reason: a.reason,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  /** Helper for parcel detail views (buyer, seller, admin). */
  async loadParcelReturns(
    subOrderIds: readonly string[],
  ): Promise<Map<string, ParcelReturnSummary[]>> {
    const out = new Map<string, ParcelReturnSummary[]>();
    if (subOrderIds.length === 0) return out;
    const rows = await this.prisma.returnRequest.findMany({
      where: { subOrderId: { in: [...subOrderIds] } },
      orderBy: { createdAt: 'desc' },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    for (const r of rows) {
      const list = out.get(r.subOrderId) ?? [];
      list.push({
        id: r.id,
        returnNumber: r.returnNumber,
        status: r.status,
        resolution: r.resolution,
        reasonKind: r.reasonKind,
        createdAt: r.createdAt.toISOString(),
        lines: r.lines.map((l) => ({
          id: l.id,
          orderLineId: l.orderLineId,
          title: lineTitle(l.orderLine.titleSnapshot),
          qty: l.qty,
          reason: l.reason,
          note: l.note,
          photos: l.photos,
        })),
      });
      out.set(r.subOrderId, list);
    }
    return out;
  }

  /** Computes buyer parcel return eligibility (`canReturn`, `returnWindowEndsAt`). */
  async buyerEligibility(
    subs: readonly {
      id: string;
      status: string;
      deliveredAt: Date | null;
      lines: readonly { id: string; qty: number }[];
    }[],
    now: Date = new Date(),
  ): Promise<Map<string, { canReturn: boolean; returnWindowEndsAt: string | null }>> {
    const out = new Map<string, { canReturn: boolean; returnWindowEndsAt: string | null }>();
    const ids = subs.map((s) => s.id);
    if (ids.length === 0) return out;

    const [openDisputes, returns] = await Promise.all([
      this.prisma.disputeCase.findMany({
        where: { subOrderId: { in: ids }, status: { in: [...OPEN_DISPUTE_STATUSES] } },
        select: { subOrderId: true },
      }),
      this.prisma.returnRequest.findMany({
        where: { subOrderId: { in: ids }, status: { notIn: ['cancelled'] } },
        include: { lines: { select: { orderLineId: true, qty: true, isOpen: true } } },
      }),
    ]);

    const disputeSet = new Set(openDisputes.map((d) => d.subOrderId));
    const openLineIds = new Set<string>();
    const returnedByLine = new Map<string, number>();
    for (const r of returns) {
      for (const rl of r.lines) {
        if (rl.isOpen) openLineIds.add(rl.orderLineId);
        returnedByLine.set(rl.orderLineId, (returnedByLine.get(rl.orderLineId) ?? 0) + rl.qty);
      }
    }

    const windowMs = this.windowDays() * 86_400_000;
    for (const s of subs) {
      if (s.status !== 'delivered' || !s.deliveredAt) {
        out.set(s.id, { canReturn: false, returnWindowEndsAt: null });
        continue;
      }
      const endsAt = new Date(s.deliveredAt.getTime() + windowMs);
      const inWindow = now.getTime() <= endsAt.getTime();
      const hasReturnableLine = s.lines.some(
        (l) => !openLineIds.has(l.id) && l.qty - (returnedByLine.get(l.id) ?? 0) > 0,
      );
      const canReturn = inWindow && !disputeSet.has(s.id) && hasReturnableLine;
      out.set(s.id, { canReturn, returnWindowEndsAt: endsAt.toISOString() });
    }
    return out;
  }

  private async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: { accountId: actor.accountId },
      select: { id: true, status: true },
    });
    if (!seller) throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    return seller.id;
  }

  /**
   * The refund of a return as stored (plan/47 RT3): its state and its real breakdown, which
   * replaces the preview once the refund is prepared.
   */
  private async refundOf(row: {
    refundId: string | null;
    status: string;
    subOrderId: string;
    reasonKind: ReturnReasonKind;
  }): Promise<{ refund: ReturnRefundState | null; breakdown: RefundBreakdown | null }> {
    if (row.refundId) {
      const f = await this.prisma.paymentRefund.findUnique({ where: { id: row.refundId } });
      if (f) {
        return {
          refund: {
            status: f.status,
            amountMinor: Number(f.amountMinor),
            failureCode: f.failureCode,
            succeededAt: f.succeededAt?.toISOString() ?? null,
          },
          breakdown: {
            itemsMinor: Number(f.itemsMinor),
            itemTaxMinor: Number(f.itemTaxMinor),
            shippingMinor: Number(f.shippingMinor),
            shippingTaxMinor: Number(f.shippingTaxMinor),
            // Seller-fault: the seller pays the pickup; it is not taken off the buyer's refund.
            pickupFeeMinor: row.reasonKind === 'changed_mind' ? Number(f.pickupFeeMinor) : 0,
            walletPartMinor: Number(f.walletPartMinor),
            totalMinor: Number(f.amountMinor),
          },
        };
      }
    }
    if (row.status === 'accepted') {
      const sub = await this.prisma.subOrder.findUnique({
        where: { id: row.subOrderId },
        select: { order: { select: { paymentMethodType: true } } },
      });
      if (sub?.order.paymentMethodType === 'cod') {
        return {
          refund: {
            status: 'wallet_pending',
            amountMinor: 0,
            failureCode: null,
            succeededAt: null,
          },
          breakdown: null,
        };
      }
    }
    return { refund: null, breakdown: null };
  }

  private toBuyerView(
    row: {
      id: string;
      returnNumber: string;
      orderId: string;
      subOrderId: string;
      status: BuyerReturnView['status'];
      resolution: BuyerReturnView['resolution'];
      reasonKind: BuyerReturnView['reasonKind'];
      returnCodeHash: string | null;
      pickupFeeMinor: bigint;
      pickupFeePayer: BuyerReturnView['pickupFeePayer'];
      assignedTo: string | null;
      attemptCount: number;
      sellerDeadlineAt: Date | null;
      escalationDeadlineAt: Date | null;
      approvedAt: Date | null;
      pickedUpAt: Date | null;
      receivedAt: Date | null;
      decidedAt: Date | null;
      closedAt: Date | null;
      cancelledAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
      lines: {
        id: string;
        orderLineId: string;
        qty: number;
        reason: BuyerReturnView['lines'][number]['reason'];
        note: string | null;
        photos: string[];
        inspection: BuyerReturnView['lines'][number]['inspection'];
        inspectionNote: string | null;
        inspectionPhotos: string[];
        orderLine: { titleSnapshot: unknown };
      }[];
      events: {
        id: string;
        type: string;
        payload: unknown;
        actorType: BuyerReturnView['events'][number]['actorType'];
        createdAt: Date;
      }[];
      attempts: {
        id: string;
        attemptNo: number;
        reason: NonNullable<BuyerReturnView['attempts']>[number]['reason'];
        note: string | null;
        createdAt: Date;
      }[];
      subOrder: Parameters<ReturnsService['computeParcelBreakdown']>[0];
    },
    pickupFeeConfigMinor: bigint,
    stored: { refund: ReturnRefundState | null; breakdown: RefundBreakdown | null },
  ): BuyerReturnView {
    const showCode = row.status === 'approved' || row.status === 'pickup_assigned';
    const breakdown =
      stored.breakdown ??
      this.computeParcelBreakdown(
        row.subOrder,
        row.lines.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
        row.reasonKind,
        pickupFeeConfigMinor,
      );

    return {
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      subOrderId: row.subOrderId,
      status: row.status,
      resolution: row.resolution,
      reasonKind: row.reasonKind,
      returnCode: showCode ? this.decryptCode(row.returnCodeHash) : null,
      refund: stored.refund,
      pickupFeeMinor: Number(row.pickupFeeMinor),
      pickupFeePayer: row.pickupFeePayer,
      assignedTo: row.assignedTo,
      attemptCount: row.attemptCount,
      rejectedLinesCount: row.lines.filter((l) => l.inspection === 'rejected').length,
      sellerDeadlineAt: row.sellerDeadlineAt?.toISOString() ?? null,
      escalationDeadlineAt: row.escalationDeadlineAt?.toISOString() ?? null,
      approvedAt: row.approvedAt?.toISOString() ?? null,
      pickedUpAt: row.pickedUpAt?.toISOString() ?? null,
      receivedAt: row.receivedAt?.toISOString() ?? null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      closedAt: row.closedAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      refundBreakdown: breakdown,
      lines: row.lines.map((l) => ({
        id: l.id,
        orderLineId: l.orderLineId,
        title: lineTitle(l.orderLine.titleSnapshot),
        qty: l.qty,
        reason: l.reason,
        note: l.note,
        photos: l.photos,
        inspection: l.inspection,
        inspectionNote: l.inspectionNote,
        inspectionPhotos: l.inspectionPhotos,
      })),
      events: row.events.map((e) => ({
        id: e.id,
        type: e.type,
        payload: (e.payload && typeof e.payload === 'object' ? e.payload : {}) as Record<
          string,
          unknown
        >,
        actorType: e.actorType,
        createdAt: e.createdAt.toISOString(),
      })),
      attempts: row.attempts.map((a) => ({
        id: a.id,
        attemptNo: a.attemptNo,
        reason: a.reason,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }
}
