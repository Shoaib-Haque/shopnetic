import { Module } from '@nestjs/common';
import { PAYMENT_PROVIDER, type PaymentProvider } from './payment-provider.interface.js';
import { FakePaymentProvider } from './fake-payment-provider.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Module({
  providers: [
    FakePaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      useFactory: (env?: ApiEnv): PaymentProvider => {
        const providerName = env?.PAYMENT_PROVIDER ?? 'fake';
        if (providerName === 'fake') {
          return new FakePaymentProvider();
        }
        throw new Error(`Unsupported PAYMENT_PROVIDER: ${providerName}`);
      },
      inject: [{ token: API_ENV, optional: true }],
    },
  ],
  exports: [PAYMENT_PROVIDER, FakePaymentProvider],
})
export class PaymentModule {}
