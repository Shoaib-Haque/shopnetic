import { Module } from '@nestjs/common';
import { createStripeClient, type StripeClient } from '@shopnetic/payments';
import { AuthModule } from '../auth/auth.module.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { TaxCodesController } from './tax-codes.controller.js';
import { RedisService } from '../redis/redis.service.js';
import {
  TAX_CODES_CACHE,
  TAX_STRIPE_CLIENT,
  TaxCodesService,
  type TaxCodesCache,
} from './tax-codes.service.js';
import { TaxInputsService } from './tax-inputs.service.js';
import { TaxService } from './tax.service.js';

@Module({
  imports: [AuthModule],
  controllers: [TaxCodesController],
  providers: [
    TaxService,
    {
      provide: TAX_STRIPE_CLIENT,
      useFactory: (env?: ApiEnv): StripeClient | null =>
        env?.STRIPE_SECRET_KEY ? createStripeClient(env.STRIPE_SECRET_KEY) : null,
      inject: [{ token: API_ENV, optional: true }],
    },
    {
      provide: TAX_CODES_CACHE,
      useFactory: (redis: RedisService): TaxCodesCache => ({
        get: (key) => redis.client.get(key),
        set: async (key, value, ttlSeconds) => {
          await redis.client.set(key, value, 'EX', ttlSeconds);
        },
      }),
      inject: [RedisService],
    },
    TaxCodesService,
    TaxInputsService,
  ],
  exports: [TaxService, TaxCodesService, TaxInputsService],
})
export class TaxModule {}
