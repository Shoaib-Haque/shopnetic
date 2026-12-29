import { getRequestConfig } from 'next-intl/server';
import { hasLocale } from 'next-intl';
import { routing } from './routing';

type MessageModule = { default: Record<string, unknown> };

/**
 * Per-request i18n config. Namespaces split per area (plan/24 section 3):
 * `common` (chrome) + `staff` (login / invite / MFA) + `admin` (shell / nav /
 * toasts) + `catalog` (back-office catalog) + `auditLog` (audit trail) + `deliveries` (delivery staff) +
 * `cash` (cash office) + `orders` (admin orders).
 */
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  const [
    common,
    staff,
    admin,
    catalog,
    auditLog,
    sellers,
    deliveries,
    cash,
    orders,
    ledger,
    reviews,
    coupons,
    buyers,
    reconciliation,
    payouts,
    reports,
    messaging,
    campaigns,
    slots,
    shipping,
    suggestions,
    fraud,
  ] = (await Promise.all([
    import(`../../messages/${locale}/common.json`),
    import(`../../messages/${locale}/staff.json`),
    import(`../../messages/${locale}/admin.json`),
    import(`../../messages/${locale}/catalog.json`),
    import(`../../messages/${locale}/audit-log.json`),
    import(`../../messages/${locale}/sellers.json`),
    import(`../../messages/${locale}/deliveries.json`),
    import(`../../messages/${locale}/cash.json`),
    import(`../../messages/${locale}/orders.json`),
    import(`../../messages/${locale}/ledger.json`),
    import(`../../messages/${locale}/reviews.json`),
    import(`../../messages/${locale}/coupons.json`),
    import(`../../messages/${locale}/buyers.json`),
    import(`../../messages/${locale}/reconciliation.json`),
    import(`../../messages/${locale}/payouts.json`),
    import(`../../messages/${locale}/reports.json`),
    import(`../../messages/${locale}/messaging.json`),
    import(`../../messages/${locale}/campaigns.json`),
    import(`../../messages/${locale}/slots.json`),
    import(`../../messages/${locale}/shipping.json`),
    import(`../../messages/${locale}/suggestions.json`),
    import(`../../messages/${locale}/fraud.json`),
  ])) as [
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
    MessageModule,
  ];

  return {
    locale,
    messages: {
      ...common.default,
      ...staff.default,
      ...admin.default,
      ...catalog.default,
      ...auditLog.default,
      ...sellers.default,
      ...deliveries.default,
      ...cash.default,
      ...orders.default,
      ...ledger.default,
      ...reviews.default,
      ...coupons.default,
      ...buyers.default,
      ...reconciliation.default,
      ...payouts.default,
      ...reports.default,
      ...messaging.default,
      ...campaigns.default,
      ...slots.default,
      ...shipping.default,
      ...suggestions.default,
      ...fraud.default,
    },
  };
});
