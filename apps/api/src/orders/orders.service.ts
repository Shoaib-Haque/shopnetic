import { Injectable } from '@nestjs/common';
import {
  type OrderDetailView,
  type OrderSummaryView,
  type OrdersListResponse,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from '../common/app-error.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { toOrderDetailView } from './order-mapper.js';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly deliveryCodes: DeliveryCodeService,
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

    const waiting = o.paymentMethodType === 'card' ? o.subOrders : [];
    const codes = await this.deliveryCodes.forBuyer(
      waiting.filter((s) => s.status === 'picked_up').map((s) => s.id),
    );
    return toOrderDetailView(o, codes);
  }
}
