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
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminAccessBlockRequestSchema,
  adminAddDownloadsRequestSchema,
  adminDigitalOfferListQuerySchema,
  adminDigitalSaleListQuerySchema,
  digitalReviewRequestSchema,
  setSellerDigitalRequestSchema,
  type AdminAccessBlockRequest,
  type AdminAddDownloadsRequest,
  type AdminDigitalOfferListQuery,
  type AdminDigitalSale,
  type AdminDigitalSaleDetail,
  type AdminDigitalSaleListQuery,
  type DigitalFileLink,
  type DigitalOffer,
  type DigitalReviewRequest,
  type SellerWithShop,
  type SetSellerDigitalRequest,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AdminDigitalSalesService } from './admin-digital-sales.service.js';
import { DigitalService } from './digital.service.js';

const listQuery = new ZodBodyPipe(adminDigitalOfferListQuerySchema);
const reviewBody = new ZodBodyPipe(digitalReviewRequestSchema);
const sellerBody = new ZodBodyPipe(setSellerDigitalRequestSchema);
const salesQuery = new ZodBodyPipe(adminDigitalSaleListQuerySchema);
const downloadsBody = new ZodBodyPipe(adminAddDownloadsRequestSchema);
const blockBody = new ZodBodyPipe(adminAccessBlockRequestSchema);
const uuid = (
  code:
    | 'DIGITAL_OFFER_NOT_FOUND'
    | 'DIGITAL_FILE_NOT_FOUND'
    | 'SELLER_NOT_FOUND'
    | 'DIGITAL_ACCESS_NOT_FOUND',
) =>
  new ParseUUIDPipe({ exceptionFactory: () => new AppError(code, 404, { detail: 'not found' }) });
const WRITE_LIMIT = { name: 'admin:digital', limit: 30, windowSeconds: 60 };

type Envelope<T> = { data: T; meta: { requestId: string; nextCursor?: string } };

/**
 * Staff side of digital goods: allow sellers, review offers, open files (plan/51 DG1); digital
 * sales with the access log, more downloads and blocks (DG5).
 */
@Controller('admin/v1/digital')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.DIGITAL_MANAGE)
export class AdminDigitalController {
  constructor(
    private readonly digital: DigitalService,
    private readonly sales: AdminDigitalSalesService,
  ) {}

  @Get('sales')
  async salesList(
    @Req() req: Request,
    @Query(salesQuery) query: AdminDigitalSaleListQuery,
  ): Promise<Envelope<AdminDigitalSale[]>> {
    const { items, nextCursor } = await this.sales.list(query);
    const base = ok(req, items);
    return { data: base.data, meta: { ...base.meta, ...(nextCursor ? { nextCursor } : {}) } };
  }

  @Get('sales/:accessId')
  async sale(
    @Req() req: Request,
    @Param('accessId', uuid('DIGITAL_ACCESS_NOT_FOUND')) accessId: string,
  ): Promise<Envelope<AdminDigitalSaleDetail>> {
    return ok(req, await this.sales.detail(accessId));
  }

  @Post('sales/:accessId/downloads')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async addDownloads(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accessId', uuid('DIGITAL_ACCESS_NOT_FOUND')) accessId: string,
    @Body(downloadsBody) body: AdminAddDownloadsRequest,
  ): Promise<Envelope<AdminDigitalSaleDetail>> {
    return ok(req, await this.sales.addDownloads(accessId, body, actor, meta(req)));
  }

  @Post('sales/:accessId/block')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async block(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accessId', uuid('DIGITAL_ACCESS_NOT_FOUND')) accessId: string,
    @Body(blockBody) body: AdminAccessBlockRequest,
  ): Promise<Envelope<AdminDigitalSaleDetail>> {
    return ok(req, await this.sales.block(accessId, body, actor, meta(req)));
  }

  @Post('sales/:accessId/unblock')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async unblock(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accessId', uuid('DIGITAL_ACCESS_NOT_FOUND')) accessId: string,
    @Body(blockBody) body: AdminAccessBlockRequest,
  ): Promise<Envelope<AdminDigitalSaleDetail>> {
    return ok(req, await this.sales.unblock(accessId, body, actor, meta(req)));
  }

  @Put('sellers/:sellerId')
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async setSeller(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', uuid('SELLER_NOT_FOUND')) sellerId: string,
    @Body(sellerBody) body: SetSellerDigitalRequest,
  ): Promise<Envelope<SellerWithShop>> {
    return ok(req, await this.digital.setSellerDigital(sellerId, body.allowed, actor, meta(req)));
  }

  @Get('offers')
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminDigitalOfferListQuery,
  ): Promise<Envelope<DigitalOffer[]>> {
    const { items, nextCursor } = await this.digital.adminList(query);
    const base = ok(req, items);
    return { data: base.data, meta: { ...base.meta, ...(nextCursor ? { nextCursor } : {}) } };
  }

  @Get('offers/:offerId')
  async offer(
    @Req() req: Request,
    @Param('offerId', uuid('DIGITAL_OFFER_NOT_FOUND')) offerId: string,
  ): Promise<Envelope<DigitalOffer>> {
    return ok(req, await this.digital.adminOffer(offerId));
  }

  @Post('offers/:offerId/review')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async review(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('offerId', uuid('DIGITAL_OFFER_NOT_FOUND')) offerId: string,
    @Body(reviewBody) body: DigitalReviewRequest,
  ): Promise<Envelope<DigitalOffer>> {
    return ok(req, await this.digital.review(offerId, body, actor, meta(req)));
  }

  @Post('files/:fileId/link')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit(WRITE_LIMIT)
  async fileLink(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('fileId', uuid('DIGITAL_FILE_NOT_FOUND')) fileId: string,
  ): Promise<Envelope<DigitalFileLink>> {
    return ok(req, await this.digital.adminFileLink(fileId, actor, meta(req)));
  }
}
