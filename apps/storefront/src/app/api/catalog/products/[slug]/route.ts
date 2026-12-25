import { NextRequest, NextResponse } from 'next/server';
import { serverEnv } from '@/config/server-env';

/** Public product detail proxy for the Quick-Pick sheet (plan/54 SR-P17, SR-T16). */
export async function GET(_req: NextRequest, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,180}$/i.test(slug)) {
    return NextResponse.json(
      { error: { code: 'INVALID_SLUG', message: 'Invalid product slug.', status: 400 } },
      { status: 400 },
    );
  }
  try {
    const upstream = await fetch(
      `${serverEnv.API_BASE_URL}/catalog/v1/products/${encodeURIComponent(slug)}`,
      { cache: 'no-store' },
    );
    const body: unknown = await upstream.json().catch(() => null);
    return NextResponse.json(body ?? { error: { code: 'UPSTREAM', status: upstream.status } }, {
      status: upstream.status,
    });
  } catch {
    return NextResponse.json(
      { error: { code: 'UNAVAILABLE', message: 'Product unavailable right now.', status: 503 } },
      { status: 503 },
    );
  }
}
