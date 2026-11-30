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
  adminCreateSpendTierInputSchema,
  pauseResumeSpendTierInputSchema,
  publicSpendTierQuerySchema,
  sellerCreateSpendTierInputSchema,
  spendTierListQuerySchema,
  updateSpendTierInputSchema,
  type AdminCreateSpendTierInput,
  type PauseResumeSpendTierInput,
  type PublicSpendTierQuery,
  type PublicSpendTierView,
  type SellerCreateSpendTierInput,
  type SpendTierListQuery,
  type SpendTierView,
  type UpdateSpendTierInput,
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
import { SpendTierService } from './spend-tier.service.js';

const listQuery = new ZodBodyPipe(spendTierListQuerySchema);
const publicQuery = new ZodBodyPipe(publicSpendTierQuerySchema);
const adminCreateBody = new ZodBodyPipe(adminCreateSpendTierInputSchema);
const sellerCreateBody = new ZodBodyPipe(sellerCreateSpendTierInputSchema);
const updateBody = new ZodBodyPipe(updateSpendTierInputSchema);
const pauseResumeBody = new ZodBodyPipe(pauseResumeSpendTierInputSchema);
const tierIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Spend tier not found' }),
});

@Controller('admin/v1/spend-tiers')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.COUPON_MANAGE)
export class AdminSpendTiersController {
  constructor(private readonly spendTiers: SpendTierService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: SpendTierListQuery,
  ): Promise<{
    data: SpendTierView[];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const page = await this.spendTiers.listAdminTiers(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(adminCreateBody) input: AdminCreateSpendTierInput,
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.createAdminTier(actor, input, requestMeta(req));
    return ok(req, data);
  }

  @Get(':id')
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.getAdminTier(actor, id);
    return ok(req, data);
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(updateBody) input: UpdateSpendTierInput,
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.updateAdminTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeSpendTierInput = {},
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.pauseAdminTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeSpendTierInput = {},
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.resumeAdminTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }
}

@Controller('seller/v1/spend-tiers')
@UseGuards(AuthGuard)
export class SellerSpendTiersController {
  constructor(private readonly spendTiers: SpendTierService) {}

  @Get()
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(listQuery) query: SpendTierListQuery,
  ): Promise<{
    data: SpendTierView[];
    meta: { requestId: string; nextCursor: string | null; count: number };
  }> {
    const page = await this.spendTiers.listSellerTiers(actor, query);
    return ok(req, page.data, page.meta);
  }

  @Post()
  async create(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(sellerCreateBody) input: SellerCreateSpendTierInput,
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.createSellerTier(actor, input, requestMeta(req));
    return ok(req, data);
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(updateBody) input: UpdateSpendTierInput,
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.updateSellerTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeSpendTierInput = {},
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.pauseSellerTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }

  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', tierIdPipe) id: string,
    @Body(pauseResumeBody) input: PauseResumeSpendTierInput = {},
  ): Promise<{ data: SpendTierView; meta: { requestId: string } }> {
    const data = await this.spendTiers.resumeSellerTier(actor, id, input, requestMeta(req));
    return ok(req, data);
  }
}

@Controller('promotions/v1/spend-tiers')
export class PublicSpendTiersController {
  constructor(private readonly spendTiers: SpendTierService) {}

  @Get('public')
  @Header('Cache-Control', 'public, max-age=60')
  async listPublic(
    @Req() req: Request,
    @Query(publicQuery) query: PublicSpendTierQuery,
  ): Promise<{ data: PublicSpendTierView[]; meta: { requestId: string } }> {
    const data = await this.spendTiers.listPublicTiers(query.sellerId);
    return ok(req, data);
  }
}
