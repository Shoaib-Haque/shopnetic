import { Controller, Get, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { ok } from '../common/envelope.js';
import { RateLimit } from '../common/rate-limit.decorator.js';
import { ShippingPriceService } from './shipping-price.service.js';

const zipQuerySchema = z.object({
  postalCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{3,12}$/),
});

/**
 * Public visitor delivery estimate by ZIP / postal code (plan/54 SR-D13, SR-T19).
 * Rate-limited so it cannot be scraped aggressively.
 */
@Controller('shipping/v1/estimate-by-zip')
export class PublicZipEstimateController {
  constructor(private readonly shipping: ShippingPriceService) {}

  @Get()
  @RateLimit({ name: 'zip-est', limit: 30, windowSeconds: 60 })
  async get(@Req() req: Request, @Query() query: Record<string, unknown>) {
    const parsed = zipQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw AppError.validation([
        { field: 'postalCode', rule: 'invalid_format', message: 'errors.field.invalid' },
      ]);
    }
    return ok(req, await this.shipping.estimateForPostalCode(parsed.data.postalCode));
  }
}
