import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Permission } from '@shopnetic/auth';
import {
  shippingCostsQuerySchema,
  type ShippingCostsQuery,
  type ShippingCostsReport,
} from '@shopnetic/contracts';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ShippingCostsService } from './shipping-costs.service.js';
import { exportFormatOf, sendTableExport } from '../common/table-export.js';

const rangeQuery = new ZodBodyPipe(shippingCostsQuerySchema);

/** plan/50 SH-T83: admin "Shipping costs by zone". */
@Controller('admin/v1/shipping/costs')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class ShippingCostsController {
  constructor(private readonly costs: ShippingCostsService) {}

  @Get()
  @RequirePermission(Permission.SHIPPING_LABELS_READ)
  async report(
    @Req() req: Request,
    @Query(rangeQuery) query: ShippingCostsQuery,
  ): Promise<{ data: ShippingCostsReport; meta: { requestId: string } }> {
    return ok(req, await this.costs.report(query));
  }

  @Get('export')
  @RequirePermission(Permission.SHIPPING_LABELS_READ)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin-reports-export', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async export(
    @Query(rangeQuery) query: ShippingCostsQuery,
    @Query() rawQuery: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const format = exportFormatOf(rawQuery);
    const csv = await this.costs.csv(query);
    await sendTableExport(
      res,
      `shopnetic-shipping-costs-${query.from}-${query.to}`,
      format,
      (sink) => sink(csv),
    );
  }
}
