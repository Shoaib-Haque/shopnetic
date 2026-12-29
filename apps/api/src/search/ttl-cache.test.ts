import { afterEach, describe, expect, it, vi } from 'vitest';
import { TtlCache } from './ttl-cache.js';

afterEach(() => void vi.useRealTimers());

describe('TtlCache (RV-16)', () => {
  it('loads once for callers at the same time and again after the time is up', async () => {
    vi.useFakeTimers();
    const cache = new TtlCache<number>(1000, 10);
    let n = 0;
    const load = vi.fn(async () => ++n);
    expect(await Promise.all([cache.get('a', load), cache.get('a', load)])).toEqual([1, 1]);
    vi.advanceTimersByTime(999);
    expect(await cache.get('a', load)).toBe(1);
    vi.advanceTimersByTime(1);
    expect(await cache.get('a', load)).toBe(2);
  });

  it('forgets a failed load', async () => {
    const cache = new TtlCache<number>(1000, 10);
    await expect(cache.get('a', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('a', async () => 7)).toBe(7);
  });

  it('drops the oldest entry when full', async () => {
    const cache = new TtlCache<number>(1000, 2);
    for (const key of ['a', 'b', 'c']) await cache.get(key, async () => 1);
    expect(await cache.get('c', async () => 2)).toBe(1);
    expect(await cache.get('a', async () => 2)).toBe(2);
  });
});
