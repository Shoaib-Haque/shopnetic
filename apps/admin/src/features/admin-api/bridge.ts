import 'server-only';
import { createHash } from 'node:crypto';
import { serverEnv } from '@/config/server-env';
import { parseStaffSetCookie } from '@/features/staff-auth/parse-set-cookie';
import { readTokens } from '@/features/staff-auth/tokens';

const ADMIN_BASE = `${serverEnv.API_BASE_URL}/admin/v1`;
const DELIVERY_BASE = `${serverEnv.API_BASE_URL}/delivery/v1`;
const IDENTITY_BASE = `${serverEnv.API_BASE_URL}/identity/v1`;
const IDENTITY_STAFF_BASE = `${serverEnv.API_BASE_URL}/identity/v1/staff`;
const REFRESH_URL = `${serverEnv.API_BASE_URL}/identity/v1/staff/auth/token/refresh`;

export interface AdminApiResult {
  status: number;
  body: unknown;
}

/**
 * Extracts x-debug-* and x-correlation-id headers from incoming request headers
 * to safely forward them upstream through the BFF.
 */
export function extractForwardHeaders(headers: Headers): Record<string, string> {
  const extraHeaders: Record<string, string> = {};
  for (const [key, value] of headers.entries()) {
    if (key.startsWith('x-debug-') || key === 'x-correlation-id') {
      extraHeaders[key] = value;
    }
  }
  return extraHeaders;
}

interface CallOptions {
  method: string;
  accessToken: string;
  body?: string;
  contentType?: string | null;
  extraHeaders?: Record<string, string>;
}

/** Server-only call to a protected `/admin/v1/*` endpoint with a Bearer token. */
export function callAdminApi(pathAndQuery: string, opts: CallOptions): Promise<AdminApiResult> {
  return callWithBearer(ADMIN_BASE, pathAndQuery, opts);
}

/** Server-only call to `/delivery/v1/*` (delivery staff, plan/42 section 7). */
export function callDeliveryApi(pathAndQuery: string, opts: CallOptions): Promise<AdminApiResult> {
  return callWithBearer(DELIVERY_BASE, pathAndQuery, opts);
}

/**
 * Server-only call to a protected `/identity/v1/staff/*` endpoint with a
 * Bearer token — same shape as `callAdminApi`, different base, for the staff
 * endpoints that live in the identity module rather than `admin/v1` (e.g.
 * sending an invite).
 */
export function callIdentityStaffApi(
  pathAndQuery: string,
  opts: CallOptions,
): Promise<AdminApiResult> {
  return callWithBearer(IDENTITY_STAFF_BASE, pathAndQuery, opts);
}

/**
 * Server-only call to a protected `/identity/v1/*` endpoint that isn't under
 * `/staff` (e.g. `audit-events`, which any staff role with `auditlog:read`
 * can reach, not just `staff:manage`).
 */
export function callIdentityApi(pathAndQuery: string, opts: CallOptions): Promise<AdminApiResult> {
  return callWithBearer(IDENTITY_BASE, pathAndQuery, opts);
}

async function callWithBearer(
  base: string,
  pathAndQuery: string,
  opts: CallOptions,
): Promise<AdminApiResult> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    authorization: `Bearer ${opts.accessToken}`,
  };
  if (opts.body !== undefined && opts.contentType) headers['content-type'] = opts.contentType;
  if (opts.extraHeaders) {
    for (const [k, v] of Object.entries(opts.extraHeaders)) {
      headers[k] = v;
    }
  }

  const init: RequestInit = { method: opts.method, headers, cache: 'no-store' };
  if (opts.body !== undefined) init.body = opts.body;

  let res: Response;
  try {
    res = await fetch(`${base}${pathAndQuery}`, init);
  } catch {
    return { status: 502, body: { error: { code: 'INTERNAL' } } };
  }
  const text = await res.text();
  return { status: res.status, body: text ? safeJson(text) : null };
}

export interface RefreshedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken?: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Per-process single-flight in-flight refreshes keyed by token hash.
 * Multiple concurrent BFF proxy calls (e.g. initial mount firing category list + target highlight)
 * share the single in-flight refresh promise instead of racing duplicate rotation requests to the API.
 * The promise is deleted immediately once settled.
 */
const inFlightStaffRefreshes = new Map<string, Promise<RefreshedTokens | null>>();

/**
 * Exchange the staff refresh cookie for a fresh access token. This **rotates**
 * `sn_srt` (identity API reuse-detection), so the caller must persist the
 * returned `refreshToken`. Returns `null` when the session is no longer valid.
 */
export async function refreshStaffTokens(refreshToken: string): Promise<RefreshedTokens | null> {
  const key = hashToken(refreshToken);
  const existing = inFlightStaffRefreshes.get(key);
  if (existing) return existing;

  const promise = (async () => {
    let res: Response;
    try {
      res = await fetch(REFRESH_URL, {
        method: 'POST',
        headers: { accept: 'application/json', cookie: `sn_srt=${refreshToken}` },
        cache: 'no-store',
      });
    } catch {
      return null;
    }
    if (res.status !== 200) return null;

    const tokens = readTokens(safeJson(await res.text()));
    if (!tokens) return null;
    const rotated = parseStaffSetCookie(res.headers.getSetCookie?.() ?? []);
    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
      ...(rotated.value !== undefined ? { refreshToken: rotated.value } : {}),
    };
  })();

  inFlightStaffRefreshes.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightStaffRefreshes.delete(key);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
