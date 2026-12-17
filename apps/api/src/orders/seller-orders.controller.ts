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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  requestLabelSchema,
  voidLabelSchema,
  type LabelFileLink,
  type RequestLabel,
  type VoidLabel,
  sellerOrderActionRequestSchema,
  sellerOrderCancelRequestSchema,
  sellerOrderPackRequestSchema,
  sellerOrderSplitRequestSchema,
  sellerOrderReceivedBackRequestSchema,
  sellerOrderSettingsSchema,
  sellerOrdersListQuerySchema,
  type DocumentDownload,
  type SellerOrderActionRequest,
  type SellerOrderCancelRequest,
  type SellerOrderCounts,
  type SellerOrderPackRequest,
  type SellerOrderSplitRequest,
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
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { OrderDocumentsService } from './order-documents.service.js';
import { SellerOrdersService } from './seller-orders.service.js';

const listQuery = new ZodBodyPipe(sellerOrdersListQuerySchema);
const actionBody = new ZodBodyPipe(sellerOrderActionRequestSchema);
const packBody = new ZodBodyPipe(sellerOrderPackRequestSchema);
const receivedBackBody = new ZodBodyPipe(sellerOrderReceivedBackRequestSchema);
const splitBody = new ZodBodyPipe(sellerOrderSplitRequestSchema);
const cancelBody = new ZodBodyPipe(sellerOrderCancelRequestSchema);
const settingsBody = new ZodBodyPipe(sellerOrderSettingsSchema);
const labelBody = new ZodBodyPipe(requestLabelSchema);
const voidLabelBody = new ZodBodyPipe(voidLabelSchema);
const labelBoxId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box' }),
});
/** A malformed id is simply not there. */
const orderId = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' }),
});
const boxIdPipe = new ParseUUIDPipe({
  optional: true,
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box' }),
});
const documentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Seller's own orders (plan/42 sections 7 and 8, OL-3). */
@Controller('seller/v1')
@UseGuards(AuthGuard)
export class SellerOrdersController {
  constructor(
    private readonly orders: SellerOrdersService,
    private readonly documents: OrderDocumentsService,
  ) {}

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

  @Get('orders/:id/documents/:documentId/download')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:document-download', limit: 30, windowSeconds: 60 })
  async downloadDocument(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Param('documentId', documentIdPipe) documentId: string,
  ): Promise<Envelope<DocumentDownload>> {
    return ok(req, await this.documents.downloadForSeller(actor.accountId, id, documentId));
  }

  @Get('orders/:id/packing-slip')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:packing-slip', limit: 30, windowSeconds: 60 })
  async packingSlip(
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Query('boxId', boxIdPipe) boxId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const { pdf, filename } = await this.documents.packingSlipForSeller(actor.accountId, id, boxId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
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
    @Body(packBody) body: SellerOrderPackRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    const { expectedUpdatedAt, boxId } = body;
    return ok(req, await this.orders.pack(actor, id, expectedUpdatedAt, meta(req), boxId));
  }

  @Post('orders/:id/split')
  @HttpCode(200)
  async split(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Body(splitBody) body: SellerOrderSplitRequest,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.split(actor, id, body, meta(req)));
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

  /** plan/50 SH-T37: buys the carrier label of one box; rate-limited like other paid actions. */
  @Post('orders/:id/boxes/:boxId/label')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller:label', limit: 20, windowSeconds: 60 })
  async requestLabel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Param('boxId', labelBoxId) boxId: string,
    @Body(labelBody) body: RequestLabel,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.requestLabel(actor, id, boxId, body));
  }

  @Post('orders/:id/boxes/:boxId/label/void')
  @HttpCode(200)
  async voidLabel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Param('boxId', labelBoxId) boxId: string,
    @Body(voidLabelBody) body: VoidLabel,
  ): Promise<Envelope<SellerOrderDetail>> {
    return ok(req, await this.orders.voidLabel(actor, id, boxId, body));
  }

  @Get('orders/:id/boxes/:boxId/label/file')
  async labelFile(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', orderId) id: string,
    @Param('boxId', labelBoxId) boxId: string,
  ): Promise<Envelope<LabelFileLink>> {
    return ok(req, await this.orders.labelFile(actor, id, boxId));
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
