import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { isProd, serverEnv } from '@/config/server-env';

/** RFC-9457 `type` base shared with the API's error envelope. */
export const ERROR_BASE = 'https://errors.shopnetic.com/';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The inbound request id (or correlation id), else a fresh `req_<uuid>`. */
export function requestIdOf(request: NextRequest): string {
  return (
    request.headers.get('x-request-id') ??
    request.headers.get('x-correlation-id') ??
    `req_${crypto.randomUUID()}`
  );
}

/** BFF-originated error in the API's envelope shape; header and body carry the same id. */
export function makeErrorResponse(
  status: number,
  code: string,
  title: string,
  requestId: string,
): NextResponse {
  return NextResponse.json(
    { error: { type: `${ERROR_BASE}${code.toLowerCase()}`, title, status, code, requestId } },
    { status, headers: { 'x-request-id': requestId } },
  );
}

interface ProxyOptions {
  /** Upstream path under API_BASE_URL, e.g. `/catalog/v1/search`. */
  path: string;
  query: URLSearchParams;
  requestId: string;
  timeoutMs: number;
  /** Pass the upstream `Cache-Control` through (public, non-user responses only). */
  forwardCacheControl?: boolean;
}

/**
 * GET a public catalog search endpoint and relay its envelope. Upstream
 * errors are forwarded as-is (x-request-id taken from the body so header and
 * body match); timeouts map to 504 UPSTREAM_TIMEOUT, unreachable to 503
 * SEARCH_UNAVAILABLE. Dev debug headers are forwarded only outside production.
 */
export async function proxyCatalogSearch(
  request: NextRequest,
  { path, query, requestId, timeoutMs, forwardCacheControl = false }: ProxyOptions,
): Promise<NextResponse> {
  const headers: Record<string, string> = { Accept: 'application/json', 'x-request-id': requestId };
  const correlationId = request.headers.get('x-correlation-id');
  if (correlationId) headers['x-correlation-id'] = correlationId;
  if (!isProd) {
    const debugDelay = request.headers.get('x-debug-delay');
    if (debugDelay) headers['x-debug-delay'] = debugDelay;
    const debugFault = request.headers.get('x-debug-fault');
    if (debugFault) headers['x-debug-fault'] = debugFault;
  }

  try {
    const upstreamRes = await fetch(`${serverEnv.API_BASE_URL}${path}?${query.toString()}`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const data: unknown = await upstreamRes.json();
    const bodyRequestId =
      isRecord(data) && isRecord(data['error']) && typeof data['error']['requestId'] === 'string'
        ? data['error']['requestId']
        : undefined;
    const resHeaders: Record<string, string> = {
      'x-request-id': bodyRequestId ?? upstreamRes.headers.get('x-request-id') ?? requestId,
    };
    const cacheControl = upstreamRes.headers.get('cache-control');
    if (forwardCacheControl && upstreamRes.ok && cacheControl) {
      resHeaders['cache-control'] = cacheControl;
    }
    return NextResponse.json(data, { status: upstreamRes.status, headers: resHeaders });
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
