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
  adminCreateBogoDealInputSchema,
  bogoDealListQuerySchema,
  bogoProductOptionQuerySchema,
  pauseResumeBogoDealInputSchema,
  publicDealQuerySchema,
  sellerCreateBogoDealInputSchema,
  updateBogoDealInputSchema,
  type AdminCreateBogoDealInput,
  type BogoDealListQuery,
  type BogoDealView,
  type BogoProductOption,
  type BogoProductOptionQuery,
  type PauseResumeBogoDealInput,
  type PublicDealQuery,
  type PublicDealView,
  type SellerCreateBogoDealInput,
  type UpdateBogoDealInput,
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
import { BogoDealService } from './bogo-deal.service.js';

const listQuery = new ZodBodyPipe(bogoDealListQuerySchema);
const optionQuery = new ZodBodyPipe(bogoProductOptionQuerySchema);
const publicQuery = new ZodBodyPipe(publicDealQuerySchema);
const adminCreateBody = new ZodBodyPipe(adminCreateBogoDealInputSchema);
const sellerCreateBody = new ZodBodyPipe(sellerCreateBogoDealInputSchema);
const updateBody = new ZodBodyPipe(updateBogoDealInputSchema);
const pauseResumeBody = new ZodBodyPipe(pauseResumeBogoDealInputSchema);
const dealIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Deal not found' }),
});

type One<T> = { data: T; meta: { requestId: string } };
type Page<T> = { data: T[]; meta: { requestId: string; nextCursor: string | null; count: number } };

/** plan/34 BG12: admin "Buy X get Y" deals (coupon:manage). */
@Controller('admin/v1/bogo-deals')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.COUPON_MANAGE)
export class AdminBogoDealsController {
  constructor(private readonly deals: BogoDealService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: BogoDealListQuery,
  ): Promise<Page<BogoDealView>> {
    const page = await this.deals.listAdminDeals(actor, query);
    return ok(req, page.data, page.meta);
  }

  /** Product picker: the chosen seller's live products with an active offer. */
  @Get('product-options')
  async productOptions(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(optionQuery) query: BogoProductOptionQuery,
  ): Promise<One<BogoProductOption[]>> {
    return ok(req, await this.deals.listAdminProductOptions(actor, query));
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(adminCreateBody) input: AdminCreateBogoDealInput,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.createAdminDeal(actor, input, requestMeta(req)));
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.getAdminDeal(actor, id));
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(updateBody) input: UpdateBogoDealInput,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.updateAdminDeal(actor, id, input, requestMeta(req)));
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeBogoDealInput = {},
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.pauseAdminDeal(actor, id, input, requestMeta(req)));
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeBogoDealInput = {},
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.resumeAdminDeal(actor, id, input, requestMeta(req)));
  }
}

/** plan/34 BG12: a seller's own deals. */
@Controller('seller/v1/bogo-deals')
@UseGuards(AuthGuard)
export class SellerBogoDealsController {
  constructor(private readonly deals: BogoDealService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: BogoDealListQuery,
  ): Promise<Page<BogoDealView>> {
    const page = await this.deals.listSellerDeals(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Get('product-options')
  async productOptions(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(optionQuery) query: BogoProductOptionQuery,
  ): Promise<One<BogoProductOption[]>> {
    return ok(req, await this.deals.listSellerProductOptions(actor, query));
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(sellerCreateBody) input: SellerCreateBogoDealInput,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.createSellerDeal(actor, input, requestMeta(req)));
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.getSellerDeal(actor, id));
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(updateBody) input: UpdateBogoDealInput,
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.updateSellerDeal(actor, id, input, requestMeta(req)));
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeBogoDealInput = {},
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.pauseSellerDeal(actor, id, input, requestMeta(req)));
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', dealIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeBogoDealInput = {},
  ): Promise<One<BogoDealView>> {
    return ok(req, await this.deals.resumeSellerDeal(actor, id, input, requestMeta(req)));
  }
}

/** plan/34 BG12: live deals for PDP and shop badges. */
@Controller('promotions/v1/bogo-deals')
export class PublicBogoDealsController {
  constructor(private readonly deals: BogoDealService) {}

  @Get('public')
  @Header('Cache-Control', 'public, max-age=60')
  async listPublic(
    @Req() req: Request,
    @Query(publicQuery) query: PublicDealQuery,
  ): Promise<One<PublicDealView[]>> {
    return ok(
      req,
      await this.deals.listPublicDeals({
        ...(query.sellerId ? { sellerId: query.sellerId } : {}),
        ...(query.productId ? { productId: query.productId } : {}),
      }),
    );
  }
}
