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
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminCancelRequestSchema,
  adminOrderListQuerySchema,
  sendBackRequestSchema,
  type AdminCancelRequest,
  type AdminOrderDetail,
  type AdminOrderListQuery,
  type AdminOrderSummary,
  type DocumentDownload,
  type SendBackRequest,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { OrderDocumentsService } from './order-documents.service.js';

const listQuery = new ZodBodyPipe(adminOrderListQuerySchema);
const cancelBody = new ZodBodyPipe(adminCancelRequestSchema);
const sendBackBody = new ZodBodyPipe(sendBackRequestSchema);
const notFound = (): AppError =>
  new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
const orderId = new ParseUUIDPipe({ exceptionFactory: notFound });
const parcelId = new ParseUUIDPipe({ exceptionFactory: notFound });
const boxIdPipe = new ParseUUIDPipe({
  optional: true,
  exceptionFactory: () => new AppError('PARCEL_NOT_FOUND', 404, { detail: 'no such box' }),
});
const documentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('DOCUMENT_NOT_FOUND', 404, { detail: 'document not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** Orders for admins (plan/42 sections 7 and 8, OL-7a). Delivery staff do not have `order:manage`. */
@Controller('admin/v1/orders')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_MANAGE)
export class AdminOrdersController {
  constructor(
    private readonly orders: AdminOrdersService,
    private readonly documents: OrderDocumentsService,
  ) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminOrderListQuery,
  ): Promise<{
    data: AdminOrderSummary[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const page = await this.orders.list(query);
    return ok(req, page.data, { nextCursor: page.nextCursor });
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @Param('id', orderId) id: string,
  ): Promise<Envelope<AdminOrderDetail>> {
    return ok(req, await this.orders.get(id));
  }

  @Get(':id/documents/:documentId/download')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:document-download', limit: 30, windowSeconds: 60 })
  async downloadDocument(
    @Req() req: Request,
    @Param('id', orderId) id: string,
    @Param('documentId', documentIdPipe) documentId: string,
  ): Promise<Envelope<DocumentDownload>> {
    return ok(req, await this.documents.downloadForAdmin(id, documentId));
  }

  @Get(':id/parcels/:subOrderId/packing-slip')
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:packing-slip', limit: 30, windowSeconds: 60 })
  async packingSlip(
    @Param('id', orderId) id: string,
    @Param('subOrderId', parcelId) subOrderId: string,
    @Query('boxId', boxIdPipe) boxId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const { pdf, filename } = await this.documents.packingSlipForAdmin(id, subOrderId, boxId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdf);
  }

  @Post('parcels/:id/cancel')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:order-cancel', limit: 30, windowSeconds: 60 })
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(cancelBody) body: AdminCancelRequest,
  ): Promise<Envelope<AdminOrderDetail>> {
    return ok(req, await this.orders.cancel(actor, id, body, meta(req)));
  }

  @Post('parcels/:id/send-back')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:order-send-back', limit: 30, windowSeconds: 60 })
  async sendBack(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', parcelId) id: string,
    @Body(sendBackBody) body: SendBackRequest,
  ): Promise<Envelope<AdminOrderDetail>> {
    return ok(req, await this.orders.sendBack(actor, id, body, meta(req)));
  }
}
