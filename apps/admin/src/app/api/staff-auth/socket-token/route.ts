import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { callStaffApi } from '@/features/staff-auth/api-bridge';
import {
  ACCESS_COOKIE,
  SESSION_COOKIE,
  setAccessCookie,
} from '@/features/staff-auth/session-cookie';
import { readTokens } from '@/features/staff-auth/tokens';

/** Returns the current staff access token + realtime gateway URL for `/admin` Socket.IO auth. */
export async function GET(): Promise<NextResponse> {
  const store = await cookies();
  let accessToken = store.get(ACCESS_COOKIE)?.value ?? null;
  const refreshToken = store.get(SESSION_COOKIE)?.value ?? null;

  const realtimeUrl = process.env['NEXT_PUBLIC_REALTIME_URL'] ?? 'http://localhost:4001';

  if (accessToken) {
    return NextResponse.json({ data: { token: accessToken, realtimeUrl } });
  }
  if (!refreshToken) {
    return NextResponse.json(
      { error: { code: 'UNAUTHENTICATED', message: 'Not signed in' } },
      { status: 401 },
    );
  }

  const refreshed = await callStaffApi('/auth/refresh', { method: 'POST', refreshToken });
  if (refreshed.status !== 200) {
    return NextResponse.json(
      { error: { code: 'UNAUTHENTICATED', message: 'Session expired' } },
      { status: 401 },
    );
  }

  const tokens = readTokens(refreshed.body);
  accessToken = tokens?.accessToken ?? null;
  if (!accessToken) {
    return NextResponse.json(
      { error: { code: 'UNAUTHENTICATED', message: 'No access token' } },
      { status: 401 },
    );
  }

  const res = NextResponse.json({ data: { token: accessToken, realtimeUrl } });
  setAccessCookie(res, accessToken, tokens?.expiresIn);
  return res;
}
