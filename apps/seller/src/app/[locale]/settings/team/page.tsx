import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { callSellerApi } from '@/features/seller-api/bridge';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { teamEnvelopeSchema } from '@/features/team/team-api';
import { TeamView } from '@/features/team/team-view';

type PageProps = { params: Promise<{ locale: string }> };

/** A suspended owner can still see the team and remove people (plan/53 SD-T41). */
const TEAM_STATUSES = new Set(['approved', 'suspended', 'offboarding']);

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'team' });
  return { title: `${t('title')} — Shopnetic Seller` };
}

export default async function TeamPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/settings/team`);
  if (!seller || !TEAM_STATUSES.has(seller.status)) redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'team')) redirect(`/${locale}/dashboard`);

  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const res = token ? await callSellerApi('/team', { method: 'GET', accessToken: token }) : null;
  const parsed = teamEnvelopeSchema.safeParse(res?.status === 200 ? res.body : null);

  return (
    <TeamView
      locale={locale}
      initialTeam={parsed.success ? parsed.data.data : null}
      canGrant={seller.status === 'approved'}
    />
  );
}
