import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  sellerBalanceEntriesQuerySchema,
  type SellerBalanceEntry,
  type SellerBalanceSummary,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { LedgerReadService } from './ledger-read.service.js';

@Controller('seller/v1/balance')
@UseGuards(AuthGuard)
export class SellerBalanceController {
  constructor(private readonly ledger: LedgerReadService) {}

  @Get()
  async summary(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerBalanceSummary; meta: { requestId: string } }> {
    return ok(req, await this.ledger.sellerBalance(actor));
  }

  @Get('entries')
  async entries(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{
    data: SellerBalanceEntry[];
    meta: { requestId: string; nextCursor: string | null };
  }> {
    const parsed = sellerBalanceEntriesQuerySchema.parse(query);
    const res = await this.ledger.sellerEntries(actor, parsed);
    return ok(req, res.data, res.meta);
  }
}
