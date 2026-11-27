import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { callAuthApi } from '@/features/auth/api-bridge';
import {
  SESSION_COOKIE,
  clearAccessCookie,
  clearSessionCookie,
} from '@/features/auth/session-cookie';
import { callApiRoot } from '@/features/seller-api/bridge';
import { proxyWithBearer } from '@/features/seller-api/proxy-with-bearer';

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = (await req.json().catch(() => null)) as { pushEndpoint?: unknown } | null;
  if (rawBody && typeof rawBody.pushEndpoint === 'string' && rawBody.pushEndpoint.length > 0) {
    await proxyWithBearer((accessToken) =>
      callApiRoot('/notifications/v1/push/unsubscribe', {
        method: 'POST',
        accessToken,
        body: JSON.stringify({ endpoint: rawBody.pushEndpoint }),
      }),
    ).catch(() => {});
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) {
    await callAuthApi('/logout', { method: 'POST', refreshToken: token });
  }

  const res = new NextResponse(null, { status: 204 });
  clearSessionCookie(res);
  clearAccessCookie(res);
  return res;
}
