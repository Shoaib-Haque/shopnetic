import { isRecord } from '../common/is-record.js';

/** English title saved on an order line; one locale today (plan/24). */
export function lineTitle(snapshot: unknown): string {
  if (typeof snapshot === 'string') return snapshot;
  return isRecord(snapshot) && typeof snapshot['en'] === 'string' ? snapshot['en'] : 'Product';
}
