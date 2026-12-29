import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import proxy from './proxy';

vi.mock('next-intl/middleware', () => ({
  default: () => () => new Response(null, { headers: { 'x-from': 'intl' } }),
}));
vi.mock('./i18n/routing', () => ({ routing: {} }));

const send = (path: string, site: string) =>
  proxy(
    new NextRequest(`http://shop.test${path}`, {
      method: 'POST',
      headers: { 'sec-fetch-site': site },
    }),
  );

describe('sign-in from another website (RV-46)', () => {
  it('is refused, our own page is let through, pages keep their locale step', () => {
    expect(send('/api/auth/login', 'cross-site').status).toBe(403);
    expect(send('/api/auth/login', 'same-origin').headers.get('x-middleware-next')).toBe('1');
    expect(send('/en', 'cross-site').headers.get('x-from')).toBe('intl');
  });
});
