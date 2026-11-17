import { NextRequest, NextResponse } from 'next/server';
import { searchQueryRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';

/**
 * BFF search route proxying requests to NestJS `GET /catalog/v1/search`.
 * Validates query parameters at the perimeter and returns the RFC-9457 error envelope
 * or standard `{ data, meta }` response envelope.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;

  const rawParams: Record<string, unknown> = {};
  for (const [key, val] of searchParams.entries()) {
    if (key === 'brandIds' || key === 'brandSlugs') {
      const existing = (rawParams[key] as string[] | undefined) ?? [];
      existing.push(val);
      rawParams[key] = existing;
    } else if (key === 'brand') {
      // Map storefront URL '?brand=' to 'brandSlugs'
      const existing = (rawParams.brandSlugs as string[] | undefined) ?? [];
      existing.push(val);
      rawParams.brandSlugs = existing;
    } else {
      rawParams[key] = val;
    }
  }

  const parsed = searchQueryRequestSchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: 'INVALID_QUERY',
          message: 'Invalid search query parameters',
          status: 400,
          issues: parsed.error.issues,
        },
      },
      { status: 400 },
    );
  }

  const query = parsed.data;
  const upstreamQs = new URLSearchParams();
  if (query.q) upstreamQs.set('q', query.q);
  if (query.categoryId) upstreamQs.set('categoryId', query.categoryId);
  if (query.categoryPath) upstreamQs.set('categoryPath', query.categoryPath);
  if (query.sellerSlug) upstreamQs.set('sellerSlug', query.sellerSlug);
  for (const id of query.brandIds ?? []) upstreamQs.append('brandIds', id);
  for (const slug of query.brandSlugs ?? []) upstreamQs.append('brandSlugs', slug);
  if (query.minPrice != null) upstreamQs.set('minPrice', String(query.minPrice));
  if (query.maxPrice != null) upstreamQs.set('maxPrice', String(query.maxPrice));
  if (query.inStockOnly !== undefined) upstreamQs.set('inStockOnly', String(query.inStockOnly));
  if (query.sortBy) upstreamQs.set('sortBy', query.sortBy);
  if (query.page) upstreamQs.set('page', String(query.page));
  if (query.limit) upstreamQs.set('limit', String(query.limit));

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  // Forward dev debug and correlation headers
  const debugDelay = request.headers.get('x-debug-delay');
  if (debugDelay) headers['x-debug-delay'] = debugDelay;
  const debugFault = request.headers.get('x-debug-fault');
  if (debugFault) headers['x-debug-fault'] = debugFault;
  const correlationId = request.headers.get('x-correlation-id');
  if (correlationId) headers['x-correlation-id'] = correlationId;

  try {
    const upstreamRes = await fetch(
      `${serverEnv.API_BASE_URL}/catalog/v1/search?${upstreamQs.toString()}`,
      {
        headers,
        cache: 'no-store',
      },
    );

    const data = await upstreamRes.json();
    return NextResponse.json(data, { status: upstreamRes.status });
  } catch {
    return NextResponse.json(
      {
        error: {
          code: 'SEARCH_UNAVAILABLE',
          message: 'Catalog search is temporarily unavailable',
          status: 503,
        },
      },
      { status: 503 },
    );
  }
}
