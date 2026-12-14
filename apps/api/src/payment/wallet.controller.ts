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
  adminCashoutListQuerySchema,
  cancelWalletCashoutSchema,
  markWalletCashoutPaidSchema,
  requestWalletCashoutSchema,
  walletEntriesQuerySchema,
  type AdminBuyerWalletView,
  type AdminCashoutListQuery,
  type AdminCashoutView,
  type BuyerWalletView,
  type CancelWalletCashoutInput,
  type MarkWalletCashoutPaidInput,
  type RequestWalletCashoutInput,
  type WalletEntriesQuery,
  type WalletEntryView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { requestMeta } from '../common/request-meta.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { WalletService } from './wallet.service.js';

const entriesQuery = new ZodBodyPipe(walletEntriesQuerySchema);
const cashoutBody = new ZodBodyPipe(requestWalletCashoutSchema);
const listQuery = new ZodBodyPipe(adminCashoutListQuerySchema);
const paidBody = new ZodBodyPipe(markWalletCashoutPaidSchema);
const cancelBody = new ZodBodyPipe(cancelWalletCashoutSchema);
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new AppError('NOT_FOUND', 404, { detail: 'Not found' }),
});

type One<T> = { data: T; meta: { requestId: string } };
type Page<T> = { data: T[]; meta: { requestId: string; nextCursor: string | null } };

/** plan/47 RT4: the buyer's own wallet (balance, entries, cash-out request). */
@Controller('payment/v1/me/wallet')
@UseGuards(AuthGuard)
export class BuyerWalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  async summary(@Req() req: Request, @CurrentActor() actor: Actor): Promise<One<BuyerWalletView>> {
    return ok(req, await this.wallet.summary(actor.accountId));
  }

  @Get('entries')
  async entries(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query(entriesQuery) query: WalletEntriesQuery,
  ): Promise<Page<WalletEntryView>> {
    const page = await this.wallet.entries(actor.accountId, query);
    return ok(req, page.data, page.meta);
  }

  @Post('cashouts')
  @HttpCode(201)
  @UseGuards(BuyerActiveGuard, RateLimitGuard)
  @RateLimit({ name: 'wallet:cashout', limit: 5, windowSeconds: 60, keyBy: 'actor' })
  async requestCashout(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body(cashoutBody) body: RequestWalletCashoutInput,
  ): Promise<One<BuyerWalletView>> {
    return ok(req, await this.wallet.requestCashout(actor.accountId, body, requestMeta(req)));
  }
}

/** plan/47 RT4 (RT-P4, RT-T22): Payments → Wallet cash-outs, `wallet:manage` only. */
@Controller('admin/v1/wallet/cashouts')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.WALLET_MANAGE)
export class AdminWalletCashoutsController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  async list(
    @Req() req: Request,
    @Query(listQuery) query: AdminCashoutListQuery,
  ): Promise<Page<AdminCashoutView>> {
    const page = await this.wallet.listCashouts(query);
    return ok(req, page.data, page.meta);
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id', idPipe) id: string): Promise<One<AdminCashoutView>> {
    return ok(req, await this.wallet.getCashout(id));
  }

  @Post(':id/paid')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:wallet_cashout', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async markPaid(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(paidBody) body: MarkWalletCashoutPaidInput,
  ): Promise<One<AdminCashoutView>> {
    return ok(req, await this.wallet.markPaid(actor.accountId, id, body, requestMeta(req)));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'admin:wallet_cashout', limit: 30, windowSeconds: 60, keyBy: 'actor' })
  async cancel(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', idPipe) id: string,
    @Body(cancelBody) body: CancelWalletCashoutInput,
  ): Promise<One<AdminCashoutView>> {
    return ok(req, await this.wallet.cancel(actor.accountId, id, body, requestMeta(req)));
  }
}

/** Admin buyer page wallet section (plan/47 RT-T22): read with `buyer:read`. */
@Controller('admin/v1/buyers')
@UseGuards(StaffAuthGuard, PermissionGuard)
@RequirePermission(Permission.BUYER_READ)
export class AdminBuyerWalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get(':accountId/wallet')
  async get(
    @Req() req: Request,
    @Param('accountId', idPipe) accountId: string,
  ): Promise<One<AdminBuyerWalletView>> {
    return ok(req, await this.wallet.buyerWallet(accountId));
  }
}
