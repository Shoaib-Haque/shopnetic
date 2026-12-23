import type { RecoRailItem } from '@shopnetic/contracts';
import { localized } from '@/lib/localized';

/**
 * plan/52 RC-T37: the values for a rail's title (`common.reco.rails.<titleKey>`). The category name
 * comes localised; the seller name, state and search term as plain text. Missing ones are blank so
 * a title never shows a raw `{seller}`.
 */
export function railTitleValues(item: RecoRailItem, locale: string): Record<string, string> {
  const values: Record<string, string> = { category: '', seller: '', state: '', term: '' };
  for (const [key, value] of Object.entries(item.titleParams)) {
    values[key] = typeof value === 'string' ? value : localized(value, locale, '');
  }
  return values;
}
