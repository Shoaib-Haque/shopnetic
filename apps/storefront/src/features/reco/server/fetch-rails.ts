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
