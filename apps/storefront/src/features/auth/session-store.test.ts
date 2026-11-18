import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetSessionStoreForTests,
  displayNameOf,
  loadSession,
  markSignedOut,
  useSession,
} from './session-store';

// `useSession` isn't rendered here (node env); state is observed via a fresh
// import of the module's snapshot through loadSession results.
async function stateAfterLoad(body: unknown, ok = true) {
  globalThis.fetch = vi.fn().mockResolvedValue({ ok, json: async () => body });
  await loadSession(true);
}

describe('session store', () => {
  const original = globalThis.fetch;
  beforeEach(() => __resetSessionStoreForTests());
  afterEach(() => {
    globalThis.fetch = original;
  });

  it('dedupes concurrent loads into one request', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ json: async () => ({ data: { user: null } }) });
    await Promise.all([loadSession(), loadSession(), loadSession()]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    await loadSession();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('force reload re-reads (after sign-in)', async () => {
    await stateAfterLoad({ data: { user: null } });
    await stateAfterLoad({ data: { user: { id: 'a', email: 'sam@x.test', emailVerified: true } } });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('malformed body and network failure both resolve without throwing', async () => {
    await expect(stateAfterLoad({ nope: true })).resolves.toBeUndefined();
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(loadSession(true)).resolves.toBeUndefined();
  });

  it('markSignedOut does not throw and needs no network', () => {
    globalThis.fetch = vi.fn();
    markSignedOut();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('exports the hook', () => {
    expect(typeof useSession).toBe('function');
  });

  it('display name is the email local part', () => {
    expect(displayNameOf({ id: '1', email: 'sam.lee@x.test', emailVerified: true })).toBe(
      'sam.lee',
    );
  });
});
