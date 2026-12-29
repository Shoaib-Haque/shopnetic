import {
  Body,
  Controller,
  Get,
  Header,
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
  acceptCoFundedCouponInputSchema,
  adminCreateCouponInputSchema,
  couponListQuerySchema,
  pauseResumeCouponInputSchema,
  publicCouponQuerySchema,
  sellerCreateCouponInputSchema,
  updateCouponInputSchema,
  type AcceptCoFundedCouponInput,
  type AdminCreateCouponInput,
  type CouponListQuery,
  type CouponView,
  type PauseResumeCouponInput,
  type PublicCouponQuery,
  type PublicCouponView,
  type SellerCreateCouponInput,
  type UpdateCouponInput,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { CouponService } from './coupon.service.js';

const listQuery = new ZodBodyPipe(couponListQuerySchema);
const publicCouponQuery = new ZodBodyPipe(publicCouponQuerySchema);
const adminCreateBody = new ZodBodyPipe(adminCreateCouponInputSchema);
const sellerCreateBody = new ZodBodyPipe(sellerCreateCouponInputSchema);
const updateBody = new ZodBodyPipe(updateCouponInputSchema);
const acceptBody = new ZodBodyPipe(acceptCoFundedCouponInputSchema);
const pauseResumeBody = new ZodBodyPipe(pauseResumeCouponInputSchema);
const couponIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('COUPON_NOT_FOUND', 404, { detail: 'Coupon not found' }),
});

@Controller('admin/v1/coupons')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.COUPON_MANAGE)
export class AdminCouponsController {
  constructor(private readonly coupons: CouponService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const page = await this.coupons.listAdminCoupons(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(adminCreateBody) input: AdminCreateCouponInput,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.createAdminCoupon(actor, input, requestMeta(req));
    return ok(req, data);
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.getAdminCoupon(actor, id);
    return ok(req, data);
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(updateBody) input: UpdateCouponInput,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.updateAdminCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeCouponInput = {},
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.pauseAdminCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeCouponInput = {},
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.resumeAdminCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }
}

@Controller('seller/v1/coupons')
@UseGuards(AuthGuard)
export class SellerCouponsController {
  constructor(private readonly coupons: CouponService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const page = await this.coupons.listSellerCoupons(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Get('co-funded')
  async listCoFunded(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: CouponListQuery,
  ): Promise<{
    data: CouponView[];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const page = await this.coupons.listSellerCoFundedOffers(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Post('co-funded/:id/accept')
  @HttpCode(200)
  async acceptCoFunded(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(acceptBody) input: AcceptCoFundedCouponInput,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.acceptCoFundedCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post('co-funded/:id/stop')
  @HttpCode(200)
  async stopCoFunded(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.stopCoFundedCoupon(actor, id, requestMeta(req));
    return ok(req, data);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(sellerCreateBody) input: SellerCreateCouponInput,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.createSellerCoupon(actor, input, requestMeta(req));
    return ok(req, data);
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(updateBody) input: UpdateCouponInput,
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.updateSellerCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeCouponInput = {},
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.pauseSellerCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', couponIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeCouponInput = {},
  ): Promise<{ data: CouponView; meta: { requestId: string } }> {
    const data = await this.coupons.resumeSellerCoupon(actor, id, input, requestMeta(req));
    return ok(req, data);
  }
}

@Controller('coupons/v1/public')
export class PublicCouponsController {
  constructor(private readonly coupons: CouponService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async list(
    @Req() req: Request,
    @Query(publicCouponQuery) query: PublicCouponQuery,
  ): Promise<{ data: PublicCouponView[]; meta: { requestId: string } }> {
    const data = await this.coupons.listPublicCoupons(query.sellerId);
    return ok(req, data);
  }
}
