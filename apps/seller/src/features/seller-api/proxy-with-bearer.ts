import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  realtimeTicketSchema,
  sellerWithShopSchema,
  type SellerWithShop,
  type SessionUser,
} from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  clearAccessCookie,
  clearSessionCookie,
  setAccessCookie,
  setSessionCookie,
} from '@/features/auth/session-cookie';
import { refreshSellerTokens } from '@/features/auth/api-bridge';
import { getCurrentActor } from '@/features/auth/current-actor';
import { callApiRoot, callSellerApi, type SellerApiResult } from './bridge';

const ticketEnvelopeSchema = z.object({ data: realtimeTicketSchema }).passthrough();

const sellerWithShopEnvelopeSchema = z.object({
  data: sellerWithShopSchema,
});

export async function proxyWithBearer(
  call: (accessToken: string) => Promise<SellerApiResult>,
): Promise<NextResponse> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;
  if (!access && !refresh) return unauthorized();

  let result: SellerApiResult | undefined;
  if (access) result = await call(access);

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;
  if ((!result || result.status === 401) && refresh) {
    const refreshed = await refreshSellerTokens(refresh);
    if (!refreshed) return unauthorized(true);
    refreshedAccess = { token: refreshed.accessToken, expiresIn: refreshed.expiresIn };
    rotatedRefresh = refreshed.refreshToken;
    result = await call(refreshed.accessToken);
  }
  if (!result) return unauthorized();

  const res =
    result.status === 204
      ? new NextResponse(null, { status: 204 })
      : NextResponse.json(result.body ?? null, { status: result.status });

  if (refreshedAccess) setAccessCookie(res, refreshedAccess.token, refreshedAccess.expiresIn);
  if (rotatedRefresh) setSessionCookie(res, rotatedRefresh);
  if (result.status === 401) clearAccessCookie(res);
  return res;
}

/** Binary pass-through (e.g. PDF packing slips) with the same bearer + refresh cookie flow. */
export async function proxyBinaryWithBearer(pathAndQuery: string): Promise<NextResponse> {
  return proxyRawWithBearer(pathAndQuery, false);
}

/** Streaming pass-through (e.g. CSV report exports) with the same bearer + refresh cookie flow. */
export async function proxyStreamWithBearer(pathAndQuery: string): Promise<NextResponse> {
  return proxyRawWithBearer(pathAndQuery, true);
}

async function proxyRawWithBearer(pathAndQuery: string, stream: boolean): Promise<NextResponse> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;
  if (!access && !refresh) return unauthorized();

  const fetchUpstream = (token: string) =>
    fetch(`${serverEnv.API_BASE_URL}${pathAndQuery}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    });

  let upstream: Response | null = null;
  try {
    if (access) upstream = await fetchUpstream(access);
  } catch {
    return NextResponse.json({ error: { code: 'INTERNAL' } }, { status: 502 });
  }

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;
  if ((!upstream || upstream.status === 401) && refresh) {
    const refreshed = await refreshSellerTokens(refresh);
    if (!refreshed) return unauthorized(true);
    refreshedAccess = { token: refreshed.accessToken, expiresIn: refreshed.expiresIn };
    rotatedRefresh = refreshed.refreshToken;
    try {
      upstream = await fetchUpstream(refreshed.accessToken);
    } catch {
      return NextResponse.json({ error: { code: 'INTERNAL' } }, { status: 502 });
    }
  }
  if (!upstream) return unauthorized();

  let res: NextResponse;
  if (upstream.ok) {
    const headers = new Headers();
    headers.set('content-type', upstream.headers.get('content-type') ?? 'application/pdf');
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) headers.set('content-disposition', disposition);
    headers.set('cache-control', 'no-store');
    res = new NextResponse(stream ? upstream.body : await upstream.arrayBuffer(), {
      status: upstream.status,
      headers,
    });
  } else {
    const body: unknown = await upstream.json().catch(() => null);
    res = NextResponse.json(body, { status: upstream.status });
  }

  if (refreshedAccess) setAccessCookie(res, refreshedAccess.token, refreshedAccess.expiresIn);
  if (rotatedRefresh) setSessionCookie(res, rotatedRefresh);
  if (upstream.status === 401) clearAccessCookie(res);
  return res;
}

/**
 * Socket ticket for the seller bell (plan/15 section 3). The browser gets a 60 s `realtime` ticket,
 * never the access token.
 */
export function getSellerSocketTicket(): Promise<NextResponse> {
  return proxyWithBearer(async (accessToken) =>
    withRealtimeUrl(
      await callApiRoot('/realtime/v1/ticket', {
        method: 'POST',
        accessToken,
        body: JSON.stringify({ namespace: 'seller' }),
        contentType: 'application/json',
      }),
    ),
  );
}

function withRealtimeUrl(result: SellerApiResult): SellerApiResult {
  const parsed = ticketEnvelopeSchema.safeParse(result.body);
  if (result.status !== 200 || !parsed.success) return result;
  return {
    status: 200,
    body: { ...parsed.data, data: { ...parsed.data.data, realtimeUrl: serverEnv.REALTIME_URL } },
  };
}

function unauthorized(clearAll = false): NextResponse {
  const res = NextResponse.json({ error: { code: 'UNAUTHENTICATED' } }, { status: 401 });
  if (clearAll) {
    clearAccessCookie(res);
    clearSessionCookie(res);
  }
  return res;
}

export interface SellerSessionInfo {
  actor: SessionUser | null;
  seller: SellerWithShop | null;
}

/**
 * Server-only helper to inspect current user and seller profile in React Server Components.
 */
export async function getSellerSession(): Promise<SellerSessionInfo> {
  const actor = await getCurrentActor();
  if (!actor) return { actor: null, seller: null };

  const jar = await cookies();
  let access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;

  if (!access && refresh) {
    const refreshed = await refreshSellerTokens(refresh);
    if (refreshed) access = refreshed.accessToken;
  }
  if (!access) return { actor, seller: null };

  let res = await callSellerApi('/me', { method: 'GET', accessToken: access });
  if (res.status === 401 && refresh) {
    const refreshed = await refreshSellerTokens(refresh);
    if (refreshed) {
      access = refreshed.accessToken;
      res = await callSellerApi('/me', { method: 'GET', accessToken: access });
    }
  }

  if (res.status === 200 && res.body) {
    const parsed = sellerWithShopEnvelopeSchema.safeParse(res.body);
    return { actor, seller: parsed.success ? parsed.data.data : null };
  }

  return { actor, seller: null };
}
