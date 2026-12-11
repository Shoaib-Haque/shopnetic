import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import { adminReturnListQuerySchema } from '@shopnetic/contracts';
import { PermissionGuard } from '../auth/permission.guard.js';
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
}
