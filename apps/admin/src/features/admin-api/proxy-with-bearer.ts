import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { serverEnv } from '@/config/server-env';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  clearAccessCookie,
  clearSessionCookie,
  setAccessCookie,
  setSessionCookie,
} from '@/features/staff-auth/session-cookie';
import { refreshStaffTokens, type AdminApiResult } from './bridge';

/**
 * The Bearer-token dance shared by every BFF route that calls a protected
 * staff endpoint: attach `sn_sat`, and when it's missing or the call comes
 * back `401`, silently refresh it from `sn_srt` (which rotates), retry once,
 * and write the new cookies back. No token ever reaches the browser.
 */
export async function proxyWithBearer(
  call: (accessToken: string) => Promise<AdminApiResult>,
): Promise<NextResponse> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;
  if (!access && !refresh) return unauthorized();

  let result: AdminApiResult | undefined;
  if (access) result = await call(access);

  let refreshedAccess: { token: string; expiresIn: number } | undefined;
  let rotatedRefresh: string | undefined;
  if ((!result || result.status === 401) && refresh) {
    const refreshed = await refreshStaffTokens(refresh);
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

/** Binary pass-through (e.g. PDF packing slips) with the same bearer + refresh cookie dance. */
export async function proxyBinaryWithBearer(
  pathAndQuery: string,
  extraHeaders: Record<string, string> = {},
): Promise<NextResponse> {
  return proxyRawWithBearer(pathAndQuery, extraHeaders, false);
}

/** Stream pass-through (e.g. CSV exports) with the same bearer + refresh cookie dance. */
export async function proxyStreamWithBearer(
  pathAndQuery: string,
  extraHeaders: Record<string, string> = {},
): Promise<NextResponse> {
  return proxyRawWithBearer(pathAndQuery, extraHeaders, true);
}

async function proxyRawWithBearer(
  pathAndQuery: string,
  extraHeaders: Record<string, string>,
  stream: boolean,
): Promise<NextResponse> {
  const jar = await cookies();
  const access = jar.get(ACCESS_COOKIE)?.value;
  const refresh = jar.get(SESSION_COOKIE)?.value;
  if (!access && !refresh) return unauthorized();

  const fetchUpstream = (token: string) =>
    fetch(`${serverEnv.API_BASE_URL}${pathAndQuery}`, {
      method: 'GET',
      headers: { ...extraHeaders, authorization: `Bearer ${token}` },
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
    const refreshed = await refreshStaffTokens(refresh);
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
    headers.set(
      'content-type',
      upstream.headers.get('content-type') ??
        (stream ? 'text/csv; charset=utf-8' : 'application/pdf'),
    );
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) headers.set('content-disposition', disposition);
    headers.set('cache-control', 'no-store');
    const payload = stream ? upstream.body : await upstream.arrayBuffer();
    res = new NextResponse(payload, { status: upstream.status, headers });
  } else {
    const body: unknown = await upstream.json().catch(() => null);
    res = NextResponse.json(body, { status: upstream.status });
  }

  if (refreshedAccess) setAccessCookie(res, refreshedAccess.token, refreshedAccess.expiresIn);
  if (rotatedRefresh) setSessionCookie(res, rotatedRefresh);
  if (upstream.status === 401) clearAccessCookie(res);
  return res;
}

function unauthorized(clearAll = false): NextResponse {
  const res = NextResponse.json({ error: { code: 'UNAUTHENTICATED' } }, { status: 401 });
  if (clearAll) {
    clearAccessCookie(res);
    clearSessionCookie(res);
  }
  return res;
}
