import { describe, expect, it } from 'vitest';
import { DB_POOL_SIZE, pooledDatabaseUrl } from './pool.js';

const db = 'postgresql://u:p%40ss@localhost:5433/shop?schema=identity';
const limitOf = (url: string | undefined) =>
  new URL(url ?? '').searchParams.get('connection_limit');

describe('pooledDatabaseUrl (RV-13)', () => {
  it('uses the default of the process and keeps the rest of the address', () => {
    const url = pooledDatabaseUrl(20, { DATABASE_URL: db });
    expect(limitOf(url)).toBe('20');
    expect(url).toContain('u:p%40ss@localhost:5433/shop?schema=identity');
  });

  it('DATABASE_POOL_SIZE beats the default, the address beats both', () => {
    expect(limitOf(pooledDatabaseUrl(20, { DATABASE_URL: db, DATABASE_POOL_SIZE: '8' }))).toBe('8');
    const own = `${db}&connection_limit=3`;
    expect(pooledDatabaseUrl(20, { DATABASE_URL: own, DATABASE_POOL_SIZE: '8' })).toBe(own);
  });

  it.each(['0', 'many', '1.5', '900'])('refuses DATABASE_POOL_SIZE=%s', (size) => {
    expect(() => pooledDatabaseUrl(20, { DATABASE_URL: db, DATABASE_POOL_SIZE: size })).toThrow(
      'DATABASE_POOL_SIZE',
    );
  });

  it('leaves a missing address to Prisma', () => {
    expect(pooledDatabaseUrl(20, {})).toBeUndefined();
  });

  it('two of each during a release stay below Postgres default of 100', () => {
    const { api, workers, searchIndexer, script } = DB_POOL_SIZE;
    expect(2 * (api + workers) + searchIndexer + script).toBeLessThan(97);
  });
});
