import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { callAuthApi } from '@/features/auth/api-bridge';
import { SESSION_COOKIE, clearAllAuthCookies } from '@/features/auth/session-cookie';
import { proxyNotificationsRequest } from '@/features/checkout/checkout-api-bridge';

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = (await req.json().catch(() => null)) as { pushEndpoint?: unknown } | null;
  if (rawBody && typeof rawBody.pushEndpoint === 'string' && rawBody.pushEndpoint.length > 0) {
    await proxyNotificationsRequest('/push/unsubscribe', req, {
      method: 'POST',
      body: { endpoint: rawBody.pushEndpoint },
    }).catch(() => {});
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await callAuthApi('/logout', { method: 'POST', refreshToken: token });

  const res = NextResponse.json({ data: { ok: true } });
  clearAllAuthCookies(res);
  return res;
}
