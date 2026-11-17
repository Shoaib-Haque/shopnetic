import type { LocalizedText } from '@shopnetic/contracts';

/**
 * Picks the viewer's locale from a seller/admin-authored `LocalizedText`
 * (plan/CODING-RULES.md section L6), falling back to any authored locale, then
 * to `fallback` (usually the slug) so a heading is never blank.
 */
export function localized(
  text: LocalizedText | null | undefined,
  locale: string,
  fallback = '',
): string {
  if (!text) return fallback;
  return text[locale] || Object.values(text).find((v) => Boolean(v)) || fallback;
}
