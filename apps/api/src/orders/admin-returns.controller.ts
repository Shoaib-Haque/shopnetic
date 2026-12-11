import { Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import { adminReturnListQuerySchema } from '@shopnetic/contracts';
import type { Actor } from '@shopnetic/auth';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { ReturnsService } from './returns.service.js';

@Controller('admin/v1/returns')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.RETURN_READ)
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  async list(@Req() req: Request, @Query() rawQuery: unknown) {
    const query = adminReturnListQuerySchema.parse(rawQuery ?? {});
    const res = await this.returns.listAdminReturns(query);
    return ok(req, res.data, { nextCursor: res.nextCursor });
  }

  @Get(':returnNumber')
  async get(@Req() req: Request, @Param('returnNumber') returnNumber: string) {
    return ok(req, await this.returns.getAdminReturn(returnNumber));
  }

  /** plan/47 RT3: a card refund refused for good is tried again (new key, same amounts). */
  @Post(':returnNumber/refund')
  @HttpCode(200)
  @RequirePermission(Permission.RETURN_MANAGE)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:return-refund-retry', limit: 20, windowSeconds: 60 })
  async retryRefund(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('returnNumber') returnNumber: string,
  ) {
    return ok(req, await this.returns.retryAdminReturnRefund(actor, returnNumber));
  }
}
