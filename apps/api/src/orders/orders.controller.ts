import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  ordersListQuerySchema,
  type OrderDetailView,
  type OrdersListResponse,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { OrdersService } from './orders.service.js';

@Controller('orders/v1/me/orders')
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{
    data: OrdersListResponse['data'];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const parsed = ordersListQuerySchema.parse(query);
    const res = await this.ordersService.listMyOrders(actor.accountId, parsed.limit, parsed.cursor);
    return ok(req, res.data, {
      nextCursor: res.meta.nextCursor,
      count: res.meta.count,
    });
  }

  @Get(':orderNumber')
  async getByOrderNumber(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderNumber') orderNumber: string,
  ): Promise<{ data: OrderDetailView; meta: { requestId: string } }> {
    const data = await this.ordersService.getMyOrderByNumber(actor.accountId, orderNumber);
    return ok(req, data);
  }
}
