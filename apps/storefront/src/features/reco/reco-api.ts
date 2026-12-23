import { z } from 'zod';
import {
  recoClearHistoryResultSchema,
  recoSettingsSchema,
  type RecoClearHistoryResult,
  type RecoSettings,
} from '@shopnetic/contracts';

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
