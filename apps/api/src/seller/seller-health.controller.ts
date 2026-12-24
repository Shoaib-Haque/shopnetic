import { Controller, Get, Param, ParseUUIDPipe, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import type { SellerHealth } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { SellerHealthService } from './seller-health.service.js';

type Envelope<T> = { data: T; meta: { requestId: string } };

/** plan/53 SD0: the seller's own "Account health" page. */
@Controller('seller/v1/health')
@UseGuards(AuthGuard)
export class SellerHealthController {
  constructor(private readonly health: SellerHealthService) {}

  @Get()
  async mine(@Req() req: Request, @CurrentActor() actor: Actor): Promise<Envelope<SellerHealth>> {
    const sellerId = await this.health.sellerIdOf(actor);
    return ok(req, await this.health.forSeller(sellerId));
  }
}

/** plan/53 SD0: health card in the admin seller window (same permission as the window). */
@Controller('admin/v1/sellers/:id/health')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.SELLER_APPROVE)
export class AdminSellerHealthController {
  constructor(private readonly health: SellerHealthService) {}

  @Get()
  async get(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Envelope<SellerHealth>> {
    return ok(req, await this.health.forSeller(id));
  }
}
