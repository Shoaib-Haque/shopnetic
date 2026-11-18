import type { NextRequest, NextResponse } from 'next/server';
import { searchSuggestRequestSchema } from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import {
  makeErrorResponse,
  proxyCatalogSearch,
  requestIdOf,
} from '@/features/catalog/bff/search-proxy';

/**
 * BFF for header autocomplete → `GET /catalog/v1/search/suggest` (plan/11).
 * Validates at the perimeter (400 INVALID_QUERY, no raw Zod issues), short
 * upstream timeout so a slow engine never hangs the panel, and relays the
 * API's public Cache-Control (the response is not per-user).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = requestIdOf(request);
  const sp = request.nextUrl.searchParams;
  const parsed = searchSuggestRequestSchema.safeParse({
    q: sp.get('q') ?? undefined,
    categoryPath: sp.get('categoryPath') || undefined,
    locale: sp.get('locale') ?? undefined,
  });
  if (!parsed.success) {
    return makeErrorResponse(400, 'INVALID_QUERY', 'Invalid suggest query parameters', requestId);
  }

  const query = new URLSearchParams({ q: parsed.data.q, locale: parsed.data.locale });
  if (parsed.data.categoryPath) query.set('categoryPath', parsed.data.categoryPath);

  return proxyCatalogSearch(request, {
    path: '/catalog/v1/search/suggest',
    query,
    requestId,
    timeoutMs: serverEnv.SEARCH_SUGGEST_TIMEOUT_MS,
    forwardCacheControl: true,
  });
}
