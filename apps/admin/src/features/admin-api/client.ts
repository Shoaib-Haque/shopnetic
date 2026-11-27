'use client';

/**
 * Client-side calls to the admin API, via the BFF proxy at `/api/admin/*`.
 * Returns the envelope's `data`; throws `AdminApiError` (with the stable `code`)
 * on failure so components can map it to a localized message.
 */
export class AdminApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details?:
      | {
          detail?: string | undefined;
          field?: string | undefined;
          errors?: Array<{ field: string; rule: string; message: string }> | undefined;
        }
      | undefined,
  ) {
    super(code);
    this.name = 'AdminApiError';
  }
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Return the whole `{data, meta}` envelope instead of unwrapping to just
   * `data` — for callers that need `meta` too (e.g. cursor pagination). */
  raw?: boolean;
  /** Fetch Priority hint (`'high'`) — for a request that's small and
   * latency-sensitive but mounts alongside several bulkier ones on the same
   * origin. Chrome caps concurrent HTTP/1.1 connections per origin at 6; a
   * page whose mount fires more than that (Category: tree + flat page +
   * breadcrumb pool + a deep-link's own by-id lookup, doubled again by React
   * StrictMode in dev) queues the overflow in *arrival* order, not size or
   * urgency — so a one-row by-id GET can end up waiting behind bulkier list
   * fetches and land over a second late (found live 2026-09-30, Category's
   * deep-link target appearing well after the rest of the list). `priority`
   * only changes which queued request Chrome dequeues next once a
   * connection frees, letting this one jump that queue instead of taking
   * its turn. */
  priority?: RequestPriority;
}

// Set once the first `UNAUTHENTICATED` has kicked off a login redirect. Every
// later call then fails fast instead of starting a fetch or letting a caller's
// success / `finally` path run against a dead session and race the navigation
// (that non-determinism is why a failed delete used to land somewhere different
// from a failed save).
let redirecting = false;

/**
 * The staff session is dead on the backend (refresh failed / reuse detected)
 * but this tab still has the old shell mounted with nothing to re-render it —
 * only a fresh page load re-runs the server-side staff gate. Derive the login
 * URL from the *current* URL rather than an env constant: `ADMIN_BASE_PATH` is
 * meant to be rotatable per environment, and a non-`NEXT_PUBLIC_` value isn't
 * reliably inlined into the client bundle, so reading it back out of the
 * address bar (which the user is already looking at) is the robust source.
 * `/en/<basePath>/...` → redirect to `/en/<basePath>/login?next=<here>`.
 */
function redirectToLogin(): void {
  if (redirecting) return;
  const { pathname, search } = window.location;
  const [, locale, basePath] = pathname.split('/');
  if (!locale || !basePath) return;
  const root = `/${locale}/${basePath}`;
  if (pathname.startsWith(`${root}/login`)) return; // already there — avoid a loop
  const next = encodeURIComponent(pathname + search);
  redirecting = true;
  window.location.assign(`${root}/login?next=${next}`);
}

/**
 * Builds a typed client against one BFF proxy base — `adminApi` (below) is
 * `/api/admin/*`; `staffManageApi` is `/api/staff-auth/staff/*`; `auditLogApi`
 * is `/api/staff-auth/audit-events`. `redirecting` is shared across every
 * client (module-level, not per-base): a dead session is a dead session no
 * matter which proxy noticed first, so only one of them should ever kick off
 * the redirect.
 */
function createApiClient(basePath: string) {
  return async function callApi<T>(path: string, opts: Options = {}): Promise<T> {
    // a login redirect is already in flight — don't start another request
    if (redirecting) throw new AdminApiError('UNAUTHENTICATED', 401);

    const method = opts.method ?? 'GET';
    const init: RequestInit = {
      method,
      headers: {},
      // admin data is mutable and re-fetched right after every mutation — the
      // browser must not serve a stale GET from its HTTP cache.
      cache: 'no-store',
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.priority ? { priority: opts.priority } : {}),
    };
    if (opts.body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(opts.body);
    }

    let res: Response;
    try {
      res = await fetch(`${basePath}${path}`, init);
    } catch {
      // fetch rejects (no response at all) → offline, DNS, the Next server down.
      // Give it a real code so callers' `instanceof AdminApiError` branches hit.
      throw new AdminApiError('OFFLINE', 0);
    }
    if (res.status === 204) return undefined as T;

    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      /* empty / non-JSON */
    }

    if (!res.ok) {
      const errObj = (
        payload as {
          error?: {
            code?: string;
            detail?: string;
            field?: string;
            extra?: { field?: string };
            errors?: Array<{ field: string; rule: string; message: string }>;
          };
        } | null
      )?.error;
      const code = errObj?.code ?? (res.status === 401 ? 'UNAUTHENTICATED' : 'INTERNAL');
      // the backend session is gone (not just this one call failing) — the shell
      // is still showing as signed in with nothing left to fetch, so send the
      // user to sign in again instead of leaving a dead page up.
      if (code === 'UNAUTHENTICATED') redirectToLogin();
      throw new AdminApiError(code, res.status, {
        detail: errObj?.detail,
        field: errObj?.field ?? errObj?.extra?.field,
        errors: errObj?.errors,
      });
    }
    return opts.raw ? (payload as T) : (payload as { data: T }).data;
  };
}

export const adminApi = createApiClient('/api/admin');
/** Staff-directory actions (list / role / unlock / reset-totp / deprovision) —
 * `staff:manage`, Super Admin only; the BFF proxy is `/api/staff-auth/staff/*`. */
export const staffManageApi = createApiClient('/api/staff-auth/staff');
/** `auditlog:read` — every staff role, not just Super Admin; the BFF proxy is
 * `/api/staff-auth/audit-events`. */
export const auditLogApi = createApiClient('/api/staff-auth/audit-events');
/** Delivery staff (`order:deliver`); the BFF proxy is `/api/delivery/*`. */
export const deliveryApi = createApiClient('/api/delivery');
