import { isAnonymizedEmail } from '@shopnetic/contracts';
import { isRecord } from '../common/is-record.js';

/** BM-D3: the public name of an author whose account was anonymized. */
export const FORMER_CUSTOMER = 'Former customer';

/**
 * Public name of a review or Q&A author: the first letter of the email and stars. Never more of
 * the email, so a short address is not shown whole.
 */
export function maskEmail(email: string | null | undefined, fallback: string): string {
  if (isAnonymizedEmail(email)) return FORMER_CUSTOMER;
  const first = email?.split('@')[0]?.trim().charAt(0) ?? '';
  return first ? `${first}***` : fallback;
}

/** English product title, else the slug. */
export function localizedTitle(titleI18n: unknown, slug: string): string {
  const en = isRecord(titleI18n) ? titleI18n['en'] : undefined;
  return typeof en === 'string' && en.trim() ? en : slug;
}
