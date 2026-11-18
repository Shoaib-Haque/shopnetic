import type { NextResponse } from 'next/server';
import { isProd } from '@/config/server-env';
import { readTokens } from './tokens';

/**
 * The storefront's refresh cookie (`sn_rt`). Scoped to `/api` so that both
 * `/api/auth` and protected `/api/cart` BFF routes receive it for silent rotation.
 * 30 days to match the API refresh token TTL.
 */
export const SESSION_COOKIE = 'sn_rt';

/**
 * The buyer access token (`sn_at`). Held by the BFF so storefront proxy routes
 * (such as `/api/cart/*`) can call the protected NestJS API with Bearer JWTs.
 * 15 minutes (matches JWT_ACCESS_TTL_SECONDS); silently refreshed from `sn_rt`.
 */
export const ACCESS_COOKIE = 'sn_at';

/**
 * The anonymous guest cart token (`sn_anon`). Created on the first add-to-cart by
 * an unauthenticated visitor, held for 30 days, and merged into the buyer account
 * on login.
 */
export const ANON_COOKIE = 'sn_anon';

const COOKIE_PATH = '/api';
const LEGACY_COOKIE_PATH = '/api/auth';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const ACCESS_FALLBACK_MAX_AGE = 60 * 15; // 15 mins

const base = {
  httpOnly: true,
  secure: isProd,
  sameSite: 'lax' as const,
  path: COOKIE_PATH,
};

function getLegacyExpiryHeader(): string {
  const secureFlag = isProd ? '; Secure' : '';
  return `${SESSION_COOKIE}=; Path=${LEGACY_COOKIE_PATH}; Max-Age=0; HttpOnly; SameSite=Lax${secureFlag}`;
}

export function appendLegacySessionExpiry(res: NextResponse): void {
  res.headers.append('set-cookie', getLegacyExpiryHeader());
}

export function setSessionCookie(res: NextResponse, value: string): void {
  // Set the modern /api scoped cookie
  res.cookies.set(SESSION_COOKIE, value, {
    ...base,
    maxAge: MAX_AGE_SECONDS,
  });
  // Expire the legacy /api/auth scoped cookie via header so browsers drop the old path
  appendLegacySessionExpiry(res);
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', {
    ...base,
    maxAge: 0,
  });
  appendLegacySessionExpiry(res);
}

export function setAccessCookie(res: NextResponse, value: string, expiresInSeconds?: number): void {
  const maxAge = Math.max(
    30,
    Math.min(expiresInSeconds ?? ACCESS_FALLBACK_MAX_AGE, MAX_AGE_SECONDS),
  );
  res.cookies.set(ACCESS_COOKIE, value, {
    ...base,
    maxAge,
  });
}

export function clearAccessCookie(res: NextResponse): void {
  res.cookies.set(ACCESS_COOKIE, '', {
    ...base,
    maxAge: 0,
  });
}

export function setAnonCookie(res: NextResponse, value: string): void {
  res.cookies.set(ANON_COOKIE, value, {
    ...base,
    maxAge: MAX_AGE_SECONDS,
  });
}

export function clearAnonCookie(res: NextResponse): void {
  res.cookies.set(ANON_COOKIE, '', {
    ...base,
    maxAge: 0,
  });
}

export function applyAuthCookies(res: NextResponse, refreshToken: string, body: unknown): void {
  res.cookies.set(SESSION_COOKIE, refreshToken, {
    ...base,
    maxAge: MAX_AGE_SECONDS,
  });
  const tokens = readTokens(body);
  if (tokens) {
    setAccessCookie(res, tokens.accessToken, tokens.expiresIn);
  }
  appendLegacySessionExpiry(res);
}

export function clearAllAuthCookies(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', {
    ...base,
    maxAge: 0,
  });
  clearAccessCookie(res);
  appendLegacySessionExpiry(res);
}
