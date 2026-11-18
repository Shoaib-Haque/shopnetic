import { describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('server-only', () => ({}));

import {
  ACCESS_COOKIE,
  ANON_COOKIE,
  SESSION_COOKIE,
  applyAuthCookies,
  clearAccessCookie,
  clearAllAuthCookies,
  clearAnonCookie,
  clearSessionCookie,
  setAccessCookie,
  setAnonCookie,
  setSessionCookie,
} from './session-cookie';

describe('Storefront session-cookie helpers', () => {
  it('sets modern /api refresh cookie AND explicitly expires legacy /api/auth cookie', () => {
    const res = NextResponse.json({ ok: true });
    setSessionCookie(res, 'test-refresh-token');

    const cookie = res.cookies.get(SESSION_COOKIE);
    expect(cookie?.value).toBe('test-refresh-token');
    expect(cookie?.path).toBe('/api');
    expect(cookie?.maxAge).toBe(60 * 60 * 24 * 30);

    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes('Path=/api/auth') && c.includes('Max-Age=0'))).toBe(
      true,
    );
  });

  it('clears both modern /api and legacy /api/auth refresh cookies', () => {
    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res);

    expect(res.cookies.get(SESSION_COOKIE)?.maxAge).toBe(0);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes('Path=/api/auth') && c.includes('Max-Age=0'))).toBe(
      true,
    );
  });

  it('sets and clears access token cookie (sn_at) at /api', () => {
    const res = NextResponse.json({ ok: true });
    setAccessCookie(res, 'jwt-token-123', 900);

    const setCookie = res.cookies.get(ACCESS_COOKIE);
    expect(setCookie?.value).toBe('jwt-token-123');
    expect(setCookie?.path).toBe('/api');
    expect(setCookie?.maxAge).toBe(900);

    clearAccessCookie(res);
    expect(res.cookies.get(ACCESS_COOKIE)?.maxAge).toBe(0);
  });

  it('sets and clears anonymous guest token cookie (sn_anon) at /api', () => {
    const res = NextResponse.json({ ok: true });
    setAnonCookie(res, 'guest-uuid-789');

    const anon = res.cookies.get(ANON_COOKIE);
    expect(anon?.value).toBe('guest-uuid-789');
    expect(anon?.path).toBe('/api');
    expect(anon?.maxAge).toBe(60 * 60 * 24 * 30);

    clearAnonCookie(res);
    expect(res.cookies.get(ANON_COOKIE)?.maxAge).toBe(0);
  });

  it('applyAuthCookies extracts tokens and sets both refresh and access cookies', () => {
    const res = NextResponse.json({ ok: true });
    applyAuthCookies(res, 'rotated-refresh-token', {
      data: {
        tokens: {
          accessToken: 'jwt-access',
          expiresIn: 900,
        },
      },
    });

    expect(res.cookies.get(SESSION_COOKIE)?.value).toBe('rotated-refresh-token');
    expect(res.cookies.get(ACCESS_COOKIE)?.value).toBe('jwt-access');
    expect(res.cookies.get(ACCESS_COOKIE)?.maxAge).toBe(900);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes('Path=/api/auth') && c.includes('Max-Age=0'))).toBe(
      true,
    );
  });

  it('clearAllAuthCookies clears both refresh and access cookies', () => {
    const res = NextResponse.json({ ok: true });
    clearAllAuthCookies(res);

    expect(res.cookies.get(SESSION_COOKIE)?.maxAge).toBe(0);
    expect(res.cookies.get(ACCESS_COOKIE)?.maxAge).toBe(0);
    const setCookies = res.headers.getSetCookie();
    expect(setCookies.some((c) => c.includes('Path=/api/auth') && c.includes('Max-Age=0'))).toBe(
      true,
    );
  });
});
