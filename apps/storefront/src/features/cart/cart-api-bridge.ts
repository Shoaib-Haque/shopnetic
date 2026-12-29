import 'server-only';
import { clientIp } from '@shopnetic/http-client';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { CartEnvelope, CartSummaryEnvelope, SavedItemsEnvelope } from '@shopnetic/contracts';
import { isProd, serverEnv } from '@/config/server-env';
import { refreshBuyerTokens } from '@/features/auth/api-bridge';
import {
  ACCESS_COOKIE,
  ANON_COOKIE,
  SESSION_COOKIE,
  appendLegacySessionExpiry,
  clearAllAuthCookies,
  setAccessCookie,
  setAnonCookie,
  setSessionCookie,
} from '@/features/auth/session-cookie';

const BASE = `${serverEnv.API_BASE_URL}/cart/v1`;

const EMPTY_CART_ENVELOPE: CartEnvelope = {
  data: {
    id: null,
    currency: 'USD',
    itemCount: 0,
    sellerCount: 0,
    subtotalMinor: 0,
    updatedAt: null,
    groups: [],
    unavailableItems: [],
    unacknowledgedAlerts: [],
    canCheckout: false,
    appliedSpendTiers: [],
    spendTierNudges: [],
    appliedDeals: [],
    dealNudges: [],
    volumeNudges: [],
  },
};

const EMPTY_SUMMARY_ENVELOPE: CartSummaryEnvelope = {
  data: {
    itemCount: 0,
  },
};

const EMPTY_SAVED_ENVELOPE: SavedItemsEnvelope = {
  data: [],
};

export interface CartApiProxyOptions {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string | null;
  /** When true, creating a guest token on the fly is allowed (e.g. for add-to-cart). */
  createAnonIfMissing?: boolean;
}

export async function proxyCartRequest(
  subpath: string,
  req: Request,
  opts: CartApiProxyOptions,
): Promise<NextResponse> {
  const jar = await cookies();
  let access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;
  let anon = jar.get(ANON_COOKIE)?.value;

  // Normalize subpath so callers passing '/items' or legacy '/cart/items' both resolve relative to /cart/v1
  const normalizedSubpath = subpath.startsWith('/cart/')
    ? subpath.slice(5)
    : subpath === '/cart'
      ? ''
      : subpath;

  // Rule 6: If no auth cookies and no anon cookie, GET endpoints return empty state
  // without creating a cart, database row, or cookie.
  const hasUserSession = Boolean(access || refresh);
  if (!hasUserSession && !anon) {
    if (normalizedSubpath === '' || normalizedSubpath === '/') {
      return NextResponse.json(EMPTY_CART_ENVELOPE, { status: 200 });
    }
    if (normalizedSubpath === '/summary') {
      return NextResponse.json(EMPTY_SUMMARY_ENVELOPE, { status: 200 });
    }
    if (normalizedSubpath === '/saved-items') {
      return NextResponse.json(EMPTY_SAVED_ENVELOPE, { status: 200 });
    }
    // If this is an add mutation and anon token is missing, generate 32 random bytes
    if (opts.createAnonIfMissing) {
      anon = randomBytes(32).toString('hex');
    }
  }

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;
  let newlyCreatedAnon: string | undefined;

  if (opts.createAnonIfMissing && !hasUserSession && anon && !jar.get(ANON_COOKIE)?.value) {
    newlyCreatedAnon = anon;
  }

  // Helper to execute upstream fetch with specified auth credentials
  const executeUpstream = async (
    bearerToken?: string,
  ): Promise<{ status: number; body: unknown }> => {
    const headers: Record<string, string> = {
      accept: 'application/json',
    };
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (bearerToken) {
      headers['authorization'] = `Bearer ${bearerToken}`;
    }
    if (anon) {
      headers['x-anon-token'] = anon;
    }

    const idempotencyKey = opts.idempotencyKey ?? req.headers.get('idempotency-key');
    if (idempotencyKey) {
      headers['idempotency-key'] = idempotencyKey;
    }

    // Dev-only: forward the API's debug delay/fault headers (same as the search proxy).
    if (!isProd) {
      const debugDelay = req.headers.get('x-debug-delay');
      if (debugDelay) headers['x-debug-delay'] = debugDelay;
      const debugFault = req.headers.get('x-debug-fault');
      if (debugFault) headers['x-debug-fault'] = debugFault;
    }

    const ua = req.headers.get('user-agent');
    if (ua) headers['user-agent'] = ua;
    const ip = clientIp(req.headers);
    if (ip) headers['x-forwarded-for'] = ip;

    const init: RequestInit = {
      method: opts.method,
      headers,
      cache: 'no-store',
    };
    if (opts.body !== undefined) {
      init.body = JSON.stringify(opts.body);
    }

    try {
      const res = await fetch(`${BASE}${normalizedSubpath}`, init);
      const text = await res.text();
      let body: unknown = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
      }
      return { status: res.status, body };
    } catch {
      return { status: 502, body: { error: { code: 'INTERNAL' } } };
    }
  };

  let result: { status: number; body: unknown } | undefined;

  // 1. If access token is present, try with it
  if (access) {
    result = await executeUpstream(access);
  }

  // 2. If access token was missing or came back 401, attempt silent refresh if sn_rt exists
  if ((!result || result.status === 401) && refresh) {
    const refreshed = await refreshBuyerTokens(refresh);
    if (refreshed) {
      refreshedAccess = { token: refreshed.accessToken, expiresIn: refreshed.expiresIn };
      rotatedRefresh = refreshed.refreshToken;
      access = refreshed.accessToken;
      result = await executeUpstream(refreshed.accessToken);
    } else {
      // Refresh token is revoked or dead
      access = undefined;
    }
  }

  // 3. If no user session (or user refresh failed) and we have an anon token, try as guest
  if (!result) {
    result = await executeUpstream();
  }

  const res =
    result.status === 204
      ? new NextResponse(null, { status: 204 })
      : NextResponse.json(result.body, { status: result.status });

  // Apply cookie updates
  if (refreshedAccess) {
    setAccessCookie(res, refreshedAccess.token, refreshedAccess.expiresIn);
  }
  if (rotatedRefresh) {
    setSessionCookie(res, rotatedRefresh);
    appendLegacySessionExpiry(res);
  }
  // M1: Only persist sn_anon cookie if the add mutation succeeded (2xx)
  if (newlyCreatedAnon && result.status >= 200 && result.status < 300) {
    setAnonCookie(res, newlyCreatedAnon);
  }
  if (result.status === 401 && hasUserSession && !rotatedRefresh) {
    clearAllAuthCookies(res);
  }

  return res;
}
