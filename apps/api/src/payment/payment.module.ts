import { Module } from '@nestjs/common';
import {
  createPaymentProvider,
  type PaymentProvider,
  type PaymentProviderRegistry,
} from '@shopnetic/payments';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PaymentOperationsService } from './payment-operations.service.js';
import { PAYMENT_PROVIDER, PAYMENT_PROVIDER_REGISTRY } from './payment-provider.interface.js';

@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER_REGISTRY,
      useFactory: (env?: ApiEnv): PaymentProviderRegistry =>
        createPaymentProvider(env?.PAYMENT_PROVIDER ?? 'fake', {
          ...(env?.STRIPE_SECRET_KEY ? { stripeSecretKey: env.STRIPE_SECRET_KEY } : {}),
          ...(env?.NODE_ENV ? { nodeEnv: env.NODE_ENV } : {}),
        }),
      inject: [{ token: API_ENV, optional: true }],
    },
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (registry: PaymentProviderRegistry): PaymentProvider =>
        registry.defaultProvider(),
      inject: [PAYMENT_PROVIDER_REGISTRY],
    },
    PaymentOperationsService,
  ],
  exports: [PAYMENT_PROVIDER, PAYMENT_PROVIDER_REGISTRY, PaymentOperationsService],
})
export class PaymentModule {}
