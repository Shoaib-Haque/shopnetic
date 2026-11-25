import { createHash, randomUUID } from 'node:crypto';
import type {
  AuthorizeParams,
  AuthorizeResult,
  OperationParams,
  OperationResult,
  PaymentProvider,
  VoidParams,
} from './provider.js';

/** Test cards whose outcome shows only later; the reference carries it, the fake keeps no state. */
const LATER_OUTCOME: Record<string, string> = {
  pm_card_captureDeclined: 'capturedeclined_',
  pm_card_refundFail: 'refundfail_',
};

function refFromKey(prefix: string, key: string): string {
  return `${prefix}${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}

/**
 * Dev/test provider. The API and the workers run in different processes, so capture, refund and
 * void are derived from their idempotency key and nothing is remembered.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake' as const;
  /** For tests only. */
  readonly voidedRefs = new Set<string>();

  /** Called by Nest; the workers call it through `createPaymentProvider`. */
  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error('Refusing to boot FakePaymentProvider in production (NODE_ENV=production)');
    }
  }

  async authorize(params: AuthorizeParams): Promise<AuthorizeResult> {
    if (params.paymentMethodRef === 'pm_card_chargeDeclined') {
      return { status: 'declined', declineCode: 'card_declined' };
    }
    if (params.paymentMethodRef === 'pm_card_insufficientFunds') {
      return { status: 'declined', declineCode: 'insufficient_funds' };
    }
    const later = LATER_OUTCOME[params.paymentMethodRef] ?? '';
    return {
      status: 'authorized',
      providerRef: `fake_auth_${later}${randomUUID().replace(/-/g, '')}`,
      authExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    };
  }

  async capture(params: OperationParams): Promise<OperationResult> {
    if (params.providerRef.startsWith('fake_auth_capturedeclined_')) {
      return { status: 'failed', code: 'card_declined' };
    }
    const later = params.providerRef.startsWith('fake_auth_refundfail_') ? 'refundfail_' : '';
    return {
      status: 'succeeded',
      providerRef: refFromKey(`fake_cap_${later}`, params.idempotencyKey),
    };
  }

  async refund(params: OperationParams): Promise<OperationResult> {
    if (params.providerRef.startsWith('fake_cap_refundfail_')) {
      return { status: 'failed', code: 'card_closed' };
    }
    return { status: 'succeeded', providerRef: refFromKey('fake_ref_', params.idempotencyKey) };
  }

  async void(params: VoidParams): Promise<OperationResult> {
    this.voidedRefs.add(params.providerRef);
    return { status: 'succeeded', providerRef: params.providerRef };
  }
}

/** Used by the API and the workers, so both refuse the same things. */
export function createPaymentProvider(name: 'fake' | 'stripe'): FakePaymentProvider {
  if (name !== 'fake') throw new Error(`Unsupported PAYMENT_PROVIDER: ${name}`);
  const provider = new FakePaymentProvider();
  provider.onModuleInit();
  return provider;
}
