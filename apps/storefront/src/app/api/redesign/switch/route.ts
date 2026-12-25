import { NextRequest, NextResponse } from 'next/server';
import { isProd } from '@/config/server-env';
import { REDESIGN_COOKIE } from '@/features/redesign/switch';

/**
 * Dev/review toggle for the "aisles" storefront redesign switch (plan/54 SR-P8).
 * Disabled in production.
 */
export async function POST(req: NextRequest) {
  if (isProd) {
    return NextResponse.json(
      { error: { code: 'NOT_FOUND', message: 'Not found', status: 404 } },
      { status: 404 },
    );
  }
  const body = (await req.json().catch(() => ({}))) as { enabled?: boolean };
  const enabled = body.enabled === true;
  const res = NextResponse.json({ data: { enabled } });
  res.cookies.set(REDESIGN_COOKIE, enabled ? '1' : '0', {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
