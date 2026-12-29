import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { safeNextPath } from '@shopnetic/i18n';
import { getCurrentActor } from '@/features/auth/current-actor';
import { LoginForm } from '@/features/auth/components/login-form';
import { pageTitle } from '@/config/page-title';

interface LoginPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}

export const generateMetadata = pageTitle('common.pageTitles.login');

export default async function LoginPage({ params, searchParams }: LoginPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const actor = await getCurrentActor();
  const returnTo = safeNextPath(locale, (await searchParams).returnTo);

  if (actor) redirect(returnTo);

  return <LoginForm returnTo={returnTo} />;
}
