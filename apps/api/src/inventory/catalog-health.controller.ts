import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, assertCan, type Actor } from '@shopnetic/auth';
import {
  adminCatalogHealthQuerySchema,
  type AdminCatalogHealthQuery,
  type AdminCatalogHealthResponse,
  type CatalogHealthSummary,
} from '@shopnetic/contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogHealthService } from './catalog-health.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { requestMeta as meta } from '../common/request-meta.js';
import { AppError } from '../common/app-error.js';
import { ownSellerWhere } from '../seller/acting-seller.js';

type Envelope<T> = {
  data: T;
  meta: {
    requestId: string;
    correlationId?: string;
    nextCursor?: string;
    total?: number;
  };
};

/** A shop's grant is scoped to that shop, so the permission is checked once the shop is known. */
@Controller('seller/v1/analytics')
@UseGuards(AuthGuard)
export class SellerCatalogHealthController {
  constructor(
    private readonly health: CatalogHealthService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('catalog-health')
  async getMyCatalogHealth(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<Envelope<CatalogHealthSummary>> {
    const seller = await this.prisma.seller.findUnique({
      where: ownSellerWhere(actor),
    });

    if (!seller || seller.deletedAt || seller.status !== 'approved') {
      throw new AppError('SELLER_NOT_APPROVED', 403, {
        detail: 'Seller is not approved or not found',
      });
    }

    assertCan(actor, Permission.SELLER_ANALYTICS_READ, { sellerId: seller.id });

    const summary = await this.health.getSellerHealth(seller.id);
    return ok(req, summary, meta(req));
  }
}

@Controller('admin/v1/analytics')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminCatalogHealthController {
  constructor(private readonly health: CatalogHealthService) {}

  @Get('catalog-health')
  @RequirePermission(Permission.REPORT_READ)
  async getAdminCatalogHealth(
    @Req() req: Request,
    @Query() rawQuery: Record<string, unknown>,
  ): Promise<Envelope<AdminCatalogHealthResponse>> {
    const query: AdminCatalogHealthQuery = adminCatalogHealthQuerySchema.parse(rawQuery);
    const result = await this.health.getAdminHealth(query);
    return ok(req, result, {
      ...meta(req),
      ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}),
      ...(result.totalSellers !== undefined ? { total: result.totalSellers } : {}),
    });
  }
}
