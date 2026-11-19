import { Injectable } from '@nestjs/common';
import {
  type AddressView,
  type OrderDetailView,
  type OrderSummaryView,
  type OrdersListResponse,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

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
            lines: true,
          },
        },
      },
    });

    const hasMore = rows.length > take;
    const pageRows = hasMore ? rows.slice(0, take) : rows;
    const nextCursor = hasMore ? (pageRows[pageRows.length - 1]?.id ?? null) : null;

    const data: OrderSummaryView[] = pageRows.map((o) => {
      let itemCount = 0;
      const sellerNames = new Set<string>();
      const itemThumbnails: string[] = [];

      for (const so of o.subOrders) {
        sellerNames.add(so.sellerNameSnapshot);
        for (const line of so.lines) {
          itemCount += line.qty;
          if (line.mediaKey && !itemThumbnails.includes(line.mediaKey)) {
            itemThumbnails.push(line.mediaKey);
          }
        }
      }

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        currency: 'USD',
        itemsSubtotalMinor: Number(o.itemsSubtotalMinor),
        shippingTotalMinor: Number(o.shippingTotalMinor),
        taxTotalMinor: Number(o.taxTotalMinor),
        grandTotalMinor: Number(o.grandTotalMinor),
        itemCount,
        placedAt: o.placedAt.toISOString(),
        sellerNames: Array.from(sellerNames),
        itemThumbnails,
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
          include: {
            lines: true,
          },
        },
        events: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!o) {
      throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'Order not found' });
    }

    return {
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status,
      currency: 'USD',
      itemsSubtotalMinor: Number(o.itemsSubtotalMinor),
      shippingTotalMinor: Number(o.shippingTotalMinor),
      taxTotalMinor: Number(o.taxTotalMinor),
      grandTotalMinor: Number(o.grandTotalMinor),
      shippingAddress: o.shippingAddress as AddressView,
      placedAt: o.placedAt.toISOString(),
      subOrders: o.subOrders.map((so) => ({
        id: so.id,
        sellerId: so.sellerId,
        sellerName: so.sellerNameSnapshot,
        status: so.status,
        itemsSubtotalMinor: Number(so.itemsSubtotalMinor),
        shippingMinor: Number(so.shippingMinor),
        taxMinor: Number(so.taxMinor),
        totalMinor: Number(so.totalMinor),
        handlingDays: so.handlingDays,
        lines: so.lines.map((l) => {
          const t = l.titleSnapshot as Record<string, unknown> | null;
          const title =
            typeof t === 'string' ? t : typeof t?.en === 'string' ? (t.en as string) : 'Product';
          return {
            id: l.id,
            offerId: l.offerId,
            variantId: l.variantId,
            productId: l.productId,
            title,
            mediaKey: l.mediaKey,
            qty: l.qty,
            unitPriceMinor: Number(l.unitPriceMinor),
            lineTotalMinor: Number(l.lineTotalMinor),
            taxMinor: Number(l.taxMinor),
          };
        }),
      })),
      events: o.events.map((e) => ({
        id: e.id,
        subOrderId: e.subOrderId,
        type: e.type,
        payload: e.payload as Record<string, unknown>,
        createdAt: e.createdAt.toISOString(),
      })),
    };
  }
}
