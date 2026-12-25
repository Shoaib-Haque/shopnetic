import { Body, Controller, Get, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import {
  sellerPayoutLinkRequestSchema,
  type SellerPayoutLinkResponse,
  type SellerStripePayouts,
} from '@shopnetic/contracts';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { SellerPayoutsService } from './seller-payouts.service.js';
import { assertSellerOwner } from './acting-seller.js';

@Controller('seller/v1/payouts/stripe')
@UseGuards(AuthGuard)
export class SellerPayoutsController {
  constructor(private readonly payouts: SellerPayoutsService) {}

  @Get()
  async getStatus(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Query('refresh') refresh?: string,
  ): Promise<{ data: SellerStripePayouts; meta: { requestId: string } }> {
    assertSellerOwner(actor);
    const shouldRefresh = refresh === '1' || refresh === 'true';
    const data = await this.payouts.getStatus(actor.accountId, shouldRefresh);
    return ok(req, data);
  }

  @Post('link')
  @HttpCode(200)
  async createLink(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Body() rawBody?: unknown,
  ): Promise<{ data: SellerPayoutLinkResponse; meta: { requestId: string } }> {
    assertSellerOwner(actor);
    const body = sellerPayoutLinkRequestSchema.parse(rawBody ?? {});
    const data = await this.payouts.createLink(actor.accountId, body.locale);
    return ok(req, data);
  }
}
