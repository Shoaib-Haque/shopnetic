import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type {
  AuthorizeParams,
  AuthorizeResult,
  PaymentProvider,
} from './payment-provider.interface.js';

@Injectable()
export class FakePaymentProvider implements PaymentProvider, OnModuleInit {
  readonly name = 'fake' as const;
  private readonly logger = new Logger(FakePaymentProvider.name);
  readonly voidedRefs = new Set<string>();

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Refusing to boot FakePaymentProvider in production (NODE_ENV=production)');
    }
    this.logger.log('FakePaymentProvider initialized in test/dev mode');
  }

  async authorize(params: AuthorizeParams): Promise<AuthorizeResult> {
    this.logger.debug(
      `Fake authorize subOrder=${params.subOrderId} amount=${params.amountMinor} method=${params.paymentMethodRef}`,
    );

    if (params.paymentMethodRef === 'pm_card_chargeDeclined') {
      return {
        status: 'declined',
        declineCode: 'card_declined',
      };
    }

    if (params.paymentMethodRef === 'pm_card_insufficientFunds') {
      return {
        status: 'declined',
        declineCode: 'insufficient_funds',
      };
    }

    const providerRef = `fake_auth_${randomUUID().replace(/-/g, '')}`;
    const authExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    return {
      status: 'authorized',
      providerRef,
      authExpiresAt,
    };
  }

  async void(providerRef: string): Promise<void> {
    this.logger.debug(`Fake voiding authorization providerRef=${providerRef}`);
    this.voidedRefs.add(providerRef);
  }
}
