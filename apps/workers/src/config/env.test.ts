import { describe, expect, it } from 'vitest';
import { loadWorkersEnv } from './env.js';

describe('loadWorkersEnv platform legal config (plan/46 INV-T6)', () => {
  it('provides dev defaults when PLATFORM_LEGAL_* are omitted in development', () => {
    const env = loadWorkersEnv({ NODE_ENV: 'development' });
    expect(env.PLATFORM_LEGAL_NAME).toBe('Shopnetic Marketplace Inc.');
    expect(env.PLATFORM_LEGAL_ADDRESS.length).toBeGreaterThan(0);
  });

  it('requires explicit PLATFORM_LEGAL_NAME and PLATFORM_LEGAL_ADDRESS in production', () => {
    expect(() => loadWorkersEnv({ NODE_ENV: 'production' })).toThrow(
      'PLATFORM_LEGAL_NAME and PLATFORM_LEGAL_ADDRESS are required in production',
    );
    const ok = loadWorkersEnv({
      NODE_ENV: 'production',
      PLATFORM_LEGAL_NAME: 'Shopnetic Inc.',
      PLATFORM_LEGAL_ADDRESS: '1 Market Way, DE 19801, US',
    });
    expect(ok.PLATFORM_LEGAL_NAME).toBe('Shopnetic Inc.');
  });
});
