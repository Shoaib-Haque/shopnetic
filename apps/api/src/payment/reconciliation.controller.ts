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
  listReconciliationIssuesQuerySchema,
  resolveReconciliationIssueRequestSchema,
  type ReconciliationIssueView,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { ReconciliationService } from './reconciliation.service.js';

const issueIdPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new AppError('NOT_FOUND', 404, { detail: 'reconciliation issue not found' }),
});

@Controller('admin/v1/payments/reconciliation-issues')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.PAYMENT_RECONCILE)
export class ReconciliationController {
  constructor(private readonly recon: ReconciliationService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query() rawQuery: unknown,
  ): Promise<{
    data: ReconciliationIssueView[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const query = listReconciliationIssuesQuerySchema.parse(rawQuery);
    const res = await this.recon.list(query);
    return {
      data: res.items,
      meta: {
        requestId: requestMeta(req).correlationId ?? 'unknown',
        nextCursor: res.nextCursor,
      },
    };
  }

  @Get(':id')
  async getById(
    @Req() req: Request,
    @Param('id', issueIdPipe) id: string,
  ): Promise<{ data: ReconciliationIssueView; meta: { requestId: string } }> {
    const item = await this.recon.getById(id);
    return ok(req, item);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  async resolve(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', issueIdPipe) id: string,
    @Body() rawBody: unknown,
  ): Promise<{ data: ReconciliationIssueView; meta: { requestId: string } }> {
    const body = resolveReconciliationIssueRequestSchema.parse(rawBody);
    const item = await this.recon.resolve(id, body, actor, requestMeta(req));
    return ok(req, item);
  }
}
