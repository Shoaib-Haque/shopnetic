import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { sellerHealthEnvelopeSchema, type SellerHealth } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { HealthView } from '@/features/health/health-view';
import { callSellerApi } from '@/features/seller-api/bridge';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

/** Statuses that can read their health (plan/53 SD0: suspended sellers need it to appeal). */
const HEALTH_STATUSES = new Set(['approved', 'suspended', 'offboarding']);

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

  let initial: SellerHealth | null = null;
  const token = (await cookies()).get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const res = await callSellerApi('/health', { method: 'GET', accessToken: token });
    if (res.status === 200) {
      const env = sellerHealthEnvelopeSchema.safeParse(res.body);
      if (env.success) initial = env.data.data;
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <HealthView locale={locale} initial={initial} />
    </div>
  );
}
