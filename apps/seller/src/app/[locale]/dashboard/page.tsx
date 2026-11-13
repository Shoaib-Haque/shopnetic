import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { DashboardView } from '@/features/shop/dashboard-view';

interface DashboardPageProps {
  params: Promise<{ locale: string }>;
}

export default async function DashboardPage({ params }: DashboardPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/dashboard`);
  }

  if (!seller) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }

  let activeListingsCount = 0;
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const res = await callSellerApi('/offers?status=active', {
      method: 'GET',
      accessToken: token,
    });
    if (res.status === 200 && res.body && typeof res.body === 'object' && 'data' in res.body) {
      const data = res.body.data;
      if (Array.isArray(data)) {
        activeListingsCount = data.length;
      }
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <DashboardView seller={seller} locale={locale} activeListingsCount={activeListingsCount} />
    </div>
  );
}
