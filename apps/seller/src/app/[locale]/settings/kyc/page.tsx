import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { KycDocument, KycStatus } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { KycSettingsView } from '@/features/kyc/kyc-settings-view';
import { pageTitle } from '@/config/page-title';

interface KycSettingsPageProps {
  params: Promise<{ locale: string }>;
}

export const generateMetadata = pageTitle('common.nav.kyc');

export default async function KycSettingsPage({ params }: KycSettingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/settings/kyc`);
  }

  if (!seller) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }
  if (!canOpenArea(seller.access, 'kyc')) redirect(`/${locale}/dashboard`);

  let initialStatus: KycStatus = (seller.kycStatus as KycStatus) || 'unsubmitted';
  let initialDocuments: KycDocument[] = [];

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const res = await callSellerApi('/kyc', {
      method: 'GET',
      accessToken: token,
    });
    if (res.status === 200 && res.body && typeof res.body === 'object') {
      const body = res.body as { data?: { kycStatus?: KycStatus; documents?: KycDocument[] } };
      if (body.data) {
        if (body.data.kycStatus) initialStatus = body.data.kycStatus;
        if (body.data.documents) initialDocuments = body.data.documents;
      }
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <KycSettingsView
        initialStatus={initialStatus}
        initialDocuments={initialDocuments}
        locale={locale}
      />
    </div>
  );
}
