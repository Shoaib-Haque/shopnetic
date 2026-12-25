import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { serverEnv } from '@/config/server-env';
import { refreshBuyerTokens } from '@/features/auth/api-bridge';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  appendLegacySessionExpiry,
  clearAllAuthCookies,
  setAccessCookie,
  setSessionCookie,
} from '@/features/auth/session-cookie';

const BASE = `${serverEnv.API_BASE_URL}/wishlist/v1`;

/**
 * Cookie-refreshing BFF proxy for `/wishlist/v1` (plan/54 SR-T12).
 * Matches `cart-api-bridge.ts`: silently refreshes `sn_at` using `sn_rt` when the
 * short access token expires so signed-in buyers never hit spurious 401s.
 */
export async function proxyWishlist(
  subpath: string,
  method: 'GET' | 'POST' | 'DELETE',
  body?: unknown,
): Promise<NextResponse> {
  const jar = await cookies();
  let access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;

  if (!access && !refresh) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Sign in required.', status: 401 } },
      { status: 401 },
    );
  }

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;

  const exec = async (bearer: string): Promise<{ status: number; body: unknown }> => {
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${bearer}`,
    };
    const init: RequestInit = { method, headers, cache: 'no-store' };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    try {
      const upstream = await fetch(`${BASE}${subpath}`, init);
      const data: unknown = await upstream.json().catch(() => null);
      return { status: upstream.status, body: data };
    } catch {
      return { status: 502, body: { error: { code: 'UPSTREAM_ERROR', status: 502 } } };
    }
  };

  let result: { status: number; body: unknown } | undefined;
  if (access) {
    result = await exec(access);
  }
  if ((!result || result.status === 401) && refresh) {
    const refreshed = await refreshBuyerTokens(refresh);
    if (refreshed) {
      refreshedAccess = { token: refreshed.accessToken, expiresIn: refreshed.expiresIn };
      rotatedRefresh = refreshed.refreshToken;
      access = refreshed.accessToken;
      result = await exec(refreshed.accessToken);
    } else {
      access = undefined;
    }
  }

  if (!result) {
    const unauth = NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Sign in required.', status: 401 } },
      { status: 401 },
    );
    clearAllAuthCookies(unauth);
    return unauth;
  }

  const res = NextResponse.json(
    result.body ?? { error: { code: 'UPSTREAM', status: result.status } },
    { status: result.status },
  );
  if (refreshedAccess) {
    setAccessCookie(res, refreshedAccess.token, refreshedAccess.expiresIn);
  }
  if (rotatedRefresh) {
    setSessionCookie(res, rotatedRefresh);
    appendLegacySessionExpiry(res);
  }
  if (result.status === 401 && !rotatedRefresh) {
    clearAllAuthCookies(res);
  }
  return res;
}
