import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import {
  reportDataEnvelopeSchema,
  reportRangeQuerySchema,
  sellerMoneyReportSchema,
  sellerProductsReportSchema,
  sellerSalesReportSchema,
  sellerTrafficReportSchema,
  type ReportGranularity,
  type SellerMoneyReport,
  type SellerProductsReport,
  type SellerSalesReport,
  type SellerTrafficReport,
} from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { presetToRange } from '@/features/reports/format';
import type { ReportLoadError, ReportTab } from '@/features/reports/reports-api';
import { SellerReportsView } from '@/features/reports/seller-reports-view';
import { callSellerApi } from '@/features/seller-api/bridge';
import { canOpenArea, sellerCan } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

function firstStr(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export const generateMetadata = pageTitle('common.nav.reports');

export default async function SellerReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    from?: string | string[];
    to?: string | string[];
    g?: string | string[];
  }>;
}) {
  const { locale } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/reports`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'reports')) redirect(`/${locale}/dashboard`);

  const rawTab = firstStr(sp.tab);
  const wantedTab: ReportTab =
    rawTab === 'products' || rawTab === 'traffic' || rawTab === 'money' ? rawTab : 'sales';
  // plan/53 SD-T46: the money tab needs finance, the others need reports.
  const tab: ReportTab = !sellerCan(seller.access, 'seller:finance:read')
    ? wantedTab === 'money'
      ? 'sales'
      : wantedTab
    : !sellerCan(seller.access, 'seller.analytics:read')
      ? 'money'
      : wantedTab;

  const defaultRange = presetToRange('last30');
  const parsedRange = reportRangeQuerySchema.safeParse({
    from: firstStr(sp.from) ?? defaultRange.from,
    to: firstStr(sp.to) ?? defaultRange.to,
    granularity: firstStr(sp.g) ?? 'day',
  });
  const from = parsedRange.success ? parsedRange.data.from : defaultRange.from;
  const to = parsedRange.success ? parsedRange.data.to : defaultRange.to;
  const granularity: ReportGranularity = parsedRange.success ? parsedRange.data.granularity : 'day';

  let initialSales: SellerSalesReport | null = null;
  let initialProducts: SellerProductsReport | null = null;
  let initialTraffic: SellerTrafficReport | null = null;
  let initialMoney: SellerMoneyReport | null = null;
  let initialError: ReportLoadError | null = null;

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const qs = new URLSearchParams({ from, to, granularity }).toString();
    const res = await callSellerApi(`/reports/${tab}?${qs}`, {
      method: 'GET',
      accessToken: token,
    });
    if (res.status === 200) {
      const env = reportDataEnvelopeSchema.safeParse(res.body);
      const data = env.success ? env.data.data : null;
      if (tab === 'sales') {
        const parsed = sellerSalesReportSchema.safeParse(data);
        if (parsed.success) initialSales = parsed.data;
        else initialError = 'server';
      } else if (tab === 'products') {
        const parsed = sellerProductsReportSchema.safeParse(data);
        if (parsed.success) initialProducts = parsed.data;
        else initialError = 'server';
      } else if (tab === 'traffic') {
        const parsed = sellerTrafficReportSchema.safeParse(data);
        if (parsed.success) initialTraffic = parsed.data;
        else initialError = 'server';
      } else {
        const parsed = sellerMoneyReportSchema.safeParse(data);
        if (parsed.success) initialMoney = parsed.data;
        else initialError = 'server';
      }
    } else {
      initialError = 'server';
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <SellerReportsView
        locale={locale}
        initialTab={tab}
        initialFrom={from}
        initialTo={to}
        initialGranularity={granularity}
        initialSales={initialSales}
        initialProducts={initialProducts}
        initialTraffic={initialTraffic}
        initialMoney={initialMoney}
        initialError={initialError}
      />
    </div>
  );
}
