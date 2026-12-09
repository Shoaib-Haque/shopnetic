import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  buyerCancelRequestSchema,
  ordersListQuerySchema,
  type BuyerCancelRequest,
  type DocumentDownload,
  type OrderDetailView,
  type OrdersListResponse,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { OrdersService } from './orders.service.js';

const cancelBody = new ZodBodyPipe(buyerCancelRequestSchema);
/** A malformed id is simply not there. */
const subOrderId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' }),
});
const documentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' }),
});

@Controller('orders/v1/me/orders')
@UseGuards(AuthGuard)
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly documents: OrderDocumentsService,
  ) {}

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

  @Post(':orderNumber/sub-orders/:id/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderNumber') orderNumber: string,
    @Param('id', subOrderId) id: string,
    @Body(cancelBody) body: BuyerCancelRequest,
  ): Promise<{ data: OrderDetailView; meta: { requestId: string } }> {
    return ok(
      req,
      await this.ordersService.cancelMySubOrder(actor, orderNumber, id, body, meta(req)),
    );
  }

  @Get(':orderNumber/documents/:documentId/download')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'orders:document-download', limit: 30, windowSeconds: 60 })
  async downloadDocument(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('orderNumber') orderNumber: string,
    @Param('documentId', documentIdPipe) documentId: string,
  ): Promise<{ data: DocumentDownload; meta: { requestId: string } }> {
    return ok(req, await this.documents.downloadForBuyer(actor.accountId, orderNumber, documentId));
  }
}
