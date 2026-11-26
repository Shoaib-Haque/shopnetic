import { NextResponse, type NextRequest } from 'next/server';
import { serverEnv } from '@/config/server-env';

export async function GET(req: NextRequest, context: { params: Promise<{ productId: string }> }) {
  const { productId } = await context.params;
  const qs = req.nextUrl.search;
  try {
    const upstream = await fetch(
      `${serverEnv.API_BASE_URL}/reviews/v1/products/${encodeURIComponent(productId)}/questions${qs}`,
      { cache: 'no-store' },
    );
    const body = await upstream.json();
    return NextResponse.json(body, { status: upstream.status });
  } catch {
    return NextResponse.json(
      { error: { code: 'UPSTREAM_ERROR', status: 502, message: 'Failed to load questions' } },
      { status: 502 },
    );
  }
}
