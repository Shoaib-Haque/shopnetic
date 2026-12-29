import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import {
  sellerHealthEnvelopeSchema,
  sellerHealthStandingEnvelopeSchema,
  type SellerHealth,
  type SellerHealthStanding,
} from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { HealthView } from '@/features/health/health-view';
import { StandingPanel } from '@/features/health/standing-panel';
import { callSellerApi } from '@/features/seller-api/bridge';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

/** Statuses that can read their health (plan/53 SD0: suspended sellers need it to appeal). */
const HEALTH_STATUSES = new Set(['approved', 'suspended', 'offboarding']);

export const generateMetadata = pageTitle('common.nav.health');

export default async function SellerHealthPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/health`);
  if (!seller || !HEALTH_STATUSES.has(seller.status)) redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'health')) redirect(`/${locale}/dashboard`);

  let initial: SellerHealth | null = null;
  let standing: SellerHealthStanding | null = null;
  const token = (await cookies()).get(ACCESS_COOKIE)?.value ?? '';
  // When the short-lived access cookie is missing or expired after an idle period (RV-130),
  // let the client load through the BFF so it refreshes the token and updates cookies.
  let needsHealthReload = !token;
  let needsStandingReload = !token;
  if (token) {
    const [res, st] = await Promise.all([
      callSellerApi('/health', { method: 'GET', accessToken: token }),
      callSellerApi('/health/standing', { method: 'GET', accessToken: token }),
    ]);
    if (res.status === 401) {
      needsHealthReload = true;
    } else if (res.status === 200) {
      const env = sellerHealthEnvelopeSchema.safeParse(res.body);
      if (env.success) initial = env.data.data;
    }
    if (st.status === 401) {
      needsStandingReload = true;
    } else if (st.status === 200) {
      const env = sellerHealthStandingEnvelopeSchema.safeParse(st.body);
      if (env.success) standing = env.data.data;
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <HealthView
        locale={locale}
        initial={initial}
        autoLoad={needsHealthReload}
        standing={<StandingPanel initial={standing} autoLoad={needsStandingReload} />}
      />
    </div>
  );
}
