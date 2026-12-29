import { Inject, Injectable, Optional } from '@nestjs/common';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import {
  reasonKindFor,
  type AdminReturnListItem,
  type AdminReturnListQuery,
  type AdminReturnView,
  type BuyerReturnView,
  type LabelFileLink,
  type RequestLabel,
  type VoidLabel,
  type CreateReturnRequest,
  type AdminCancelReturnRequest,
  type AdminForceAcceptReturnRequest,
  type AdminSwitchReturnToOwnStaffRequest,
  type EscalateReturnRequest,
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
  stockSessionOf,
  returnLineItemTaxes,
  returnRefundPreview,
  compensateLostCarrierReturn,
  prepareLostCarrierReturn,
  returnWayOf,
  splitTax,
  switchReturnToOwnStaff,
  unitsNotArrived,
} from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import { mapPaymentErrors } from '../payment/payment-operations.service.js';
import { buyerReturnCarrierLabels, returnCarrierLabels } from './return-carrier-view.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ShippingPriceService } from '../shipping/shipping-price.service.js';
import { StorageService } from '../storage/storage.service.js';
import { arrivedBoxSelect, arrivedUnitsOfPart } from './arrived.js';
import { generateDeliveryCode } from './delivery-code.service.js';
import { makeCaseNumber } from '../reviews/case-number.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { generateReturnNumber } from './return-number.js';
import { ownSellerWhere } from '../seller/acting-seller.js';
import { afterCursor } from '../reviews/after-cursor.js';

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

/** plan/47 RT5 (RT-T22): staff can cancel a return only before pickup. */
const ADMIN_CANCEL_FROM = ['approved', 'pickup_assigned'] as const;
const REASSIGN_FROM = ['approved', 'pickup_assigned', 'in_transit', 'sending_back'] as const;

/** Statuses whose rejected items can still be escalated (plan/47 RT-D11). */
const ESCALATE_FROM = ['rejected', 'refunded', 'replacement_sent'] as const;

/** plan/47 RT-D11: rejected items still open, inside the 7 days, not escalated yet. */
function canEscalate(
  row: {
    status: string;
    disputeId: string | null;
    escalationDeadlineAt: Date | null;
    lines: readonly { inspection: string | null; isOpen: boolean }[];
  },
  now: Date,
): boolean {
  return (
    (ESCALATE_FROM as readonly string[]).includes(row.status) &&
    row.disputeId === null &&
    row.escalationDeadlineAt !== null &&
    row.escalationDeadlineAt > now &&
    row.lines.some((l) => l.inspection === 'rejected' && l.isOpen)
  );
}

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
    @Optional() private readonly labels?: LabelOperationsService,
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
    /** Units refunded because their box never arrived. */
    notArrived: ReadonlyMap<string, number>,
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
      sub.lines.length > 0 &&
      sub.lines.every((l) => (reqByLineId.get(l.id) ?? 0) + (notArrived.get(l.id) ?? 0) === l.qty);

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

  /**
   * The refund preview of lines of a parcel. A replacement parcel (plan/47 RT5, RT-D9) was never
   * paid: its lines are priced from the paid lines they stand for, on the original parcel.
   */
  private async moneyBreakdown(
    db: Prisma.TransactionClient,
    sub: Omit<Parameters<ReturnsService['computeParcelBreakdown']>[0], 'lines'> & {
      id: string;
      replacementOfReturnId: string | null;
      lines: (Parameters<ReturnsService['computeParcelBreakdown']>[0]['lines'][number] & {
        replacementOfLineId: string | null;
      })[];
    },
    requested: readonly { orderLineId: string; qty: number }[],
    reasonKind: ReturnReasonKind,
    pickupFeeConfigMinor: bigint,
  ): Promise<RefundBreakdown> {
    if (!sub.replacementOfReturnId) {
      return this.computeParcelBreakdown(
        sub,
        requested,
        reasonKind,
        pickupFeeConfigMinor,
        await unitsNotArrived(db, sub.id),
      );
    }
    const original = await db.returnRequest.findUniqueOrThrow({
      where: { id: sub.replacementOfReturnId },
      select: { subOrder: { include: { lines: true } } },
    });
    const paidLineOf = new Map(sub.lines.map((l) => [l.id, l.replacementOfLineId ?? l.id]));
    return this.computeParcelBreakdown(
      original.subOrder,
      requested.map((r) => ({
        orderLineId: paidLineOf.get(r.orderLineId) ?? r.orderLineId,
        qty: r.qty,
      })),
      reasonKind,
      pickupFeeConfigMinor,
      await unitsNotArrived(db, original.subOrder.id),
    );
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
    return this.moneyBreakdown(
      this.prisma,
      sub,
      body.lines,
      body.reasonKind,
      shipCfg.flatRateMinor,
    );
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
          parcels: { select: arrivedBoxSelect },
          returnRequests: {
            include: { lines: true },
          },
        },
      });
      if (!sub || sub.order.orderNumber !== orderNumber || sub.order.accountId !== buyerAccountId) {
        throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'Parcel not found' });
      }

      const arrived = arrivedUnitsOfPart(sub);
      if (body.lines.some((l) => (arrived.get(l.orderLineId) ?? 0) === 0)) {
        throwNotAllowed('not_delivered');
      }

      // The window starts with the last box (plan/50 SH-P8).
      if (
        sub.deliveredAt !== null &&
        now.getTime() > sub.deliveredAt.getTime() + this.windowDays() * 86_400_000
      ) {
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
        const remaining = (arrived.get(ol.id) ?? 0) - usedQty;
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

        // RT-D9: one replacement per item; a replacement parcel comes back for a refund only.
        if (sub.replacementOfReturnId !== null) {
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

      const breakdown = await this.moneyBreakdown(
        tx,
        sub,
        body.lines.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
        reasonKind,
        shipCfg.flatRateMinor,
      );

      // plan/50 SH-T71: by carrier when every box of these lines went by carrier with a label.
      const way = await returnWayOf(
        tx,
        body.lines.map((l) => l.orderLineId),
        this.labels?.carrierOn ?? false,
      );
      // A carrier return has no driver, so no return code (SH-T78).
      const code = way === 'carrier' ? null : generateDeliveryCode();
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
          returnCodeHash: code === null ? null : this.secretBox.encrypt(code),
          way,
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
            // plan/50 SH6: the notices tell a carrier return to wait for its label.
            ...(way === 'carrier' ? { byCarrier: true } : {}),
          },
        },
      });

      return created.id;
    });

    // SH-T75: the return label is bought after the commit; the label job goes on when this fails.
    if (this.labels) {
      await this.labels.ensureReturnLabel(createdId, { type: 'buyer', accountId: buyerAccountId });
    }

    const row = await this.prisma.returnRequest.findUniqueOrThrow({
      where: { id: createdId },
      include: {
        lines: { include: { orderLine: true }, orderBy: { createdAt: 'asc' } },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        attempts: { orderBy: { attemptNo: 'asc' } },
        subOrder: { include: { lines: true } },
      },
    });
    return {
      ...this.toBuyerView(row, await this.storedOrPreview(row, shipCfg.flatRateMinor)),
      // After "Switch to own staff" the buyer must not use the old label.
      carrierLabels:
        row.way === 'carrier' ? await buyerReturnCarrierLabels(this.prisma, row.id) : [],
    };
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
    const view = {
      ...this.toBuyerView(row, await this.storedOrPreview(row, shipCfg.flatRateMinor)),
      // After "Switch to own staff" the buyer must not use the old label.
      carrierLabels:
        row.way === 'carrier' ? await buyerReturnCarrierLabels(this.prisma, row.id) : [],
    };
    let targetSubOrderId = row.subOrderId;
    if (row.subOrder.replacementOfReturnId) {
      const parentRet = await this.prisma.returnRequest.findUnique({
        where: { id: row.subOrder.replacementOfReturnId },
        select: { subOrderId: true },
      });
      if (parentRet) targetSubOrderId = parentRet.subOrderId;
    }
    const thread = await this.prisma.messageThread.findUnique({
      where: { subOrderId: targetSubOrderId },
      select: { id: true },
    });
    return { ...view, messageThreadId: thread?.id ?? null };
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

  /**
   * plan/47 RT-D11, RT-T17: "Ask Shopnetic to review" a rejection. Opens a `return_rejected` case
   * in the disputes console (staff decide; no seller deadline) and the return waits under review.
   */
  async escalateBuyerReturn(
    buyerAccountId: string,
    returnNumber: string,
    body: EscalateReturnRequest,
  ): Promise<BuyerReturnView> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const target = await tx.returnRequest.findFirst({
        where: { returnNumber, buyerAccountId },
        select: { id: true },
      });
      if (!target) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${target.id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUniqueOrThrow({
        where: { id: target.id },
        include: {
          lines: true,
          subOrder: { include: { lines: true } },
          order: { select: { orderNumber: true } },
        },
      });
      // The answer to the first request was lost.
      if (ret.status === 'under_review' && ret.disputeId) return;
      if (ret.updatedAt.toISOString() !== body.expectedUpdatedAt) {
        throw AppError.conflict('CONFLICT', 'Return was updated; reload and try again');
      }
      if (!canEscalate(ret, now)) {
        throw new AppError('INVALID_STATE', 409, {
          detail: 'This return cannot be sent for review now',
        });
      }
      const rejected = ret.lines.filter((l) => l.inspection === 'rejected' && l.isOpen);
      // What the buyer asks for: the rejected items, as a seller-fault refund (RT-P10).
      const claim = await this.moneyBreakdown(
        tx,
        ret.subOrder,
        rejected.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
        'seller_fault',
        0n,
      );
      const dispute = await tx.disputeCase.create({
        data: {
          caseNumber: makeCaseNumber(),
          orderId: ret.orderId,
          subOrderId: ret.subOrderId,
          buyerAccountId,
          sellerId: ret.sellerId,
          claimReason: 'return_rejected',
          disputedAmountMinor: BigInt(claim.totalMinor),
          // Staff decide; the seller answered with the inspection (no 72 h deadline, RT5).
          status: 'under_review',
          sellerDeadlineAt: now,
          returnId: ret.id,
          messages: {
            create: {
              senderAccountId: buyerAccountId,
              senderRole: 'buyer',
              body: body.message,
              attachmentKeys: [],
            },
          },
        },
        select: { id: true, caseNumber: true },
      });
      await tx.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'under_review', disputeId: dispute.id },
      });
      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.escalated',
          payload: { disputeId: dispute.id, caseNumber: dispute.caseNumber },
          actorType: 'buyer',
          actorAccountId: buyerAccountId,
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: ret.id,
          eventType: DomainEvent.RETURN_ESCALATED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: ret.id,
            returnNumber: ret.returnNumber,
            orderNumber: ret.order.orderNumber,
            disputeId: dispute.id,
            caseNumber: dispute.caseNumber,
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
      where: { ...where, ...afterCursor(query.cursor).where },
      take: query.limit + 1,
      ...afterCursor(query.cursor).page,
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

  async adminReturnId(returnNumber: string): Promise<string | null> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { returnNumber },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  /** plan/47 RT5 (RT-T22): staff cancel a return before pickup, with a reason. Audited. */
  async adminCancelReturn(
    actor: Actor,
    returnNumber: string,
    body: AdminCancelReturnRequest,
    meta: RequestMeta,
  ): Promise<AdminReturnView> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockAdminReturn(tx, returnNumber, body.expectedUpdatedAt);
      if (ret.status === 'cancelled') return;
      if (!(ADMIN_CANCEL_FROM as readonly string[]).includes(ret.status)) {
        throw new AppError('INVALID_STATE', 409, {
          detail: 'A return can only be cancelled before pickup',
        });
      }
      await tx.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'cancelled', cancelledAt: now, assignedTo: null, assignedAt: null },
      });
      await tx.returnLine.updateMany({
        where: { returnId: ret.id, isOpen: true },
        data: { isOpen: false },
      });
      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.cancelled',
          payload: { by: 'staff', reason: body.reason },
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: ret.id,
          eventType: DomainEvent.RETURN_CANCELLED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: ret.id,
            returnNumber: ret.returnNumber,
            byStaff: true,
          },
        },
      });
      await this.auditReturn(tx, actor, meta, ret.id, 'returns.cancelled', {
        before: { status: ret.status },
        after: { status: 'cancelled' },
        reason: body.reason,
      });
    });
    return this.getAdminReturn(returnNumber);
  }

  /**
   * plan/47 RT5 (RT-T22): the items were lost on the way to the seller (picked up, never handed
   * over). Staff accept the return: every line counts as damaged and is refunded, or replaced.
   */
  async adminForceAcceptReturn(
    actor: Actor,
    returnNumber: string,
    body: AdminForceAcceptReturnRequest,
    meta: RequestMeta,
  ): Promise<AdminReturnView> {
    const now = new Date();
    const refundCall = await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockAdminReturn(tx, returnNumber, body.expectedUpdatedAt);
      if (ret.status !== 'in_transit') {
        throw new AppError('INVALID_STATE', 409, {
          detail: 'Only a return lost on the way to the seller can be accepted here',
        });
      }
      // plan/50 SH-D8: the carrier lost it. A refund on seller-fault rules with no pickup fee;
      // Shopnetic pays the seller back below.
      const lostByCarrier = ret.way === 'carrier';
      if (lostByCarrier) await prepareLostCarrierReturn(tx, ret.id);
      await tx.returnLine.updateMany({
        where: { returnId: ret.id },
        data: { inspection: 'damaged', inspectionNote: null, inspectionPhotos: [] },
      });
      await tx.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'accepted', decidedAt: now },
      });
      await tx.returnEvent.create({
        data: {
          returnId: ret.id,
          type: 'return.force_accepted',
          payload: { note: body.note },
          actorType: 'staff',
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
            outcome: 'accepted',
            resolution: lostByCarrier ? 'refund' : ret.resolution,
            forceAccepted: true,
            ...(lostByCarrier ? { lostByCarrier: true } : {}),
          },
        },
      });
      await this.auditReturn(tx, actor, meta, ret.id, 'returns.force_accepted', {
        before: { status: ret.status },
        after: { status: 'accepted', ...(lostByCarrier ? { lostByCarrier: true } : {}) },
        reason: body.note,
      });
      const next = await this.payments.settleAcceptedReturn(tx, ret.id);
      if (lostByCarrier) await compensateLostCarrierReturn(tx, ret.id);
      return next.kind === 'refund' ? next.call : null;
    });
    if (refundCall) {
      await this.payments.finishRefund(refundCall, { type: 'staff', accountId: actor.accountId });
    }
    return this.getAdminReturn(returnNumber);
  }

  /**
   * plan/50 SH-T77 "Switch to own staff": a carrier return the carrier has not scanned goes to the
   * delivery pool (with a fresh return code for the buyer), or a send-back not yet scanned goes
   * back to the driver trip.
   */
  async adminSwitchReturnToOwnStaff(
    actor: Actor,
    returnNumber: string,
    body: AdminSwitchReturnToOwnStaffRequest,
    meta: RequestMeta,
  ): Promise<AdminReturnView> {
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockAdminReturn(tx, returnNumber, body.expectedUpdatedAt);
      await mapPaymentErrors(() =>
        switchReturnToOwnStaff(
          tx,
          ret.id,
          { type: 'staff', accountId: actor.accountId },
          body.note,
          this.secretBox.encrypt(generateDeliveryCode()),
        ),
      );
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: ret.id,
          eventType: DomainEvent.RETURN_WAY_CHANGED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: ret.id,
            returnNumber: ret.returnNumber,
            way: 'own_staff',
            leg: ret.status === 'approved' ? 'return' : 'send_back',
          },
        },
      });
      await this.auditReturn(tx, actor, meta, ret.id, 'returns.own_staff', {
        before: { way: 'carrier', status: ret.status },
        after: { way: 'own_staff', status: ret.status },
        reason: body.note,
      });
    });
    return this.getAdminReturn(returnNumber);
  }

  private async lockAdminReturn(
    tx: Prisma.TransactionClient,
    returnNumber: string,
    expectedUpdatedAt: string,
  ) {
    const target = await tx.returnRequest.findUnique({
      where: { returnNumber },
      select: { id: true },
    });
    if (!target) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${target.id}::uuid FOR UPDATE`,
    );
    const ret = await tx.returnRequest.findUniqueOrThrow({ where: { id: target.id } });
    if (ret.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Return was updated; reload and try again');
    }
    return ret;
  }

  private async auditReturn(
    tx: Prisma.TransactionClient,
    actor: Actor,
    meta: RequestMeta,
    returnId: string,
    action: string,
    data: { before: Prisma.InputJsonObject; after: Prisma.InputJsonObject; reason: string },
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action,
        targetType: 'return_request',
        targetId: returnId,
        before: data.before,
        after: data.after,
        reason: data.reason,
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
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
    const carrierLabels = await returnCarrierLabels(this.prisma, row.id);
    return {
      refund: stored.refund,
      way: row.way,
      carrierLabels,
      // plan/50 SH-T73: the seller buys the send-back label of a carrier return.
      sendBackLabelNeeded:
        row.way === 'carrier' &&
        row.status === 'sending_back' &&
        row.sendBackPickedUpAt === null &&
        !carrierLabels.some(
          (l) => l.kind === 'send_back' && ['pending', 'buying', 'bought'].includes(l.status),
        ),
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
        toBuyer: a.toBuyer,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async createSellerUploadUrl(actor: Actor, fileName: string, contentType: string) {
    await this.sellerIdOf(actor);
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
          subOrder: { select: { replacementOfReturnId: true } },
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
          stockSessionOf({
            replacementOfReturnId: ret.subOrder.replacementOfReturnId,
            order: ret.order,
          }),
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
            resolution: ret.resolution,
            escalationDeadlineAt: escalationDeadlineAt?.toISOString() ?? null,
          },
        },
      });

      if (nextStatus !== 'accepted') return null;
      // plan/47 RT-T8, RT5: the replacement parcel or the refund, with the acceptance; a card
      // refund is paid after the commit.
      const next = await this.payments.settleAcceptedReturn(tx, ret.id);
      return next.kind === 'refund' ? next.call : null;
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
      // RT5 (RT-T22): requested between two UTC days, both included.
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
              ...(query.to
                ? { lt: new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + 86_400_000) }
                : {}),
            },
          }
        : {}),
    };
    const rows = await this.prisma.returnRequest.findMany({
      where: { ...where, ...afterCursor(query.cursor).where },
      take: query.limit + 1,
      ...afterCursor(query.cursor).page,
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
        rejectedLinesCount: r.lines.filter((l) => l.inspection === 'rejected').length,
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
    const by = { type: 'staff', accountId: actor.accountId } as const;
    await this.payments.returnRefund(row.id, by, async (tx) => {
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'returns.refund_retried',
          targetType: 'return_request',
          targetId: row.id,
        },
      });
    });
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
        order: { select: { orderNumber: true } },
        refunds: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!row) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const shipCfg = await this.shipping.getPrice();
    const stored = await this.storedOrPreview(row, shipCfg.flatRateMinor);
    const breakdown = stored.breakdown;
    const carrierLabels = await returnCarrierLabels(this.prisma, row.id);
    return {
      refund: stored.refund,
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      orderNumber: row.order.orderNumber,
      subOrderId: row.subOrderId,
      buyerAccountId: row.buyerAccountId,
      sellerId: row.sellerId,
      sellerName: row.subOrder.sellerNameSnapshot,
      sendBackPickedUpAt: row.sendBackPickedUpAt?.toISOString() ?? null,
      ofReplacement: row.subOrder.replacementOfReturnId !== null,
      refunds: row.refunds.map((f) => ({
        id: f.id,
        status: f.status,
        amountMinor: Number(f.amountMinor),
        walletMinor: Number(f.walletPartMinor),
        createdAt: f.createdAt.toISOString(),
      })),
      way: row.way,
      carrierLabels,
      actions: {
        cancel: (ADMIN_CANCEL_FROM as readonly string[]).includes(row.status),
        forceAccept: row.status === 'in_transit',
        // A carrier return has no driver to reassign (plan/50 SH-T71).
        reassign:
          row.way === 'own_staff' && (REASSIGN_FROM as readonly string[]).includes(row.status),
        // plan/50 SH-T77: not yet scanned by the carrier.
        ownStaff:
          row.way === 'carrier' &&
          (row.status === 'approved' ||
            (row.status === 'sending_back' && row.sendBackPickedUpAt === null)),
      },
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
        toBuyer: a.toBuyer,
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
        escalationDeadlineAt: r.escalationDeadlineAt?.toISOString() ?? null,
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

    const [boxes, openDisputes, returns] = await Promise.all([
      this.prisma.parcel.findMany({
        where: { subOrderId: { in: ids } },
        select: { subOrderId: true, ...arrivedBoxSelect },
      }),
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
      const arrived = arrivedUnitsOfPart({
        ...s,
        parcels: boxes.filter((b) => b.subOrderId === s.id),
      });
      // No end yet while another box is on its way.
      const endsAt = s.deliveredAt === null ? null : new Date(s.deliveredAt.getTime() + windowMs);
      const inWindow = endsAt === null || now.getTime() <= endsAt.getTime();
      const hasReturnableLine = s.lines.some(
        (l) =>
          !openLineIds.has(l.id) && (arrived.get(l.id) ?? 0) - (returnedByLine.get(l.id) ?? 0) > 0,
      );
      const canReturn = inWindow && !disputeSet.has(s.id) && hasReturnableLine;
      out.set(s.id, {
        canReturn,
        returnWindowEndsAt: arrived.size > 0 ? (endsAt?.toISOString() ?? null) : null,
      });
    }
    return out;
  }

  /** plan/50 SH-T73: the seller's "Get label" for a carrier send-back. */
  async sellerSendBackLabel(
    actor: Actor,
    returnNumber: string,
    body: RequestLabel,
  ): Promise<SellerReturnView> {
    const { labels, returnId } = await this.sendBackOf(actor, returnNumber, body.expectedUpdatedAt);
    const { expectedUpdatedAt: _version, ...size } = body;
    await labels.requestSendBack(returnId, size, { type: 'seller', accountId: actor.accountId });
    return this.getSellerReturn(actor, returnNumber);
  }

  /** plan/50 SH-T73: the seller voids a send-back label the carrier has not scanned. */
  async sellerVoidSendBackLabel(
    actor: Actor,
    returnNumber: string,
    body: VoidLabel,
  ): Promise<SellerReturnView> {
    const { labels, returnId } = await this.sendBackOf(actor, returnNumber, body.expectedUpdatedAt);
    await labels.voidSendBack(returnId, { type: 'seller', accountId: actor.accountId });
    return this.getSellerReturn(actor, returnNumber);
  }

  private async sendBackOf(actor: Actor, returnNumber: string, expectedUpdatedAt: string) {
    const sellerId = await this.sellerIdOf(actor);
    const row = await this.prisma.returnRequest.findFirst({
      where: { returnNumber, sellerId },
      select: { id: true, updatedAt: true },
    });
    if (!row) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    if (row.updatedAt.toISOString() !== expectedUpdatedAt) {
      throw AppError.conflict('CONFLICT', 'Return was updated; reload and try again');
    }
    if (!this.labels?.carrierOn) {
      throw new AppError('CARRIER_NOT_AVAILABLE', 409, { detail: 'No carrier service is set up' });
    }
    return { labels: this.labels, returnId: row.id };
  }

  /** plan/50 SH6: the seller opens the send-back label file (5-minute link, SH-T44). */
  async sellerReturnLabelFile(actor: Actor, returnNumber: string): Promise<LabelFileLink> {
    const sellerId = await this.sellerIdOf(actor);
    return this.returnLabelFile({ returnNumber, sellerId }, 'send_back');
  }

  /** plan/50 SH-T75: the buyer opens the return label file to print it (5-minute link). */
  async buyerReturnLabelFile(buyerAccountId: string, returnNumber: string): Promise<LabelFileLink> {
    return this.returnLabelFile({ returnNumber, buyerAccountId }, 'return');
  }

  private async returnLabelFile(
    where: Prisma.ReturnRequestWhereInput,
    kind: 'return' | 'send_back',
  ): Promise<LabelFileLink> {
    const row = await this.prisma.returnRequest.findFirst({
      where,
      select: { id: true, way: true, status: true, sendBackPickedUpAt: true },
    });
    if (!row) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    // A label nobody should use any more (cancelled, own staff now, already sent) is not handed out.
    const usable =
      row.way === 'carrier' &&
      (kind === 'return'
        ? row.status === 'approved'
        : row.status === 'sending_back' && row.sendBackPickedUpAt === null);
    if (!usable) throw new AppError('LABEL_NOT_FOUND', 404, { detail: 'label not usable' });
    const label = (await returnCarrierLabels(this.prisma, row.id)).find(
      (l) => l.kind === kind && l.status === 'bought',
    );
    if (!label || !this.labels) {
      throw new AppError('LABEL_NOT_FOUND', 404, { detail: 'label file not found' });
    }
    return this.labels.fileLink(label.id);
  }

  private async sellerIdOf(actor: Actor): Promise<string> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
      select: { id: true, status: true },
    });
    if (!seller) throw new AppError('SELLER_NOT_FOUND', 404, { detail: 'seller not found' });
    assertCan(actor, Permission.SELLER_RETURNS_MANAGE, { sellerId: seller.id });
    return seller.id;
  }

  /** The stored refund, or the preview before one is prepared. */
  private async storedOrPreview(
    row: {
      id: string;
      status: string;
      reasonKind: ReturnReasonKind;
      lines: { orderLineId: string; qty: number }[];
      subOrder: Parameters<ReturnsService['moneyBreakdown']>[1];
    },
    pickupFeeConfigMinor: bigint,
  ): Promise<{ refund: ReturnRefundState | null; breakdown: RefundBreakdown }> {
    const stored = await this.refundOf(row);
    return {
      refund: stored.refund,
      breakdown:
        stored.breakdown ??
        (await this.moneyBreakdown(
          this.prisma,
          row.subOrder,
          row.lines.map((l) => ({ orderLineId: l.orderLineId, qty: l.qty })),
          row.reasonKind,
          pickupFeeConfigMinor,
        )),
    };
  }

  /**
   * The refunds of a return as stored (plan/47 RT3, RT4): their state, the wallet part and their
   * real breakdown, which replaces the preview once a refund is prepared. After an escalation a
   * return can have two refunds (RT5); they are shown as one sum.
   */
  private async refundOf(row: {
    id: string;
    status: string;
    reasonKind: ReturnReasonKind;
  }): Promise<{ refund: ReturnRefundState | null; breakdown: RefundBreakdown | null }> {
    const refunds = await this.prisma.paymentRefund.findMany({
      where: { returnId: row.id },
      orderBy: { createdAt: 'asc' },
    });
    if (refunds.length > 0) {
      const sum = (pick: (f: (typeof refunds)[number]) => bigint): number =>
        Number(refunds.reduce((n, f) => n + pick(f), 0n));
      const status = refunds.some((f) => f.status === 'failed')
        ? 'failed'
        : refunds.some((f) => f.status === 'pending')
          ? 'pending'
          : 'succeeded';
      const last = refunds[refunds.length - 1];
      const failed = refunds.find((f) => f.status === 'failed');
      return {
        refund: {
          status,
          amountMinor: sum((f) => f.amountMinor),
          walletMinor: sum((f) => f.walletPartMinor),
          failureCode: failed?.failureCode ?? null,
          succeededAt: status === 'succeeded' ? (last?.succeededAt?.toISOString() ?? null) : null,
        },
        breakdown: {
          itemsMinor: sum((f) => f.itemsMinor),
          itemTaxMinor: sum((f) => f.itemTaxMinor),
          shippingMinor: sum((f) => f.shippingMinor),
          shippingTaxMinor: sum((f) => f.shippingTaxMinor),
          // Seller-fault: the seller pays the pickup; it is not taken off the buyer's refund.
          pickupFeeMinor: row.reasonKind === 'changed_mind' ? sum((f) => f.pickupFeeMinor) : 0,
          walletPartMinor: sum((f) => f.walletPartMinor),
          totalMinor: sum((f) => f.amountMinor),
        },
      };
    }
    // plan/47 RT4: accepted, refund not prepared yet (the return sweeper starts it).
    if (row.status === 'accepted') {
      return {
        refund: {
          status: 'pending',
          amountMinor: 0,
          walletMinor: 0,
          failureCode: null,
          succeededAt: null,
        },
        breakdown: null,
      };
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
      way: BuyerReturnView['way'];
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
      sendBackPickedUpAt: Date | null;
      replacementSubOrderId: string | null;
      disputeId: string | null;
      subOrder: { replacementOfReturnId: string | null };
      lines: {
        id: string;
        orderLineId: string;
        qty: number;
        isOpen: boolean;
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
        toBuyer: boolean;
        createdAt: Date;
      }[];
    },
    stored: { refund: ReturnRefundState | null; breakdown: RefundBreakdown },
  ): BuyerReturnView {
    // The buyer's code: for the pickup, and on a send-back trip once the items are on board.
    const showCode =
      row.status === 'approved' ||
      row.status === 'pickup_assigned' ||
      (row.status === 'sending_back' && row.sendBackPickedUpAt !== null);
    const breakdown = stored.breakdown;

    return {
      id: row.id,
      returnNumber: row.returnNumber,
      orderId: row.orderId,
      subOrderId: row.subOrderId,
      status: row.status,
      resolution: row.resolution,
      reasonKind: row.reasonKind,
      returnCode: showCode ? this.decryptCode(row.returnCodeHash) : null,
      way: row.way,
      carrierLabels: [],
      refund: stored.refund,
      canEscalate: canEscalate(row, new Date()),
      sendBackPickedUpAt: row.sendBackPickedUpAt?.toISOString() ?? null,
      replacementSubOrderId: row.replacementSubOrderId,
      ofReplacement: row.subOrder.replacementOfReturnId !== null,
      disputeId: row.disputeId,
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
        toBuyer: a.toBuyer,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }
}
