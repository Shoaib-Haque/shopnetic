import { createHash, randomUUID } from 'node:crypto';
import type {
  AuthorizeParams,
  AuthorizeResult,
  CardRisk,
  OperationParams,
  OperationResult,
  PaymentProvider,
  PaymentProviderName,
  PaymentProviderRegistry,
  VoidParams,
} from './provider.js';
import { assertTestStripeKey, createStripeClient } from './stripe-client.js';
import { StripePaymentProvider } from './stripe-provider.js';

/** Test cards whose outcome shows only later; the reference carries it, the fake keeps no state. */
const LATER_OUTCOME: Record<string, string> = {
  pm_card_captureDeclined: 'capturedeclined_',
  pm_card_refundFail: 'refundfail_',
};

/** plan/55: test cards with a risk result. The reference carries it, as above. */
const RISK_CARDS: Record<string, string> = {
  pm_card_riskLevelElevated: 'riskelevated_',
  pm_card_avsZipFail: 'zipfail_',
};

function riskOf(providerRef: string): CardRisk {
  return {
    level: providerRef.startsWith('fake_auth_riskelevated_') ? 'elevated' : 'normal',
    postcodeFailed: providerRef.startsWith('fake_auth_zipfail_'),
    fingerprint: null,
  };
}

/** One fingerprint per test card name, like one card number at the real provider. */
function fakeFingerprint(paymentMethodRef: string): string {
  return refFromKey('fake_fp_', paymentMethodRef);
}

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
    const fingerprint = fakeFingerprint(params.paymentMethodRef);
    if (params.paymentMethodRef === 'pm_card_chargeDeclined') {
      return {
        status: 'declined',
        declineCode: 'card_declined',
        risk: { level: null, postcodeFailed: false, fingerprint },
      };
    }
    if (params.paymentMethodRef === 'pm_card_insufficientFunds') {
      return {
        status: 'declined',
        declineCode: 'insufficient_funds',
        risk: { level: null, postcodeFailed: false, fingerprint },
      };
    }
    // The provider refuses its highest risk by itself (seen on a test key, plan/55 FR-T12).
    if (params.paymentMethodRef === 'pm_card_riskLevelHighest') {
      return {
        status: 'declined',
        declineCode: 'fraudulent',
        risk: { level: 'highest', postcodeFailed: false, fingerprint },
      };
    }
    if (params.paymentMethodRef === 'pm_card_authenticationRequired') {
      const ref = `fake_auth_3ds_${randomUUID().replace(/-/g, '')}`;
      return {
        status: 'requires_action',
        providerRef: ref,
        clientSecret: `fake_secret_${ref}`,
      };
    }
    const later =
      LATER_OUTCOME[params.paymentMethodRef] ?? RISK_CARDS[params.paymentMethodRef] ?? '';
    const providerRef = `fake_auth_${later}${randomUUID().replace(/-/g, '')}`;
    return {
      status: 'authorized',
      providerRef,
      // Every dev order uses the same test card: a fingerprint here would mark them all as shared.
      risk: riskOf(providerRef),
      authExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
    };
  }

  async getAuthorization(providerRef: string): Promise<AuthorizeResult> {
    if (providerRef.startsWith('fake_auth_')) {
      return {
        status: 'authorized',
        providerRef,
        risk: riskOf(providerRef),
        authExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      };
    }
    return { status: 'declined', declineCode: 'card_declined' };
  }

  async capture(params: OperationParams): Promise<OperationResult> {
    if (params.providerRef.startsWith('fake_auth_capturedeclined_')) {
      return { status: 'failed', code: 'card_declined' };
    }
    const later = params.providerRef.startsWith('fake_auth_refundfail_') ? 'refundfail_' : '';
    return {
      status: 'succeeded',
      providerRef: refFromKey(`fake_cap_${later}`, params.idempotencyKey),
      feeMinor: null,
      chargeRef: null,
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

export interface CreatePaymentProviderOptions {
  stripeSecretKey?: string;
  nodeEnv?: string;
}

/**
 * Builds the provider registry used by the API and workers (plan/44 SP-T5).
 * In non-production, `fake` is always registered so pre-switch fake orders continue to work.
 */
export function createPaymentProvider(
  primary: PaymentProviderName,
  options: CreatePaymentProviderOptions = {},
): PaymentProviderRegistry {
  const nodeEnv = options.nodeEnv ?? process.env['NODE_ENV'];
  if (nodeEnv === 'production' && primary === 'fake') {
    throw new Error('Refusing to boot FakePaymentProvider in production (NODE_ENV=production)');
  }
  if (options.stripeSecretKey) {
    assertTestStripeKey(options.stripeSecretKey);
  }
  if (primary === 'stripe' && !options.stripeSecretKey) {
    throw new Error('STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER=stripe');
  }

  const fake = nodeEnv === 'production' ? undefined : new FakePaymentProvider();
  const stripe = options.stripeSecretKey
    ? new StripePaymentProvider(createStripeClient(options.stripeSecretKey))
    : undefined;

  return {
    primary,
    ...(fake ? { fake } : {}),
    ...(stripe ? { stripe } : {}),
    defaultProvider(): PaymentProvider {
      const found = primary === 'stripe' ? stripe : fake;
      if (!found) throw new Error(`Payment provider ${primary} is not configured`);
      return found;
    },
    for(name: PaymentProviderName): PaymentProvider {
      const found = name === 'stripe' ? stripe : fake;
      if (!found) {
        throw new Error(`Payment provider ${name} is not configured for this environment`);
      }
      return found;
    },
  };
}
