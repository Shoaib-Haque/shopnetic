import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import {
  adminLedgerQuerySchema,
  type AdminLedgerAccountSummary,
  type AdminLedgerJournal,
} from '@shopnetic/contracts';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { ok } from '../common/envelope.js';
import { LedgerReadService } from './ledger-read.service.js';

@Controller('admin/v1/ledger')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.LEDGER_READ)
export class AdminLedgerController {
  constructor(private readonly ledger: LedgerReadService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query() query: unknown,
  ): Promise<{
    data: { accounts: AdminLedgerAccountSummary[]; journals: AdminLedgerJournal[] };
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const parsed = adminLedgerQuerySchema.parse(query);
    const res = await this.ledger.adminLedger(parsed);
    return ok(req, res.data, res.meta);
  }
}
