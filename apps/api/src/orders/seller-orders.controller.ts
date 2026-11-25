import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  sellerOrderActionRequestSchema,
  sellerOrderCancelRequestSchema,
  sellerOrderReceivedBackRequestSchema,
  sellerOrderSettingsSchema,
  sellerOrdersListQuerySchema,
  type SellerOrderActionRequest,
  type SellerOrderCancelRequest,
  type SellerOrderCounts,
  type SellerOrderReceivedBackRequest,
  type SellerOrderDetail,
  type SellerOrderSettings,
  type SellerOrderSummary,
  type SellerOrdersListQuery,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { SellerOrdersService } from './seller-orders.service.js';

const listQuery = new ZodBodyPipe(sellerOrdersListQuerySchema);
const actionBody = new ZodBodyPipe(sellerOrderActionRequestSchema);
const receivedBackBody = new ZodBodyPipe(sellerOrderReceivedBackRequestSchema);
const cancelBody = new ZodBodyPipe(sellerOrderCancelRequestSchema);
const settingsBody = new ZodBodyPipe(sellerOrderSettingsSchema);
/** A malformed id is simply not there. */
const orderId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Seller's own orders (plan/42 sections 7 and 8, OL-3). */
@Controller('seller/v1')
@UseGuards(AuthGuard)
export class SellerOrdersController {
  constructor(private readonly orders: SellerOrdersService) {}

  @Get('orders')
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: SellerOrdersListQuery,
  ): Promise<{
    data: SellerOrderSummary[];
    meta: { requestId: string; nextCursor: string | null; counts: SellerOrderCounts };
  }> {
    const page = await this.orders.list(actor, query);
    return ok(req, page.data, { nextCursor: page.nextCursor, counts: page.counts });
  }

  @Get('order-settings')
  async settings(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<SellerOrderSettings>> {
    return ok(req, await this.orders.getSettings(actor));
  }

  @Put('order-settings')
  async updateSettings(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(settingsBody) body: SellerOrderSettings,
  ): Promise<Envelope<SellerOrderSettings>> {
    return ok(req, await this.orders.updateSettings(actor, body, meta(req)));
  }

  @Get('orders/:id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.get(actor, id));
  }

  @Post('orders/:id/confirm')
  @HttpCode(200)
  async confirm(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Body(actionBody) body: SellerOrderActionRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.confirm(actor, id, body.expectedUpdatedAt, meta(req)));
  }

  @Post('orders/:id/pack')
  @HttpCode(200)
  async pack(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Body(actionBody) body: SellerOrderActionRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.pack(actor, id, body.expectedUpdatedAt, meta(req)));
  }

  @Post('orders/:id/received-back')
  @HttpCode(200)
  async receivedBack(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Body(receivedBackBody) body: SellerOrderReceivedBackRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.receivedBack(actor, id, body, meta(req)));
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Body(cancelBody) body: SellerOrderCancelRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.cancel(actor, id, body, meta(req)));
  }
}
