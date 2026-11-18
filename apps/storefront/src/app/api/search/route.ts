import { NextRequest, NextResponse } from 'next/server';
import { searchQueryRequestSchema } from '@shopnetic/contracts';
import { isProd, serverEnv } from '@/config/server-env';

export const ERROR_BASE = 'https://errors.shopnetic.com/';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeErrorResponse(
  status: number,
  code: string,
  title: string,
  requestId: string,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        type: `${ERROR_BASE}${code.toLowerCase()}`,
        title,
        status,
        code,
        requestId,
      },
    },
    {
      status,
      headers: {
        'x-request-id': requestId,
      },
    },
  );
}

/**
 * BFF search route proxying requests to NestJS `GET /catalog/v1/search`.
 * Validates query parameters at the perimeter and returns the RFC-9457 error envelope
 * or standard `{ data, meta }` response envelope.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  const requestId =
    request.headers.get('x-request-id') ??
    request.headers.get('x-correlation-id') ??
    `req_${crypto.randomUUID()}`;

  const rawParams: Record<string, unknown> = {};
  for (const [key, val] of searchParams.entries()) {
    if (key === 'brandIds' || key === 'brandSlugs') {
      const cur = rawParams[key];
      const existing = Array.isArray(cur) ? cur : [];
      existing.push(val);
      rawParams[key] = existing;
    } else if (key === 'brand') {
      // Map storefront URL '?brand=' to 'brandSlugs'
      const cur = rawParams.brandSlugs;
      const existing = Array.isArray(cur) ? cur : [];
      existing.push(val);
      rawParams.brandSlugs = existing;
    } else {
      rawParams[key] = val;
    }
  }

  const parsed = searchQueryRequestSchema.safeParse(rawParams);
  if (!parsed.success) {
    return makeErrorResponse(400, 'INVALID_QUERY', 'Invalid search query parameters', requestId);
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
    'x-request-id': requestId,
  };

  // Forward correlation header
  const correlationId = request.headers.get('x-correlation-id');
  if (correlationId) headers['x-correlation-id'] = correlationId;

  // Forward dev debug headers only outside production
  if (!isProd) {
    const debugDelay = request.headers.get('x-debug-delay');
    if (debugDelay) headers['x-debug-delay'] = debugDelay;
    const debugFault = request.headers.get('x-debug-fault');
    if (debugFault) headers['x-debug-fault'] = debugFault;
  }

  try {
    const upstreamRes = await fetch(
      `${serverEnv.API_BASE_URL}/catalog/v1/search?${upstreamQs.toString()}`,
      {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(serverEnv.SEARCH_BFF_TIMEOUT_MS),
      },
    );

    const data: unknown = await upstreamRes.json();
    const bodyRequestId =
      isRecord(data) && isRecord(data['error']) && typeof data['error']['requestId'] === 'string'
        ? data['error']['requestId']
        : undefined;
    const resHeaders: Record<string, string> = {
      'x-request-id': bodyRequestId ?? upstreamRes.headers.get('x-request-id') ?? requestId,
    };
    return NextResponse.json(data, {
      status: upstreamRes.status,
      headers: resHeaders,
    });
  } catch (err: unknown) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');

    if (isTimeout) {
      return makeErrorResponse(
        504,
        'UPSTREAM_TIMEOUT',
        'Upstream search service timed out',
        requestId,
      );
    }

    return makeErrorResponse(
      503,
      'SEARCH_UNAVAILABLE',
      'Catalog search is temporarily unavailable',
      requestId,
    );
  }
}
