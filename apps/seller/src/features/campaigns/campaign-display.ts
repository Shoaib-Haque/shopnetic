import type { CampaignEntryStatus, CampaignStatus } from '@shopnetic/contracts';
import type { StatusTone } from '@shopnetic/ui';

export const CAMPAIGN_TONE: Record<CampaignStatus, StatusTone> = {
  draft: 'neutral',
  open: 'success',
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

export const percentOf = (bps: number): string => String(Number((bps / 100).toFixed(2)));

export function dateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}
