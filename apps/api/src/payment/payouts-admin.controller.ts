import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  listPayoutRunsQuerySchema,
  listSellerPayoutsQuerySchema,
  payoutHoldInputSchema,
  payoutOutsideInputSchema,
  payoutPauseInputSchema,
  payoutReserveInputSchema,
  statementDownloadQuerySchema,
  type PayoutRunDetail,
  type PayoutRunView,
  type PayoutsOverview,
  type SellerPayoutSummary,
  type SellerPayoutView,
  type SellerStatement,
  type StatementDownload,
} from '@shopnetic/contracts';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { requestMeta } from '../common/request-meta.js';
import { PayoutsAdminService } from './payouts-admin.service.js';
import { SellerStatementsService } from './seller-statements.service.js';

const sellerIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'seller not found' }),
});
const statementIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'statement not found' }),
});

/** `YYYY-MM-DD`, a real day; anything else is a 404 like an unknown run. */
function weekParam(raw: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
    throw new AppError('NOT_FOUND', 404, { detail: 'payout run not found' });
  }
  return raw;
}

type One<T> = { data: T; meta: { requestId: string } };
type Page<T, C> = { data: T[]; meta: { requestId: string; nextCursor: C | null } };

/** Admin payouts (plan/45 P3): `payout:read` to look, `payout:manage` / `payout:pause` to act. */
@Controller('admin/v1/payments/payouts')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.PAYOUT_READ)
export class PayoutsAdminController {
  constructor(
    private readonly payouts: PayoutsAdminService,
    private readonly statements: SellerStatementsService,
  ) {}

  @Get('overview')
  async overview(@Req() req: Request, @CurrentActor() actor: Actor): Promise<One<PayoutsOverview>> {
    return ok(req, await this.payouts.overview(actor));
  }

  @Get('runs')
  async runs(@Req() req: Request, @Query() raw: unknown): Promise<Page<PayoutRunView, string>> {
    const res = await this.payouts.listRuns(listPayoutRunsQuerySchema.parse(raw));
    return {
      data: res.items,
      meta: { requestId: requestMeta(req).correlationId ?? 'unknown', nextCursor: res.nextCursor },
    };
  }

  @Get('runs/:week')
  async run(@Req() req: Request, @Param('week') week: string): Promise<One<PayoutRunDetail>> {
    return ok(req, await this.payouts.runDetail(weekParam(week)));
  }

  @Post('runs/:week/retry')
  @HttpCode(202)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async retry(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('week') week: string,
  ): Promise<One<{ open: number }>> {
    return ok(req, await this.payouts.retryRun(weekParam(week), actor, requestMeta(req)));
  }

  @Get('list')
  async list(@Req() req: Request, @Query() raw: unknown): Promise<Page<SellerPayoutView, string>> {
    const res = await this.payouts.listPayouts(listSellerPayoutsQuerySchema.parse(raw));
    return {
      data: res.items,
      meta: { requestId: requestMeta(req).correlationId ?? 'unknown', nextCursor: res.nextCursor },
    };
  }

  @Post('pause')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_PAUSE_ALL)
  async pause(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() raw: unknown,
  ): Promise<One<PayoutsOverview>> {
    const body = payoutPauseInputSchema.parse(raw);
    return ok(req, await this.payouts.setPaused(true, body, actor, requestMeta(req)));
  }

  @Post('resume')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_PAUSE_ALL)
  async resume(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() raw: unknown,
  ): Promise<One<PayoutsOverview>> {
    const body = payoutPauseInputSchema.parse(raw);
    return ok(req, await this.payouts.setPaused(false, body, actor, requestMeta(req)));
  }

  @Get('sellers/:sellerId')
  async seller(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
  ): Promise<One<SellerPayoutSummary>> {
    return ok(req, await this.payouts.sellerSummary(sellerId, actor));
  }

  @Post('sellers/:sellerId/hold')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async hold(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutHoldInputSchema.parse(raw);
    return ok(req, await this.payouts.setHold(sellerId, true, body, actor, requestMeta(req)));
  }

  @Post('sellers/:sellerId/release-hold')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async releaseHold(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutHoldInputSchema.parse(raw);
    return ok(req, await this.payouts.setHold(sellerId, false, body, actor, requestMeta(req)));
  }

  /** plan/53 SD-P11: "Release held payout" for a suspended seller (and undo). */
  @Post('sellers/:sellerId/pay-while-suspended')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async payWhileSuspended(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutHoldInputSchema.parse(raw);
    return ok(
      req,
      await this.payouts.setPayWhileSuspended(sellerId, true, body, actor, requestMeta(req)),
    );
  }

  @Post('sellers/:sellerId/stop-pay-while-suspended')
  @HttpCode(200)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async stopPayWhileSuspended(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutHoldInputSchema.parse(raw);
    return ok(
      req,
      await this.payouts.setPayWhileSuspended(sellerId, false, body, actor, requestMeta(req)),
    );
  }

  @Put('sellers/:sellerId/reserve')
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async reserve(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutReserveInputSchema.parse(raw);
    return ok(req, await this.payouts.setReserve(sellerId, body, actor, requestMeta(req)));
  }

  @Post('sellers/:sellerId/outside')
  @HttpCode(201)
  @RequirePermission(Permission.PAYOUT_MANAGE)
  async outside(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Body() raw: unknown,
  ): Promise<One<SellerPayoutSummary>> {
    const body = payoutOutsideInputSchema.parse(raw);
    return ok(req, await this.payouts.recordOutside(sellerId, body, actor, requestMeta(req)));
  }

  /** The seller's monthly statements (plan/45 PO-T32); `payout:read`. */
  @Get('sellers/:sellerId/statements')
  async sellerStatements(
    @Req() req: Request,
    @Param('sellerId', sellerIdPipe) sellerId: string,
  ): Promise<One<SellerStatement[]>> {
    return ok(req, await this.statements.list(sellerId));
  }

  @Get('sellers/:sellerId/statements/:id/download')
  async downloadSellerStatement(
    @Req() req: Request,
    @Param('sellerId', sellerIdPipe) sellerId: string,
    @Param('id', statementIdPipe) id: string,
    @Query() raw: unknown,
  ): Promise<One<StatementDownload>> {
    const { format } = statementDownloadQuerySchema.parse(raw);
    return ok(req, await this.statements.download(id, format, { sellerId, owner: 'admin' }));
  }
}
