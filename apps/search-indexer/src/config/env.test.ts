import { describe, expect, it } from 'vitest';
import { loadSearchIndexerEnv } from './env.js';

describe('loadSearchIndexerEnv', () => {
  it('does not start in production without the public picture address', () => {
    expect(() => loadSearchIndexerEnv({ NODE_ENV: 'production' })).toThrow(
      /STORAGE_PUBLIC_BASE_URL/,
    );
  });

  it('takes the given address, and the local one in development', () => {
    const url = 'https://cdn.example.test/media';
    expect(
      loadSearchIndexerEnv({ NODE_ENV: 'production', STORAGE_PUBLIC_BASE_URL: url })
        .STORAGE_PUBLIC_BASE_URL,
    ).toBe(url);
    expect(loadSearchIndexerEnv({ NODE_ENV: 'development' }).STORAGE_PUBLIC_BASE_URL).toBe(
      'http://localhost:4000/uploads',
    );
  });
});
