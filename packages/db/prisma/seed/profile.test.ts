import { describe, expect, it } from 'vitest';
import { resolveProfile } from './profile.js';

const local = 'postgresql://u:p@localhost:5433/shop';
const remote = 'postgresql://u:p@db.example.com:5432/shop';

describe('resolveProfile (RV-5)', () => {
  it.each([
    [{ DATABASE_URL: local }, 'demo'],
    [{ DATABASE_URL: remote }, 'minimal'],
    [{ DATABASE_URL: remote, SEED_PROFILE: 'demo' }, 'demo'],
    [{ NODE_ENV: 'production', DATABASE_URL: local }, 'minimal'],
    [{ NODE_ENV: 'production', SEED_DEMO: 'false' }, 'minimal'],
    [{ SEED_PROFILE: 'dev' }, 'dev'],
  ] as const)('%o → %s', (env, profile) => {
    expect(resolveProfile({ ...env } as NodeJS.ProcessEnv)).toBe(profile);
  });

  it.each([{ SEED_PROFILE: 'demo' }, { SEED_PROFILE: 'dev' }, { SEED_DEMO: 'true' }])(
    'production refuses %o',
    (env) => {
      expect(() => resolveProfile({ ...env, NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toThrow(
        'NODE_ENV=production',
      );
    },
  );
});
