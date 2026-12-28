import 'server-only';
import { z } from 'zod';
import {
  recoCompareResponseSchema,
  recoRailsResponseSchema,
  type RecoCompareResponse,
  type RecoRailItem,
  type RecoRailsQuery,
} from '@shopnetic/contracts';
import { serverEnv } from '@/config/server-env';
import { railsSearchParams } from '../rails-query';
import { VISITOR_HEADER } from '../visitor-cookie';

/** A rail that is late is left out rather than holding the stream open (RC-T31). */
const RAILS_TIMEOUT_MS = 2500;

const railsEnvelope = z.object({ data: recoRailsResponseSchema });
const compareEnvelope = z.object({ data: recoCompareResponseSchema });

/** Who is asking: a server page sends nobody (no personal rails); the BFF sends the browser's. */
export interface RecoCaller {
  visitorToken?: string | null;
  accessToken?: string | null;
}

function headersOf(caller: RecoCaller): Record<string, string> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (caller.visitorToken) headers[VISITOR_HEADER] = caller.visitorToken;
  if (caller.accessToken) headers['authorization'] = `Bearer ${caller.accessToken}`;
  return headers;
}

/**
 * plan/52 RC-T22: the rails of a surface, in display order. Any failure (down, slow, 4xx/5xx,
 * unreadable answer) is an empty list: a rail never shows an error (RC-T31).
 */
export async function fetchRecoRails(
  query: RecoRailsQuery,
  caller: RecoCaller = {},
): Promise<RecoRailItem[]> {
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/reco/v1/rails?${railsSearchParams(query).toString()}`,
      {
        headers: headersOf(caller),
        cache: 'no-store',
        signal: AbortSignal.timeout(RAILS_TIMEOUT_MS),
      },
    );
    if (!res.ok) return [];
    const parsed = railsEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data.rails : [];
  } catch {
    return [];
  }
}

/** How long a page waits before it draws a placeholder; the answer normally takes a few ms. */
export const RAILS_GRACE_MS = 300;

/**
 * For rails above other content: the answer when it is quick, so that a surface without rails never
 * draws a placeholder that collapses and moves the page (CLS). A slow answer comes back as the
 * promise, to stream behind `<RailSkeleton>`.
 */
export async function settleRails(
  rails: Promise<RecoRailItem[]>,
  graceMs: number = RAILS_GRACE_MS,
): Promise<{ rails: RecoRailItem[] } | { pending: Promise<RecoRailItem[]> }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), graceMs);
  });
  const first = await Promise.race([rails, late]);
  clearTimeout(timer);
  return first ? { rails: first } : { pending: rails };
}

/** plan/52 RC-T27: the compare table, or null when it failed (the table is then left out). */
export async function fetchRecoCompare(
  productId: string,
  caller: RecoCaller = {},
): Promise<RecoCompareResponse | null> {
  try {
    const res = await fetch(
      `${serverEnv.API_BASE_URL}/reco/v1/compare?productId=${encodeURIComponent(productId)}`,
      {
        headers: headersOf(caller),
        cache: 'no-store',
        signal: AbortSignal.timeout(RAILS_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const parsed = compareEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}
