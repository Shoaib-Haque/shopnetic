import { Module } from '@nestjs/common';
import { createPaymentProvider, type PaymentProvider } from '@shopnetic/payments';
import { PAYMENT_PROVIDER } from './payment-provider.interface.js';
import { PaymentOperationsService } from './payment-operations.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Module({
  providers: [
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (env?: ApiEnv): PaymentProvider =>
        createPaymentProvider(env?.PAYMENT_PROVIDER ?? 'fake'),
      inject: [{ token: API_ENV, optional: true }],
    },
    PaymentOperationsService,
  ],
  exports: [PAYMENT_PROVIDER, PaymentOperationsService],
})
export class PaymentModule {}
