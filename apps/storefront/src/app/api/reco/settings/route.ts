import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { recoSettingsSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { ACCESS_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';
import { proxyBuyerApiRequest } from '@/features/checkout/checkout-api-bridge';
import {
  VISITOR_COOKIE,
  VISITOR_HEADER,
  newVisitorToken,
  readVisitorToken,
  setVisitorCookie,
} from '@/features/reco/visitor-cookie';

const BASE = `${serverEnv.API_BASE_URL}/reco/v1`;
const NO_STORE = { 'Cache-Control': 'no-store' };

async function signedIn(): Promise<boolean> {
  const jar = await cookies();
  return Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(SESSION_COOKIE)?.value);
}

function upstreamError(status: number): NextResponse {
  return NextResponse.json(
    { error: { code: 'INTERNAL', status, message: 'Upstream gateway error' } },
    { status, headers: NO_STORE },
  );
}

async function guest(method: 'GET' | 'PUT', token: string, body?: unknown): Promise<NextResponse> {
  try {
    const res = await fetch(`${BASE}/visitor/settings`, {
      method,
      headers: {
        accept: 'application/json',
        [VISITOR_HEADER]: token,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
    });
    const json: unknown = await res.json().catch(() => null);
    return NextResponse.json(json, { status: res.status, headers: NO_STORE });
  } catch {
    return upstreamError(502);
  }
}

/**
 * plan/52 RC-P4: the "Personalised suggestions" switch. A signed-in buyer's lives on the account;
 * a guest's on this browser's visitor row (the cookie is made when a guest turns it off).
 */
export async function GET(req: Request): Promise<NextResponse> {
  if (await signedIn()) {
    return proxyBuyerApiRequest(`${BASE}/me/settings`, req, { method: 'GET' });
  }
  const token = readVisitorToken((await cookies()).get(VISITOR_COOKIE)?.value);
  if (!token) return NextResponse.json({ data: { personalised: true } }, { headers: NO_STORE });
  return guest('GET', token);
}

export async function PUT(req: Request): Promise<NextResponse> {
  const parsed = recoSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', status: 422, message: 'Invalid settings' } },
      { status: 422, headers: NO_STORE },
    );
  }
  if (await signedIn()) {
    return proxyBuyerApiRequest(`${BASE}/me/settings`, req, { method: 'PUT', body: parsed.data });
  }
  const existing = readVisitorToken((await cookies()).get(VISITOR_COOKIE)?.value);
  const token = existing ?? newVisitorToken();
  const res = await guest('PUT', token, parsed.data);
  if (!existing && res.ok) setVisitorCookie(res, token);
  return res;
}
