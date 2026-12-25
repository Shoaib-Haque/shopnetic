import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminSellerAppealListQuerySchema,
  adminSellerHealthListQuerySchema,
  createSellerAppealRequestSchema,
  decideSellerAppealRequestSchema,
  sellerAppealUploadUrlRequestSchema,
  sellerHealthCaseActionSchema,
  type AdminSellerAppealRow,
  type AdminSellerHealthDetail,
  type AdminSellerHealthList,
  type SellerAppealUploadUrlResponse,
  type SellerHealth,
  type SellerHealthStanding,
} from '@shopnetic/contracts';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { SellerHealthCaseService } from './seller-health-case.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { SellerHealthService } from './seller-health.service.js';

type Envelope<T> = { data: T; meta: { requestId: string } };
type Paged<T> = { data: T; meta: { requestId: string; nextCursor?: string } };

/** plan/53 SD0: the seller's own "Account health" page. */
@Controller('seller/v1/health')
@UseGuards(AuthGuard)
export class SellerHealthController {
  constructor(
    private readonly health: SellerHealthService,
    private readonly cases: SellerHealthCaseService,
  ) {}

  @Get()
  async mine(@Req() req: Request, @CurrentActor() actor: Actor): Promise<Envelope<SellerHealth>> {
    const sellerId = await this.health.sellerIdOf(actor);
    return ok(req, await this.health.forSeller(sellerId));
  }

  /** plan/53 SD1: the open case, the appeal of the current action, and whether one can be sent. */
  @Get('standing')
  async standing(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<SellerHealthStanding>> {
    const sellerId = await this.health.sellerIdOf(actor);
    return ok(req, await this.cases.standing(sellerId));
  }

  @Post('appeals/upload-url')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-appeal-upload', limit: 20, windowSeconds: 3600, keyBy: 'actor' })
  async uploadUrl(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() raw: unknown,
  ): Promise<Envelope<SellerAppealUploadUrlResponse>> {
    const body = sellerAppealUploadUrlRequestSchema.parse(raw);
    const sellerId = await this.health.sellerIdOf(actor, Permission.SHOP_MANAGE);
    return ok(req, await this.cases.appealUploadUrl(sellerId, body));
  }

  @Post('appeals')
  @HttpCode(201)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'seller-appeal', limit: 5, windowSeconds: 3600, keyBy: 'actor' })
  async appeal(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() raw: unknown,
  ): Promise<Envelope<SellerHealthStanding>> {
    const body = createSellerAppealRequestSchema.parse(raw);
    const sellerId = await this.health.sellerIdOf(actor, Permission.SHOP_MANAGE);
    return ok(req, await this.cases.createAppeal(sellerId, body, actor, requestMeta(req)));
  }
}

/** plan/53 SD0: health card in the admin seller window (same permission as the window). */
@Controller('admin/v1/sellers/:id/health')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_APPROVE)
export class AdminSellerHealthController {
  constructor(private readonly cases: SellerHealthCaseService) {}

  /** SD1: health plus the open case and whether this staff member may act. */
  @Get()
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<AdminSellerHealthDetail>> {
    return ok(req, await this.cases.adminDetail(id, actor));
  }
}

/** plan/53 SD-P10: "Seller health" page and case actions. Read Service Admin up; act Admin up. */
@Controller('admin/v1/seller-health')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_HEALTH_READ)
export class AdminSellerHealthListController {
  constructor(private readonly cases: SellerHealthCaseService) {}

  @Get()
  async list(@Req() req: Request, @Query() raw: unknown): Promise<Envelope<AdminSellerHealthList>> {
    return ok(req, await this.cases.list(adminSellerHealthListQuerySchema.parse(raw)));
  }

  @Get('sellers/:id')
  async detail(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<AdminSellerHealthDetail>> {
    return ok(req, await this.cases.adminDetail(id, actor));
  }

  @Post('cases/:id/actions')
  @HttpCode(200)
  @RequirePermission(Permission.SELLER_HEALTH_MANAGE)
  async action(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() raw: unknown,
  ): Promise<Envelope<AdminSellerHealthDetail>> {
    const body = sellerHealthCaseActionSchema.parse(raw);
    return ok(req, await this.cases.caseAction(id, body, actor, requestMeta(req)));
  }
}

/** plan/53 SD-D9, SD-P10: "Appeals" queue. */
@Controller('admin/v1/seller-appeals')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_HEALTH_READ)
export class AdminSellerAppealsController {
  constructor(private readonly cases: SellerHealthCaseService) {}

  @Get()
  async list(@Req() req: Request, @Query() raw: unknown): Promise<Paged<AdminSellerAppealRow[]>> {
    const { rows, nextCursor } = await this.cases.listAppeals(
      adminSellerAppealListQuerySchema.parse(raw),
    );
    const base = ok(req, rows);
    return { data: base.data, meta: { ...base.meta, ...(nextCursor ? { nextCursor } : {}) } };
  }

  @Get(':id/files/:index')
  async file(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('index', new ParseIntPipe()) index: number,
  ): Promise<Envelope<{ viewUrl: string }>> {
    return ok(req, await this.cases.appealFileUrl(id, index, actor));
  }

  @Post(':id/decide')
  @HttpCode(200)
  @RequirePermission(Permission.SELLER_HEALTH_MANAGE)
  async decide(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() raw: unknown,
  ): Promise<Envelope<AdminSellerAppealRow>> {
    const body = decideSellerAppealRequestSchema.parse(raw);
    return ok(req, await this.cases.decideAppeal(id, body, actor, requestMeta(req)));
  }
}
