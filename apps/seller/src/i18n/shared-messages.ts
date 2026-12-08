import { statementMessages, type Locale } from '@shopnetic/i18n';

/**
 * Adds the wording shared with the workers (plan/45 PO-T32): `statements` (what the PDF and
 * CSV say) and `balance.types` (journal types in words, also used by the statement).
 */
export function withSharedMessages(
  common: Record<string, unknown>,
  locale: Locale,
): Record<string, unknown> {
  const shared = statementMessages[locale];
  const balance =
    typeof common['balance'] === 'object' && common['balance'] !== null ? common['balance'] : {};
  return { ...common, statements: shared, balance: { ...balance, types: shared.types } };
}
