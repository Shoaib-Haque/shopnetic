import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { serverEnv } from '@/config/server-env';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { loadInvitePreview } from '@/features/team/invite-preview';
import type { InviteProblem } from '@/features/team/invite-state';
import { InviteView } from '@/features/team/invite-view';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
};

export async function generateMetadata({ params }: Pick<PageProps, 'params'>): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'team.invitePage' });
  return {
    title: t('metaTitle'),
    referrer: 'no-referrer',
    robots: { index: false, follow: false },
  };
}

/** The link of an invite email (plan/53 SD6). Works signed out; never sends anybody to onboarding. */
export default async function TeamInvitePage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  const token = typeof query.token === 'string' ? query.token : undefined;
  const [{ actor, seller }, { preview, problem }] = await Promise.all([
    getSellerSession(),
    loadInvitePreview(token),
  ]);

  let shown: InviteProblem | null = problem;
  if (preview && actor) {
    if (actor.email.toLowerCase() !== preview.email.toLowerCase()) shown = 'wrongAccount';
    else if (seller && seller.status !== 'closed') shown = 'hasShop';
  }

  return (
    <InviteView
      locale={locale}
      token={token ?? ''}
      preview={preview}
      problem={shown}
      signedInAs={actor?.email ?? null}
      registerUrl={`${serverEnv.STOREFRONT_URL.replace(/\/+$/, '')}/${locale}/register`}
    />
  );
}
