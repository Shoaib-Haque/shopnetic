import { describe, expect, it } from 'vitest';
import { assertTestShippoKey, carrierConfigFromEnv, createCarrierProvider } from './config.js';
import { FakeCarrierProvider } from './fake-carrier.js';
import { ShippoCarrierProvider } from './shippo-carrier.js';

const KEY = 'shippo_test_FAKEKEY0123456789';
const SENDER = { CARRIER_SENDER_EMAIL: 'support@shopnetic.test', CARRIER_SENDER_PHONE: '+1555' };

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return err instanceof Error ? err.message : 'error';
  }
  return '';
}

describe('carrierConfigFromEnv (SH-T32)', () => {
  it('is none by default and for none', () => {
    expect(carrierConfigFromEnv({})).toEqual({ provider: 'none' });
    expect(carrierConfigFromEnv({ CARRIER_PROVIDER: ' None ' })).toEqual({ provider: 'none' });
    expect(createCarrierProvider({ provider: 'none' })).toBeNull();
  });

  it('gives the fake outside production', () => {
    const config = carrierConfigFromEnv({ CARRIER_PROVIDER: 'fake', NODE_ENV: 'test' });
    expect(config.provider).toBe('fake');
    expect(createCarrierProvider(config)).toBeInstanceOf(FakeCarrierProvider);
  });

  it('refuses the fake in production', () => {
    expect(() =>
      carrierConfigFromEnv({ CARRIER_PROVIDER: 'fake', NODE_ENV: 'production' }),
    ).toThrow(/production/);
  });

  it('gives Shippo with a test key and the sender contact', () => {
    const config = carrierConfigFromEnv({
      CARRIER_PROVIDER: 'shippo',
      SHIPPO_API_KEY: ` ${KEY} `,
      ...SENDER,
    });
    expect(config).toEqual({
      provider: 'shippo',
      apiKey: KEY,
      sender: { email: 'support@shopnetic.test', phone: '+1555' },
    });
    expect(createCarrierProvider(config)).toBeInstanceOf(ShippoCarrierProvider);
  });

  it('stops the boot without a key, with a live key, or without a sender', () => {
    expect(() => carrierConfigFromEnv({ CARRIER_PROVIDER: 'shippo', ...SENDER })).toThrow(
      /needs SHIPPO_API_KEY/,
    );
    const live = 'shippo_live_SECRET0123456789';
    const message = errorOf(() =>
      carrierConfigFromEnv({ CARRIER_PROVIDER: 'shippo', SHIPPO_API_KEY: live, ...SENDER }),
    );
    expect(message).toMatch(/Live Shippo keys/);
    expect(message).not.toContain('SECRET');
    expect(() => carrierConfigFromEnv({ CARRIER_PROVIDER: 'shippo', SHIPPO_API_KEY: KEY })).toThrow(
      /CARRIER_SENDER_EMAIL/,
    );
  });

  it('stops the boot on an unknown provider', () => {
    expect(() => carrierConfigFromEnv({ CARRIER_PROVIDER: 'easypost' })).toThrow(
      /none, fake or shippo/,
    );
  });
});

describe('assertTestShippoKey', () => {
  it('accepts only shippo_test_ keys with a body', () => {
    expect(() => assertTestShippoKey(KEY)).not.toThrow();
    expect(() => assertTestShippoKey('shippo_test_')).toThrow(/test key/);
    expect(() => assertTestShippoKey('sk_test_123')).toThrow(/test key/);
    expect(() => assertTestShippoKey('shippo_live_123')).toThrow(/Live/);
  });
});
