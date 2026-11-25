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
  cashHandinListQuerySchema,
  cashHandinRequestSchema,
  clearCodBlockRequestSchema,
  type AdminCashHandin,
  type CashHandinListQuery,
  type CashHandinRequest,
  type CashHolder,
  type CashSummary,
  type ClearCodBlockRequest,
  type CodBlock,
  type MyCash,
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
import { CashService } from './cash.service.js';
import { CodBlocksService } from './cod-blocks.service.js';

const listQuery = new ZodBodyPipe(cashHandinListQuerySchema);
const handinBody = new ZodBodyPipe(cashHandinRequestSchema);
const clearBody = new ZodBodyPipe(clearCodBlockRequestSchema);
const uuid = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'not found' }),
});

type Envelope<T> = { data: T; meta: { requestId: string } };

/** The cash a delivery staff member has (plan/42 section 7). */
@Controller('delivery/v1/cash')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_DELIVER)
export class MyCashController {
  constructor(private readonly cash: CashService) {}

  @Get()
  async mine(@Req() req: Request, @CurrentActor() actor: Actor): Promise<Envelope<MyCash>> {
    return ok(req, await this.cash.mine(actor));
  }
}

/** The cash office. */
@Controller('admin/v1/cash')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.CASH_RECEIVE)
export class AdminCashController {
  constructor(private readonly cash: CashService) {}

  @Get('holders')
  async holders(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<CashHolder[]>> {
    return ok(req, await this.cash.holders(actor));
  }

  @Get('holders/:id')
  async holder(@Req() req: Request, @Param('id', uuid) id: string): Promise<Envelope<CashSummary>> {
    return ok(req, await this.cash.summary(id));
  }

  @Get('handins')
  async handins(
    @Req() req: Request,
    @Query(listQuery) query: CashHandinListQuery,
  ): Promise<{
    data: AdminCashHandin[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const page = await this.cash.handins(query);
    return ok(req, page.data, { nextCursor: page.nextCursor });
  }

  @Post('handins')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:cash-handin', limit: 30, windowSeconds: 60 })
  async receive(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(handinBody) body: CashHandinRequest,
  ): Promise<Envelope<AdminCashHandin>> {
    return ok(req, await this.cash.receive(actor, body, meta(req)));
  }
}

/** Buyers without cash on delivery. */
@Controller('admin/v1/cod-blocks')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.ORDER_MANAGE)
export class CodBlocksController {
  constructor(private readonly blocks: CodBlocksService) {}

  @Get()
  async list(@Req() req: Request): Promise<Envelope<CodBlock[]>> {
    return ok(req, await this.blocks.list());
  }

  @Post(':id/clear')
  @HttpCode(200)
  async clear(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', uuid) id: string,
    @Body(clearBody) body: ClearCodBlockRequest,
  ): Promise<Envelope<{ success: true }>> {
    await this.blocks.clear(actor, id, body, meta(req));
    return ok(req, { success: true });
  }
}
