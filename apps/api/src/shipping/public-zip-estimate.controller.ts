import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { zipEstimateQuerySchema } from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { ShippingPriceService } from './shipping-price.service.js';

/** Visitor delivery estimate by ZIP code, limited per address (plan/54 SR-D13, SR-T19). */
@Controller('shipping/v1/estimate-by-zip')
export class PublicZipEstimateController {
  constructor(private readonly shipping: ShippingPriceService) {}

  @Get()
  @UseGuards(RateLimitGuard)
  @RateLimit({ name: 'zip-est', limit: 30, windowSeconds: 60 })
  async estimate(@Req() req: Request, @Query() query: unknown) {
    const parsed = zipEstimateQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw AppError.validation([
        { field: 'postalCode', rule: 'invalid_format', message: 'errors.field.invalid' },
      ]);
    }
    return ok(req, await this.shipping.estimateForPostalCode(parsed.data.postalCode));
  }
}
