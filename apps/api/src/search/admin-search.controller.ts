import { Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import { ok } from '../common/envelope.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { SearchService } from './search.service.js';

@Controller('admin/v1/search')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.PRODUCT_MANAGE)
export class AdminSearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get('status')
  async status(@Req() req: Request) {
    const status = await this.searchService.getStatus();
    return ok(req, status);
  }

  @Post('reindex')
  async reindex(@Req() req: Request) {
    await this.searchService.triggerReindex();
    return ok(req, { queued: true });
  }
}
