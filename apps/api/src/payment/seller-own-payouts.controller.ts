import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  listOwnPayoutsQuerySchema,
  payoutTermsAcceptInputSchema,
  type SellerOwnPayout,
  type SellerPayoutOverview,
  type SellerPayoutTermsView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { SellerOwnPayoutsService } from './seller-own-payouts.service.js';

/** Seller `/balance` payouts (plan/45 P4). Stripe setup lives in `seller/v1/payouts/stripe`. */
@Controller('seller/v1/payouts')
@UseGuards(AuthGuard)
export class SellerOwnPayoutsController {
  constructor(private readonly service: SellerOwnPayoutsService) {}

  @Get('overview')
  async overview(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerPayoutOverview; meta: { requestId: string } }> {
    return ok(req, await this.service.overview(actor));
  }

  @Get('list')
  async list(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query() query: unknown,
  ): Promise<{ data: SellerOwnPayout[]; meta: { requestId: string; nextCursor: string | null } }> {
    const res = await this.service.list(actor, listOwnPayoutsQuerySchema.parse(query));
    return ok(req, res.items, { nextCursor: res.nextCursor });
  }

  @Get('terms')
  async terms(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: SellerPayoutTermsView; meta: { requestId: string } }> {
    return ok(req, await this.service.terms(actor));
  }

  @Post('terms/accept')
  @HttpCode(200)
  async acceptTerms(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() body: unknown,
  ): Promise<{ data: SellerPayoutTermsView; meta: { requestId: string } }> {
    return ok(
      req,
      await this.service.acceptTerms(actor, payoutTermsAcceptInputSchema.parse(body ?? {})),
    );
  }
}
