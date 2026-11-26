import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/config/server-env';
import { ACCESS_COOKIE, SESSION_COOKIE } from '@/features/auth/session-cookie';
import { proxyReviewsRequest } from '@/features/checkout/checkout-api-bridge';

export async function GET(req: NextRequest, context: { params: Promise<{ productId: string }> }) {
  const { productId } = await context.params;
  const qs = req.nextUrl.search;
  const jar = await cookies();
  const hasAuth = Boolean(jar.get(ACCESS_COOKIE)?.value || jar.get(SESSION_COOKIE)?.value);

  if (hasAuth) {
    return proxyReviewsRequest(`/products/${encodeURIComponent(productId)}${qs}`, req, {
      method: 'GET',
    });
  }

  try {
    const upstream = await fetch(
      `${serverEnv.API_BASE_URL}/reviews/v1/products/${encodeURIComponent(productId)}${qs}`,
      { cache: 'no-store' },
    );
    const body = await upstream.json();
    return NextResponse.json(body, { status: upstream.status });
  } catch {
    return NextResponse.json(
      { error: { code: 'UPSTREAM_ERROR', status: 502, message: 'Failed to load reviews' } },
      { status: 502 },
    );
  }
}
