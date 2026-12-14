import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Actor } from '@shopnetic/auth';
import {
  applyCouponInputSchema,
  placeOrderSchema,
  setCheckoutPointsInputSchema,
  setCheckoutWalletInputSchema,
  setSessionAddressSchema,
  type CheckoutSessionView,
  type HoldResponse,
  type OrderDetailView,
} from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { BuyerActiveGuard } from '../auth/buyer-active.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { AppError } from '../common/app-error.js';
import { CheckoutService } from './checkout.service.js';

@Controller('checkout/v1/sessions')
@UseGuards(AuthGuard)
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @Post()
  @UseGuards(BuyerActiveGuard)
  async createSession(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const data = await this.checkoutService.createSession(actor.accountId);
    return ok(req, data);
  }

  @Get(':id')
  async getSession(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const data = await this.checkoutService.getSession(actor.accountId, id);
    return ok(req, data);
  }

  @Put(':id/address')
  @UseGuards(BuyerActiveGuard)
  async setAddress(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const input = setSessionAddressSchema.parse(body);
    const data = await this.checkoutService.setAddress(actor.accountId, id, input.addressId);
    return ok(req, data);
  }

  @Post(':id/hold')
  @UseGuards(BuyerActiveGuard)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'checkout:hold', limit: 30, windowSeconds: 60 })
  async holdStock(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: HoldResponse; meta: { requestId: string } }> {
    const data = await this.checkoutService.holdStock(actor.accountId, id);
    return ok(req, data);
  }

  @Post(':id/place')
  @UseGuards(BuyerActiveGuard)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'checkout:place', limit: 20, windowSeconds: 60 })
  async placeOrder(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<{ data: OrderDetailView; meta: { requestId: string } }> {
    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new AppError('VALIDATION_ERROR', 400, {
        detail: 'Idempotency-Key header is required to place an order',
      });
    }

    const input = placeOrderSchema.parse(body);
    const correlationId = req.headers['x-correlation-id'];
    const meta = {
      ...(req.ip ? { ip: req.ip } : {}),
      ...(typeof correlationId === 'string' ? { correlationId } : {}),
    };

    const result = await this.checkoutService.placeOrder(
      actor.accountId,
      id,
      idempotencyKey.trim(),
      input,
      meta,
    );
    res.status(result.isReplay ? 200 : 201);
    return ok(req, result.order);
  }

  @Delete(':id')
  @HttpCode(200)
  async abandonSession(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ data: { success: true }; meta: { requestId: string } }> {
    await this.checkoutService.abandonSession(actor.accountId, id);
    return ok(req, { success: true });
  }

  @Post(':id/coupons')
  @UseGuards(BuyerActiveGuard)
  @HttpCode(200)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'checkout:coupon_apply', limit: 10, windowSeconds: 60, keyBy: 'actor' })
  async applyCoupon(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const input = applyCouponInputSchema.parse(body);
    const data = await this.checkoutService.applyCoupon(actor.accountId, id, input);
    return ok(req, data);
  }

  @Delete(':id/coupons/:code')
  @HttpCode(200)
  async removeCoupon(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('code') code: string,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const data = await this.checkoutService.removeCoupon(actor.accountId, id, code);
    return ok(req, data);
  }

  /** plan/47 RT4: "Use wallet balance". */
  @Put(':id/wallet')
  @UseGuards(BuyerActiveGuard)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'checkout:wallet', limit: 20, windowSeconds: 60, keyBy: 'actor' })
  async setWallet(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const input = setCheckoutWalletInputSchema.parse(body);
    const data = await this.checkoutService.setWallet(actor.accountId, id, input);
    return ok(req, data);
  }

  /** LP4: "Use points" (0 removes them). */
  @Put(':id/points')
  @UseGuards(BuyerActiveGuard)
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'checkout:points', limit: 20, windowSeconds: 60, keyBy: 'actor' })
  async setPoints(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ): Promise<{ data: CheckoutSessionView; meta: { requestId: string } }> {
    const input = setCheckoutPointsInputSchema.parse(body);
    const data = await this.checkoutService.setPoints(actor.accountId, id, input);
    return ok(req, data);
  }
}
