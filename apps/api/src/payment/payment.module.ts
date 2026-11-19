import { Module } from '@nestjs/common';
import { PAYMENT_PROVIDER } from './payment-provider.interface.js';
import { FakePaymentProvider } from './fake-payment-provider.service.js';

@Module({
  providers: [
    FakePaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      useExisting: FakePaymentProvider,
    },
  ],
  exports: [PAYMENT_PROVIDER, FakePaymentProvider],
})
export class PaymentModule {}
