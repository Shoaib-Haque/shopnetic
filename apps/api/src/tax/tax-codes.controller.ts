import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import type { TaxCodeOption } from '@shopnetic/contracts';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { TaxCodesService } from './tax-codes.service.js';

/** Stripe tax codes for the category and product pickers (plan/33 TX-T4). */
@Controller('admin/v1/tax-codes')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.PRODUCT_MANAGE)
export class TaxCodesController {
  constructor(private readonly codes: TaxCodesService) {}

  @Get()
  async list(@Req() req: Request): Promise<{ data: TaxCodeOption[]; meta: { requestId: string } }> {
    return ok(req, await this.codes.list());
  }
}
