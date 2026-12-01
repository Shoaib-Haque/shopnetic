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
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adjustPointsInputSchema,
  adminPointsBuyerQuerySchema,
  pointsEntriesQuerySchema,
  type AdjustPointsInput,
  type AdminPointsBuyerQuery,
  type AdminPointsBuyerView,
  type PointsEntriesQuery,
  type PointsCheckinResult,
  type PointsEntryView,
  type PointsLiabilityView,
  type PointsSummaryView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { PointsService } from './points.service.js';

const entriesQuery = new ZodBodyPipe(pointsEntriesQuerySchema);
const buyerQuery = new ZodBodyPipe(adminPointsBuyerQuerySchema);
const adjustBody = new ZodBodyPipe(adjustPointsInputSchema);
const accountIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Buyer not found' }),
});

type One<T> = { data: T; meta: { requestId: string } };
type Page<T> = { data: T[]; meta: { requestId: string; nextCursor: string | null } };

/** plan/34 LP7: the buyer's own points. */
@Controller('promotions/v1/me/points')
@UseGuards(AuthGuard)
export class BuyerPointsController {
  constructor(private readonly points: PointsService) {}

  @Get()
  async summary(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<One<PointsSummaryView>> {
    return ok(req, await this.points.summary(actor.accountId));
  }

  /** CI1: daily check-in. */
  @Post('check-in')
  @HttpCode(200)
  @UseGuards(BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'points:check_in', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async checkIn(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<One<PointsCheckinResult>> {
    return ok(req, await this.points.checkIn(actor.accountId));
  }

  @Get('entries')
  async entries(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(entriesQuery) query: PointsEntriesQuery,
  ): Promise<Page<PointsEntryView>> {
    const page = await this.points.entries(actor.accountId, query);
    return ok(req, page.data, page.meta);
  }
}

/** plan/34 LP8: view with `buyer:manage`, adjust with `points:adjust` (CP-D50). */
@Controller('admin/v1/points')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.BUYER_MANAGE)
export class AdminPointsController {
  constructor(private readonly points: PointsService) {}

  @Get('buyers')
  async find(
    @Req() req: Request,
    @Query(buyerQuery) query: AdminPointsBuyerQuery,
  ): Promise<One<AdminPointsBuyerView>> {
    return ok(req, await this.points.findBuyer(query.email));
  }

  @Get('liability')
  @RequirePermission(Permission.LEDGER_READ)
  async liability(@Req() req: Request): Promise<One<PointsLiabilityView>> {
    return ok(req, await this.points.liability());
  }

  @Get('buyers/:accountId')
  async get(
    @Req() req: Request,
    @Param('accountId', accountIdPipe) accountId: string,
  ): Promise<One<AdminPointsBuyerView>> {
    return ok(req, await this.points.getBuyer(accountId));
  }

  @Get('buyers/:accountId/entries')
  async entries(
    @Req() req: Request,
    @Param('accountId', accountIdPipe) accountId: string,
    @Query(entriesQuery) query: PointsEntriesQuery,
  ): Promise<Page<PointsEntryView>> {
    await this.points.getBuyer(accountId);
    const page = await this.points.entries(accountId, query);
    return ok(req, page.data, page.meta);
  }

  @Post('buyers/:accountId/adjust')
  @RequirePermission(Permission.POINTS_ADJUST)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:points_adjust', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async adjust(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('accountId', accountIdPipe) accountId: string,
    @Body(adjustBody) body: AdjustPointsInput,
  ): Promise<One<AdminPointsBuyerView>> {
    return ok(req, await this.points.adjust(actor.accountId, accountId, body, requestMeta(req)));
  }
}
