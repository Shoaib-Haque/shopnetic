/**
 * Namespaces and key paths forwarded to `NextIntlClientProvider` (plan/09 "Performance budgets" / Phase 7).
 *
 * Server Components render localized text directly via `getTranslations(...)` in RSC and do not
 * serialize strings to the browser. Only Client Components ('use client') calling `useTranslations(...)`
 * require messages in the client provider.
 */
export const CLIENT_MESSAGE_PATHS = [
  'common.header',
  'common.account',
  'common.accountPage',
  'common.deleteAccount',
  'common.notifications',
  'common.notificationPreferences',
  'common.points',
  'common.wallet',
  'common.digital',
  // plan/52: the suggestions switch and its errors.
  'common.reco.settings',
  'common.reco.errors',
  // RC3: rails, compare table and "Add both" rendered in the browser.
  'common.reco.rails',
  'common.reco.together',
  'common.reco.compare',
  'common.paymentMethods',
  'common.breadcrumb',
  'common.carousel',
  'common.errorTitle',
  'common.errorBody',
  'common.retry',
  'common.undo',
  'auth',
  'catalog.card',
  'catalog.listing',
  'catalog.search',
  'catalog.pdp',
  'catalog.campaigns',
  'catalog.messaging',
  'catalog.wishlist',
  // plan/54: texts of the redesign's client components.
  'catalog.redesign',
  'cart',
  'checkout',
  'orders',
  'reviews',
] as const;

export function pickClientMessages(
  messages: Record<string, unknown>,
  paths: readonly string[] = CLIENT_MESSAGE_PATHS,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const path of paths) {
    const keys = path.split('.');
    let source: unknown = messages;
    let found = true;

    for (const key of keys) {
      if (source && typeof source === 'object' && key in source) {
        source = (source as Record<string, unknown>)[key];
      } else {
        found = false;
        break;
      }
    }

    if (found && source !== undefined) {
      let target = result;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!key) continue;

        if (i === keys.length - 1) {
          target[key] = source;
        } else {
          target[key] = target[key] ?? {};
          target = target[key] as Record<string, unknown>;
        }
      }
    }
  }

  return result;
}
