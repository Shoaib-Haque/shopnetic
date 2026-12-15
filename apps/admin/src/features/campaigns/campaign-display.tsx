import type { CampaignEntryStatus, CampaignStatus } from '@shopnetic/contracts';
import type { StatusTone } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';

export const CAMPAIGN_TONE: Record<CampaignStatus, StatusTone> = {
  draft: 'neutral',
  open: 'warning',
  scheduled: 'warning',
  live: 'success',
  ended: 'neutral',
  cancelled: 'danger',
};
export const ENTRY_TONE: Record<CampaignEntryStatus, StatusTone> = {
  pending: 'warning',
  invited: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
  removed: 'danger',
  sold_out: 'neutral',
  expired: 'neutral',
};

/** Message key under `campaigns.errors` for a failed call. */
export function campaignErrorKey(err: unknown): string {
  const code = err instanceof AdminApiError ? err.code : '';
  if (code === 'OFFLINE') return 'offline';
  if (code === 'CONFLICT') return 'stale';
  if (code === 'CAMPAIGN_CLOSED') return 'closed';
  if (code === 'CAMPAIGN_TERMS_LOCKED') return 'termsLocked';
  return 'failed';
}

export const percentOf = (bps: number): string => String(Number((bps / 100).toFixed(2)));

export function dateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}
