import type { OrderStatus, SubOrderStatus } from '@shopnetic/contracts';
import type { StatusTone } from '@shopnetic/ui';

export const ORDER_TONE: Record<OrderStatus, StatusTone> = {
  placed: 'neutral',
  partially_shipped: 'warning',
  shipped: 'warning',
  partially_delivered: 'warning',
  delivered: 'success',
  cancelled: 'danger',
  returned: 'danger',
  closed: 'neutral',
};

export const PARCEL_TONE: Record<SubOrderStatus, StatusTone> = {
  pending: 'neutral',
  confirmed: 'neutral',
  packed: 'neutral',
  picked_up: 'warning',
  delivered: 'success',
  returning: 'danger',
  returned: 'danger',
  cancelled: 'danger',
};

/** Orders are loaded in the browser, so the reader's own time zone is known. */
export function dateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}
