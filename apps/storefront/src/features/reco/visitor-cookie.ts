import 'server-only';
import { randomBytes } from 'node:crypto';
import type { NextResponse } from 'next/server';
import { isProd } from '@/config/server-env';

/**
 * plan/52 RC-P2: the anonymous visitor cookie. A random token (not the account id); the API keeps
 * only its hash. Path `/` so server pages can read it for "Recently viewed" (RC4). Dropped at
 * sign-out so the next person on a shared computer starts with no history.
 */
export const VISITOR_COOKIE = 'sn_vid';
export const VISITOR_HEADER = 'x-visitor-token';
const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function newVisitorToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The cookie's value when it looks like ours, else null (a bad value is replaced). */
export function readVisitorToken(value: string | undefined): string | null {
  return value && TOKEN_RE.test(value) ? value : null;
}

export function setVisitorCookie(res: NextResponse, token: string): void {
  res.cookies.set(VISITOR_COOKIE, token, {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: ONE_YEAR_SECONDS,
  });
}

export function clearVisitorCookie(res: NextResponse): void {
  res.cookies.set(VISITOR_COOKIE, '', {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}
