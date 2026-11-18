import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { extractForwardHeaders, refreshStaffTokens } from './bridge';

describe('extractForwardHeaders', () => {
  it('extracts x-debug-* and x-correlation-id headers while ignoring standard headers', () => {
    const headers = new Headers({
      'content-type': 'application/json',
      authorization: 'Bearer secret',
      'x-correlation-id': 'corr-123',
      'x-debug-fault': '500',
      'x-debug-delay': '1500',
      'x-custom-unrelated': 'ignored',
    });

    const result = extractForwardHeaders(headers);

    expect(result).toEqual({
      'x-correlation-id': 'corr-123',
      'x-debug-fault': '500',
      'x-debug-delay': '1500',
    });
  });

  it('returns an empty object when no debug or correlation headers are present', () => {
    const headers = new Headers({
      'content-type': 'application/json',
      cookie: 'sn_srt=token',
    });

    expect(extractForwardHeaders(headers)).toEqual({});
  });
});

describe('refreshStaffTokens single-flight', () => {
  it('deduplicates concurrent calls for the same refresh token into 1 fetch call', async () => {
    let fetchCount = 0;
    const mockFetch = vi.fn().mockImplementation(async () => {
      fetchCount++;
      // Small artificial delay to ensure concurrency overlap
      await new Promise((r) => setTimeout(r, 20));
      const headers = new Headers();
      headers.append('set-cookie', 'sn_srt=rotated-refresh-token; HttpOnly; Path=/');
      return new Response(
        JSON.stringify({
          data: {
            tokens: {
              accessToken: 'fresh-staff-access-token',
              tokenType: 'Bearer',
              expiresIn: 900,
            },
          },
        }),
        { status: 200, headers },
      );
    });

    vi.stubGlobal('fetch', mockFetch);

    try {
      const token = 'same-token-for-concurrent-calls';
      const [res1, res2] = await Promise.all([
        refreshStaffTokens(token),
        refreshStaffTokens(token),
      ]);

      expect(fetchCount).toBe(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(res1).toEqual({
        accessToken: 'fresh-staff-access-token',
        expiresIn: 900,
        refreshToken: 'rotated-refresh-token',
      });
      expect(res2).toEqual(res1);

      // Once settled, map entry is removed, so next call triggers a new fetch
      const res3 = await refreshStaffTokens(token);
      expect(fetchCount).toBe(2);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(res3).toEqual(res1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
