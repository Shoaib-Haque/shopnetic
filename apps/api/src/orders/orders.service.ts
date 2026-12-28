import { Injectable, Optional } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  cancelStatusOf,
  canTransition,
  isLateForBuyer,
  type BuyerCancelRequest,
  type OrderDetailView,
  type OrderSummaryView,
  type OrdersListResponse,
  type ParcelStatus,
  type SubOrderStatus,
  type ProductDepartment,
} from '@shopnetic/contracts';
import { cashDueMinor, isOrderHeld } from '@shopnetic/payments';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { SpendTierService } from '../coupons/spend-tier.service.js';
import { BogoDealService } from '../coupons/bogo-deal.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { boxLabels, boxRefunds, boxSelect } from './box-view.js';
import { campaignEntrySelect } from './campaign-line.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { ReturnsService } from './returns.service.js';
import { disputeRefusals } from './dispute-window.js';
import { toOrderDetailView } from './order-mapper.js';
import { loadProductDepartments } from '../catalog/product-department.js';
import { parcelPayments } from './parcel-payment.js';
import { cancelLocked, cancelOneBox, lockSubOrder } from './sub-order-change.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deliveryCodes: DeliveryCodeService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
    @Optional() private readonly spendTiers?: SpendTierService,
    @Optional() private readonly bogoDeals?: BogoDealService,
    @Optional() private readonly documents?: OrderDocumentsService,
    @Optional() private readonly returns?: ReturnsService,
  ) {}

  async listMyOrders(
    accountId: string,
    limit: number = 10,
    cursor?: string,
  ): Promise<OrdersListResponse> {
    const take = Math.min(Math.max(1, limit), 50);

    const rows = await this.prisma.order.findMany({
      where: { accountId },
      orderBy: { id: 'desc' },
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        subOrders: {
          include: {
            lines: {
              include: { campaignEntry: campaignEntrySelect },
            },
            replacementOf: { select: { returnNumber: true } },
          },
        },
      },
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const departments = await loadProductDepartments(
      this.prisma,
      pageRows.flatMap((o) => o.subOrders.flatMap((so) => so.lines.map((l) => l.productId))),
    );

    const data: OrderSummaryView[] = pageRows.map((o) => {
      const byDepartment = new Map<string, { department: ProductDepartment; qty: number }>();
      let itemCount = 0;
      const sellerNames = new Set<string>();
      const itemThumbnails: string[] = [];

      for (const so of o.subOrders) {
        sellerNames.add(so.sellerNameSnapshot);
        for (const line of so.lines) {
          itemCount += line.qty;
          const department = departments.get(line.productId);
          if (department) {
            const entry = byDepartment.get(department.slug) ?? { department, qty: 0 };
            entry.qty += line.qty;
            byDepartment.set(department.slug, entry);
          }
          if (line.mediaKey && !itemThumbnails.includes(line.mediaKey)) {
            itemThumbnails.push(line.mediaKey);
          }
        }
      }

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        isBeingChecked: isOrderHeld(o) && o.status !== 'cancelled',
        currency: 'USD',
        itemsSubtotalMinor: Number(o.itemsSubtotalMinor),
        shippingTotalMinor: Number(o.shippingTotalMinor),
        taxTotalMinor: Number(o.taxTotalMinor),
        grandTotalMinor: Number(o.grandTotalMinor),
        itemCount,
        placedAt: o.placedAt.toISOString(),
        sellerNames: Array.from(sellerNames),
        itemThumbnails,
        departments: [...byDepartment.values()]
          .sort((a, b) => b.qty - a.qty)
          .map((d) => d.department),
        allDigital: o.subOrders.length > 0 && o.subOrders.every((so) => so.kind === 'digital'),
      };
    });

    return {
      data,
      meta: {
        nextCursor,
        count: data.length,
      },
    };
  }

  async getMyOrderByNumber(accountId: string, orderNumber: string): Promise<OrderDetailView> {
    const o = await this.prisma.order.findFirst({
      where: { orderNumber, accountId },
      include: {
        subOrders: {
          orderBy: { id: 'asc' },
          include: {
            lines: {
              include: { campaignEntry: campaignEntrySelect },
            },
            replacementOf: { select: { returnNumber: true } },
            parcels: { orderBy: { boxNo: 'asc' }, select: boxSelect },
          },
        },
        events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });

    if (!o) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'Order not found' });
    }

    // Card parcels, (plan/47 RT5) free replacement parcels on any order and (RT4) cash parcels the
    // wallet paid in full are delivered with the buyer's code; the others are proven by the cash.
    const waiting = o.subOrders.filter(
      (x) =>
        o.paymentMethodType === 'card' ||
        x.replacementOfReturnId !== null ||
        cashDueMinor(x) === 0n,
    );
    const packed = o.subOrders.filter((x) => cancelStatus(x) === 'packed').map((x) => x.id);
    const [
      codes,
      paymentFailed,
      refunds,
      refusals,
      spendTiers,
      deals,
      earned,
      docs,
      returnEligibility,
      parcelReturns,
      captures,
      labels,
    ] = await Promise.all([
      this.deliveryCodes.forBuyer(
        waiting
          .flatMap((x) => x.parcels)
          .filter((b) => b.status === 'picked_up')
          .map((b) => b.id),
      ),
      this.paymentFailed(this.prisma, packed),
      this.prisma.paymentRefund.findMany({
        // Of the part or of one box; return refunds show on their return (plan/47 RT3).
        where: { subOrderId: { in: o.subOrders.map((x) => x.id) }, returnId: null },
        select: {
          subOrderId: true,
          parcelId: true,
          amountMinor: true,
          walletPartMinor: true,
          status: true,
        },
      }),
      disputeRefusals(this.prisma, o.paymentMethodType, o.subOrders),
      this.spendTiers ? this.spendTiers.getOrderSpendTiers(o.id) : Promise.resolve([]),
      this.bogoDeals ? this.bogoDeals.getOrderDeals(o.id) : Promise.resolve([]),
      this.prisma.pointsEntry.findMany({
        where: { orderId: o.id, kind: 'earn' },
        select: { subOrderId: true, points: true },
      }),
      this.documents
        ? this.documents.loadForParcels(o.subOrders.map((x) => x.id))
        : Promise.resolve(new Map()),
      this.returns ? this.returns.buyerEligibility(o.subOrders) : Promise.resolve(new Map()),
      this.returns
        ? this.returns.loadParcelReturns(o.subOrders.map((x) => x.id))
        : Promise.resolve(new Map()),
      this.prisma.paymentCapture.findMany({
        where: { subOrderId: { in: o.subOrders.map((x) => x.id) }, status: 'succeeded' },
        select: { subOrderId: true },
      }),
      boxLabels(
        this.prisma,
        o.subOrders.flatMap((x) => x.parcels.flatMap((b) => (b.way === 'carrier' ? b.id : []))),
      ),
    ]);
    const departments = await loadProductDepartments(
      this.prisma,
      o.subOrders.flatMap((x) => x.lines.map((l) => l.productId)),
    );
    return toOrderDetailView(o, {
      departments,
      codes,
      captured: new Set(captures.map((c) => c.subOrderId)),
      labels,
      documents: docs,
      returnEligibility,
      returns: parcelReturns,
      pointsEarned: new Map(
        earned.flatMap((e) => (e.subOrderId ? [[e.subOrderId, e.points] as const] : [])),
      ),
      paymentFailed,
      spendTiers,
      deals,
      disputable: new Set([...refusals].flatMap(([id, why]) => (why === null ? [id] : []))),
      // A declined refund is asked again by an admin, so for the buyer it is still on its way.
      boxRefunds: boxRefunds(refunds),
      refunds: new Map(
        refunds
          .filter((r) => r.parcelId === null)
          .map((r) => [
            r.subOrderId,
            {
              amountMinor: Number(r.amountMinor),
              // plan/47 RT4: the wallet part is paid back at once, so only the card part waits.
              done: r.status === 'succeeded',
              walletMinor: Number(r.walletPartMinor),
            },
          ]),
      ),
    });
  }

  /**
   * The buyer cancels one seller's parcel (OL-D12); the card hold is released afterwards. With a box
   * id only that box, when it is late and another one has left (plan/50 SH-T16).
   */
  async cancelMySubOrder(
    actor: Actor,
    orderNumber: string,
    id: string,
    body: BuyerCancelRequest,
    meta: RequestMeta,
  ): Promise<OrderDetailView> {
    const by = { type: 'buyer', accountId: actor.accountId } as const;
    const { boxId } = body;
    if (boxId !== undefined) {
      const refund = await this.prisma.$transaction(async (tx) => {
        const sub = await lockSubOrder(
          tx,
          { id, order: { orderNumber, accountId: actor.accountId } },
          body.expectedUpdatedAt,
        );
        const cancel = { reason: body.reason, note: body.note || null };
        const deps = { payments: this.payments, stock: this.stock };
        return cancelOneBox(tx, deps, sub, boxId, by, cancel, meta);
      });
      if (refund) void this.payments.finishRefund(refund, by);
      return this.getMyOrderByNumber(actor.accountId, orderNumber);
    }
    const call = await this.prisma.$transaction(async (tx) => {
      const sub = await lockSubOrder(
        tx,
        { id, order: { orderNumber, accountId: actor.accountId } },
        body.expectedUpdatedAt,
      );
      const late = !isOrderHeld(sub.order) && isLateForBuyer(sub.status, sub.shipBy, new Date());
      const status = cancelStatus(sub);
      const paymentFailed = status === 'packed' && (await this.paymentFailed(tx, [id])).has(id);
      const allowed = canTransition(status, 'cancelled', 'buyer', { late, paymentFailed });
      if (!allowed.allowed) {
        throw new AppError('INVALID_TRANSITION', 409, {
          detail: `${status} -> cancelled is not allowed (${allowed.code})`,
        });
      }
      // plan/47 RT5 (review fix): the buyer cannot cancel a free replacement parcel.
      if (sub.replacementOfReturnId !== null) {
        throw new AppError('INVALID_TRANSITION', 409, {
          detail: 'a replacement parcel cannot be cancelled by the buyer',
        });
      }
      // It will count in the seller's score, so it has to be true.
      if (body.reason === 'late' && !late) {
        throw AppError.validation([
          { field: 'reason', rule: 'not_late', message: 'validation.not_late' },
        ]);
      }
      return cancelLocked(
        tx,
        { payments: this.payments, stock: this.stock },
        sub,
        by,
        { reason: body.reason, note: body.note || null },
        meta,
      );
    });
    // Not awaited: the buyer does not wait for the bank.
    if (call) void this.payments.finishCancel(call, by);
    return this.getMyOrderByNumber(actor.accountId, orderNumber);
  }

  /** Packed parcels whose card was declined at pickup (plan/42 section 5: the buyer may cancel). */
  private async paymentFailed(
    db: Parameters<typeof parcelPayments>[0],
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const payments = await parcelPayments(db, ids);
    return new Set(
      ids.filter((x) => payments.get(x) === 'declined' || payments.get(x) === 'blocked'),
    );
  }
}

function cancelStatus(sub: {
  status: SubOrderStatus;
  parcels: readonly { status: ParcelStatus }[];
}): SubOrderStatus {
  return cancelStatusOf(
    sub.status,
    sub.parcels.map((p) => p.status),
  );
}
