import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { loginRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { callAuthApi } from '@/features/auth/api-bridge';
import {
  ANON_COOKIE,
  appendLegacySessionExpiry,
  applyAuthCookies,
  clearAnonCookie,
} from '@/features/auth/session-cookie';
import { readTokens } from '@/features/auth/tokens';
import { VISITOR_COOKIE } from '@/features/reco/visitor-cookie';
import { linkVisitorAfterSignIn } from '@/features/reco/visitor-link';

export async function POST(req: Request): Promise<NextResponse> {
  const parsed = loginRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR' } }, { status: 422 });
  }

  const result = await callAuthApi('/login', {
    method: 'POST',
    json: parsed.data,
    forwardHeaders: req.headers,
  });

  // The access token stays server-side; the browser only gets the user + a
  // storefront-scoped refresh cookie + access token cookie.
  if (result.status === 200 && result.refreshToken) {
    const user = (result.body as { data?: { user?: unknown } } | null)?.data?.user ?? null;
    const res = NextResponse.json({ data: { user } }, { status: 200 });
    applyAuthCookies(res, result.refreshToken, result.body);

    // Best-effort cart merge if sn_anon cookie is present
    const jar = await cookies();
    const anonToken = jar.get(ANON_COOKIE)?.value;
    const tokens = readTokens(result.body);
    if (anonToken && tokens?.accessToken) {
      try {
        const mergeRes = await fetch(`${serverEnv.API_BASE_URL}/cart/v1/merge`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${tokens.accessToken}`,
            'x-anon-token': anonToken,
          },
          signal: AbortSignal.timeout(3000),
        });
        if (mergeRes.ok) {
          clearAnonCookie(res);
          appendLegacySessionExpiry(res);
        }
      } catch {
        // Best-effort: merge error/timeout never fails login; sn_anon stays for retry
      }
    }
    if (tokens?.accessToken) {
      await linkVisitorAfterSignIn(res, jar.get(VISITOR_COOKIE)?.value, tokens.accessToken);
    }

    return res;
  }

  return NextResponse.json(result.body, { status: result.status });
}
