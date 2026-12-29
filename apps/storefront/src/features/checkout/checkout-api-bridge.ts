import 'server-only';
import { clientIp } from '@shopnetic/http-client';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { realtimeTicketSchema } from '@shopnetic/contracts';
import { isProd, serverEnv } from '@/config/server-env';
import { refreshBuyerTokens } from '@/features/auth/api-bridge';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  appendLegacySessionExpiry,
  clearAllAuthCookies,
  setAccessCookie,
  setSessionCookie,
} from '@/features/auth/session-cookie';

const ticketEnvelopeSchema = z.object({ data: realtimeTicketSchema }).passthrough();

export interface BuyerApiProxyOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string | null;
}

export async function proxyBuyerApiRequest(
  targetUrl: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const jar = await cookies();
  let access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;

  if (!access && !refresh) {
    return NextResponse.json(
      {
        error: {
          code: 'UNAUTHORIZED',
          status: 401,
          message: 'Authentication required',
          requestId: crypto.randomUUID(),
        },
      },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;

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

    const idempotencyKey = opts.idempotencyKey ?? req.headers.get('idempotency-key');
    if (idempotencyKey) {
      headers['idempotency-key'] = idempotencyKey;
    }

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
      const res = await fetch(targetUrl, init);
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
      return {
        status: 502,
        body: { error: { code: 'INTERNAL', status: 502, message: 'Upstream gateway error' } },
      };
    }
  };

  let result: { status: number; body: unknown } | undefined;

  if (access) {
    result = await executeUpstream(access);
  }

  if ((!result || result.status === 401) && refresh) {
    const refreshed = await refreshBuyerTokens(refresh);
    if (refreshed) {
      refreshedAccess = { token: refreshed.accessToken, expiresIn: refreshed.expiresIn };
      rotatedRefresh = refreshed.refreshToken;
      access = refreshed.accessToken;
      result = await executeUpstream(refreshed.accessToken);
    } else {
      access = undefined;
    }
  }

  if (!result) {
    result = {
      status: 401,
      body: {
        error: {
          code: 'UNAUTHORIZED',
          status: 401,
          message: 'Authentication session expired',
          requestId: crypto.randomUUID(),
        },
      },
    };
  }

  const res =
    result.status === 204
      ? new NextResponse(null, { status: 204 })
      : NextResponse.json(result.body, { status: result.status });

  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');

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

export function proxyAddressRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/identity/v1/me/addresses${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyCheckoutRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/checkout/v1/sessions${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyOrdersRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/orders/v1/me/orders${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyReturnsRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/orders/v1${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyPointsRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/promotions/v1/me/points${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

/** plan/50 SH-T11. */
export function proxyDeliveryEstimateRequest(req: Request): Promise<NextResponse> {
  return proxyBuyerApiRequest(`${serverEnv.API_BASE_URL}/shipping/v1/me/delivery-estimate`, req, {
    method: 'GET',
  });
}

export function proxyCampaignReminderRequest(
  slug: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/promotions/v1/me/campaign-reminders/${encodeURIComponent(slug)}`;
  return proxyBuyerApiRequest(url, req, opts);
}

/** plan/47 RT4: the buyer's wallet. */
export function proxyWalletRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/payment/v1/me/wallet${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

/** plan/51 DG3: the buyer's digital items, download links and keys. */
export function proxyDigitalRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/digital/v1/me/items${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyNotificationsRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/notifications/v1${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyReviewsRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/reviews/v1${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

export function proxyMessagingRequest(
  subpath: string,
  req: Request,
  opts: BuyerApiProxyOptions,
): Promise<NextResponse> {
  const url = `${serverEnv.API_BASE_URL}/messaging/v1${subpath}`;
  return proxyBuyerApiRequest(url, req, opts);
}

/**
 * Socket ticket for the buyer bell (plan/15 section 3): a 60 s `realtime` ticket for `/buyer`.
 * The access token stays in its HttpOnly cookie.
 */
export async function getBuyerSocketTicket(req: Request): Promise<NextResponse> {
  const res = await proxyBuyerApiRequest(`${serverEnv.API_BASE_URL}/realtime/v1/ticket`, req, {
    method: 'POST',
    body: { namespace: 'buyer' },
  });
  if (res.status !== 200) return res;
  const parsed = ticketEnvelopeSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'INTERNAL', status: 502 } }, { status: 502 });
  }
  const out = NextResponse.json(
    { ...parsed.data, data: { ...parsed.data.data, realtimeUrl: serverEnv.REALTIME_URL } },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
  // Keep the cookies a token refresh may have set on the way.
  for (const cookie of res.headers.getSetCookie()) out.headers.append('set-cookie', cookie);
  return out;
}
