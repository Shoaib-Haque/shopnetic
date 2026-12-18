import { FakeCarrierProvider } from './fake-carrier.js';
import { ShippoCarrierProvider, type FetchLike } from './shippo-carrier.js';
import type { CarrierProvider } from './types.js';

/** Shopnetic as sender contact on every label (plan/50 SH-T34). Never the buyer's email. */
export interface CarrierSender {
  email: string;
  phone: string;
}

export type CarrierConfig =
  | { provider: 'none' }
  | { provider: 'fake'; sender: CarrierSender; isTestKey?: true }
  | { provider: 'shippo'; apiKey: string; sender: CarrierSender; isTestKey?: boolean };

/** Minimum length for `CARRIER_WEBHOOK_TOKEN` (plan/50 SH-T60). */
export const CARRIER_WEBHOOK_TOKEN_MIN_LEN = 32;

/** Only test keys in this phase (plan/50 SH-T32), like Stripe. Never prints the key. */
export function assertTestShippoKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  if (trimmed.startsWith('shippo_live_')) {
    throw new Error('Live Shippo keys (shippo_live_) are not allowed in this phase');
  }
  if (!trimmed.startsWith('shippo_test_') || trimmed.length <= 'shippo_test_'.length) {
    throw new Error('SHIPPO_API_KEY must be a test key (shippo_test_)');
  }
}

const FAKE_SENDER: CarrierSender = { email: 'support@shopnetic.test', phone: '+15550100100' };

function senderFrom(env: Readonly<Record<string, string | undefined>>): CarrierSender | null {
  const email = env['CARRIER_SENDER_EMAIL']?.trim() ?? '';
  const phone = env['CARRIER_SENDER_PHONE']?.trim() ?? '';
  if (!email || !phone) return null;
  return { email, phone };
}

/**
 * Reads `CARRIER_PROVIDER` (`none` by default, `fake`, `shippo`) for the API and the workers.
 * Throws at boot on a wrong setup, so a bad key never waits for the first label.
 */
export function carrierConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): CarrierConfig {
  const raw = (env['CARRIER_PROVIDER'] ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'none') return { provider: 'none' };
  if (raw === 'fake') {
    if (env['NODE_ENV'] === 'production') {
      throw new Error('Refusing CARRIER_PROVIDER=fake in production (NODE_ENV=production)');
    }
    return { provider: 'fake', sender: senderFrom(env) ?? FAKE_SENDER };
  }
  if (raw === 'shippo') {
    const apiKey = env['SHIPPO_API_KEY'] ?? '';
    if (!apiKey.trim()) throw new Error('CARRIER_PROVIDER=shippo needs SHIPPO_API_KEY');
    assertTestShippoKey(apiKey);
    const trimmedKey = apiKey.trim();
    const isTestKey = trimmedKey.startsWith('shippo_test_');
    if (!isTestKey && !(env['CARRIER_WEBHOOK_HMAC_SECRET'] ?? '').trim()) {
      throw new Error('Live Shippo key requires CARRIER_WEBHOOK_HMAC_SECRET');
    }
    const sender = senderFrom(env);
    if (!sender) {
      throw new Error(
        'CARRIER_PROVIDER=shippo needs CARRIER_SENDER_EMAIL and CARRIER_SENDER_PHONE',
      );
    }
    return { provider: 'shippo', apiKey: trimmedKey, sender };
  }
  throw new Error('CARRIER_PROVIDER must be none, fake or shippo');
}

/** `null` for `none`: label calls then answer 409 CARRIER_NOT_AVAILABLE (SH-T32). */
export function createCarrierProvider(
  config: CarrierConfig,
  deps: { fetch?: FetchLike } = {},
): CarrierProvider | null {
  switch (config.provider) {
    case 'none':
      return null;
    case 'fake':
      return new FakeCarrierProvider();
    case 'shippo':
      return new ShippoCarrierProvider({
        apiKey: config.apiKey,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
  }
}
