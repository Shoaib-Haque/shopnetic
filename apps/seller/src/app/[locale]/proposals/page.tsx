import { isStorefrontRedesignOn } from '@/config/redesign';
import { serverEnv } from '@/config/server-env';
import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { Product } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { ProposalsView } from '@/features/proposals/proposals-view';
import { pageTitle } from '@/config/page-title';

interface ProposalsPageProps {
  params: Promise<{ locale: string }>;
}

export const generateMetadata = pageTitle('common.nav.proposals');

export default async function ProposalsPage({ params }: ProposalsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/proposals`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (seller.status !== 'approved') redirect(`/${locale}/onboarding/status`);
  if (!canOpenArea(seller.access, 'proposals')) redirect(`/${locale}/dashboard`);

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  let initialProposals: Product[] = [];

  if (token) {
    const res = await callSellerApi('/products/proposed', { method: 'GET', accessToken: token });
    if (res.status === 200 && res.body && typeof res.body === 'object' && 'data' in res.body) {
      initialProposals = res.body.data as Product[];
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <ProposalsView
        initialProposals={initialProposals}
        digitalAllowed={Boolean(seller.digitalAllowedAt)}
        tilePreview={await isStorefrontRedesignOn()}
        removesBackground={serverEnv.PHOTO_BACKGROUND_REMOVAL === 'true'}
      />
    </div>
  );
}
