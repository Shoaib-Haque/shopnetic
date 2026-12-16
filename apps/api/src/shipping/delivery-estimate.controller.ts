import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { Actor } from '@shopnetic/auth';
import type { DeliveryEstimate } from '@shopnetic/contracts';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentActor } from '../auth/current-actor.decorator.js';
import { ok } from '../common/envelope.js';
import { ShippingPriceService } from './shipping-price.service.js';

/** For cached pages, which load it after the first paint (plan/50 SH-T11). */
@Controller('shipping/v1/me/delivery-estimate')
@UseGuards(AuthGuard)
export class DeliveryEstimateController {
  constructor(private readonly shipping: ShippingPriceService) {}

  @Get()
  async get(
    @Req() req: Request,
    @CurrentActor() actor: Actor,
  ): Promise<{ data: DeliveryEstimate; meta: { requestId: string } }> {
    return ok(req, await this.shipping.estimateForBuyer(actor.accountId));
  }
}
