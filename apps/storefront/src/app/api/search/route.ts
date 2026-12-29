import type { NextRequest, NextResponse } from 'next/server';
import { searchQueryRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import {
  makeErrorResponse,
  proxyCatalogSearch,
  requestIdOf,
} from '@/features/catalog/bff/search-proxy';

export { ERROR_BASE } from '@/features/catalog/bff/search-proxy';

/**
 * BFF search route proxying requests to NestJS `GET /catalog/v1/search`.
 * Validates query parameters at the perimeter and returns the RFC-9457 error envelope
 * or standard `{ data, meta }` response envelope.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = request.nextUrl;
  const requestId = requestIdOf(request);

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
  if (query.minRating != null) upstreamQs.set('minRating', String(query.minRating));
  if (query.inStockOnly !== undefined) upstreamQs.set('inStockOnly', String(query.inStockOnly));
  if (query.digitalOnly) upstreamQs.set('digitalOnly', 'true');
  if (query.onSaleOnly) upstreamQs.set('onSaleOnly', 'true');
  if (query.sortBy) upstreamQs.set('sortBy', query.sortBy);
  if (query.page) upstreamQs.set('page', String(query.page));
  if (query.limit) upstreamQs.set('limit', String(query.limit));

  return proxyCatalogSearch(request, {
    path: '/catalog/v1/search',
    query: upstreamQs,
    requestId,
    timeoutMs: serverEnv.SEARCH_BFF_TIMEOUT_MS,
  });
}
