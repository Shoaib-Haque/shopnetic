import { z } from 'zod';
import {
  recoClearHistoryResultSchema,
  recoCompareResponseSchema,
  recoRailsResponseSchema,
  recoSettingsSchema,
  type RecoClearHistoryResult,
  type RecoCompareResponse,
  type RecoRailItem,
  type RecoRailsQuery,
  type RecoSettings,
} from '@shopnetic/contracts';

import { railsSearchParams } from './rails-query';

const settingsEnvelope = z.object({ data: recoSettingsSchema });
const clearEnvelope = z.object({ data: recoClearHistoryResultSchema });

/** Keys of `common.reco.errors`. */
export type RecoError = 'offline' | 'signedOut' | 'rateLimited' | 'generic';

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

function errorOf(status: number): RecoError {
  if (status === 401) return 'signedOut';
  if (status === 429) return 'rateLimited';
  return 'generic';
}

export async function fetchRecoSettings(): Promise<RecoSettings | { error: RecoError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch('/api/reco/settings', {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return { error: errorOf(res.status) };
    const parsed = settingsEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

export async function saveRecoSettings(
  settings: RecoSettings,
): Promise<RecoSettings | { error: RecoError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch('/api/reco/settings', {
      method: 'PUT',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(settings),
    });
    if (!res.ok) return { error: errorOf(res.status) };
    const parsed = settingsEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

export async function clearRecoHistory(): Promise<RecoClearHistoryResult | { error: RecoError }> {
  if (offlineNow()) return { error: 'offline' };
  try {
    const res = await fetch('/api/reco/history/clear', {
      method: 'POST',
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return { error: errorOf(res.status) };
    const parsed = clearEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : { error: 'generic' };
  } catch {
    return { error: offlineNow() ? 'offline' : 'generic' };
  }
}

const railsEnvelope = z.object({ data: recoRailsResponseSchema });
const compareEnvelope = z.object({ data: recoCompareResponseSchema });

/** plan/52 RC3: rails for the browser (personal ones need the cookies the BFF reads); null on failure. */
export async function fetchRails(query: RecoRailsQuery): Promise<RecoRailItem[] | null> {
  if (offlineNow()) return null;
  try {
    const res = await fetch(`/api/reco/rails?${railsSearchParams(query).toString()}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const parsed = railsEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data.rails : null;
  } catch {
    return null;
  }
}

/** plan/52 RC-T27: the compare table; null on failure. */
export async function fetchCompare(productId: string): Promise<RecoCompareResponse | null> {
  if (offlineNow()) return null;
  try {
    const res = await fetch(`/api/reco/compare?productId=${encodeURIComponent(productId)}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const parsed = compareEnvelope.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}
