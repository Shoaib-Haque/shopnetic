import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Meilisearch } from 'meilisearch';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SearchEngineGuard } from './search-engine-guard.js';

describe('SearchEngineGuard (RV-53, RV-147)', () => {
  let server: Server;
  let client: Meilisearch;
  let calls = 0;

  beforeAll(async () => {
    // Takes the connection and never answers.
    server = createServer(() => void calls++).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    client = new Meilisearch({ host: `http://127.0.0.1:${port}`, timeout: 60 });
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('answers 503 after the limit, at once while the engine hangs, and recovers', async () => {
    const guard = new SearchEngineGuard();
    const ask = () => guard.ask('test', () => client.index('x').search('y'));
    const down = { code: 'SEARCH_UNAVAILABLE', status: 503 };
    for (let i = 0; i < 3; i++) await expect(ask()).rejects.toMatchObject(down);
    expect(calls).toBe(3);

    await expect(ask()).rejects.toMatchObject(down);
    expect(calls).toBe(3);

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_001);
    expect(await guard.ask('test', async () => 'ok')).toBe('ok');
    vi.restoreAllMocks();
  });

  it('a refused request does not pause the others', async () => {
    const guard = new SearchEngineGuard();
    for (let i = 0; i < 5; i++) {
      const refused = guard.ask('test', () => Promise.reject(new Error('bad filter')));
      await expect(refused).rejects.toMatchObject({ status: 503 });
    }
    expect(await guard.ask('test', async () => 'ok')).toBe('ok');
  });
});
