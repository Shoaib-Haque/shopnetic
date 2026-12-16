import { SLOT_IN_THE_WAY_RULE } from '@shopnetic/contracts';
import { AdminApiError } from '@/features/admin-api/client';

const KEYS: Partial<Record<string, string>> = {
  OFFLINE: 'offline',
  CONFLICT: 'stale',
  CAMPAIGN_CLOSED: 'closed',
  NOT_FOUND: 'gone',
  SLOT_FULL: 'slotFull',
  SLOT_OVERLAP: 'slotOverlap',
};

/** Message key under `slots.errors` for a failed call, with the names of the items in the way. */
export function slotError(err: unknown): { key: string; items: string } {
  if (!(err instanceof AdminApiError)) return { key: 'failed', items: '' };
  const names = (err.details?.errors ?? [])
    .filter((e) => e.rule === SLOT_IN_THE_WAY_RULE)
    .map((e) => e.message);
  return { key: KEYS[err.code] ?? 'failed', items: names.join(', ') };
}
