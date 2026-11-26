import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { ReportsDisputesService } from './reports-disputes.service.js';

@Controller('admin/v1')
@UseGuards(StaffAuthGuard, PermissionGuard)
export class AdminDisputesController {
  constructor(private readonly service: ReportsDisputesService) {}

  @Get('reports')
  @RequirePermission(Permission.REPORT_RESOLVE)
  async listReports(
    @Req() req: Request,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
  ) {
    const res = await this.service.listAdminReports({
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
    });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post('reports/:id/resolve')
  @RequirePermission(Permission.REPORT_RESOLVE)
  async resolveReport(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const correlationId = req.header('x-correlation-id');
    return ok(
      req,
      await this.service.resolveReport(actor.accountId, id, body, {
        ...(req.ip ? { ip: req.ip } : {}),
        ...(correlationId ? { correlationId } : {}),
      }),
    );
  }

  @Get('disputes')
  @RequirePermission(Permission.DISPUTE_WORK)
  async listDisputes(
    @Req() req: Request,
    @Query('status') status?: string,
    @Query('cursor') cursor?: string,
  ) {
    const res = await this.service.listAdminDisputes({
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
    });
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Post('disputes/:id/adjudicate')
  @RequirePermission(Permission.DISPUTE_REFUND)
  async adjudicate(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const correlationId = req.header('x-correlation-id');
    return ok(
      req,
      await this.service.adjudicateDispute(actor.accountId, id, body, {
        ...(req.ip ? { ip: req.ip } : {}),
        ...(correlationId ? { correlationId } : {}),
      }),
    );
  }
}
