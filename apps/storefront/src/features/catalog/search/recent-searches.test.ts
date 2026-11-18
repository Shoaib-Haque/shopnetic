import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RECENT_MAX,
  addRecentSearch,
  clearRecentSearches,
  getRecentSearches,
  removeRecentSearch,
} from './recent-searches';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('recent searches', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { localStorage: memoryStorage() });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adds most-recent-first, case-insensitively unique, capped', () => {
    addRecentSearch('tee');
    addRecentSearch('Jeans');
    addRecentSearch('TEE');
    expect(getRecentSearches()).toEqual(['TEE', 'Jeans']);
    for (let i = 0; i < 10; i++) addRecentSearch(`q${i}`);
    expect(getRecentSearches()).toHaveLength(RECENT_MAX);
    expect(getRecentSearches()[0]).toBe('q9');
  });

  it('ignores blanks, removes one, clears all', () => {
    addRecentSearch('   ');
    expect(getRecentSearches()).toEqual([]);
    addRecentSearch('a1');
    addRecentSearch('b2');
    expect(removeRecentSearch('a1')).toEqual(['b2']);
    clearRecentSearches();
    expect(getRecentSearches()).toEqual([]);
  });

  it('corrupt JSON or non-string entries → treated as empty / filtered', () => {
    window.localStorage.setItem('sn:recent-searches', '{oops');
    expect(getRecentSearches()).toEqual([]);
    window.localStorage.setItem('sn:recent-searches', JSON.stringify(['ok', 3, null, '']));
    expect(getRecentSearches()).toEqual(['ok']);
  });

  it('blocked storage (throws) → no error, empty list', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceeded');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
    });
    expect(getRecentSearches()).toEqual([]);
    expect(() => addRecentSearch('tee')).not.toThrow();
    expect(() => clearRecentSearches()).not.toThrow();
  });
});
