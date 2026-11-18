import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthCard } from '@/features/auth/components/auth-card';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { LoginForm } from '@/features/auth/components/login-form';
import { safeNextPath } from '@/features/auth/next-path';

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth' });
  return { title: t('login.title'), robots: { index: false, follow: true } };
}

export default async function LoginPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const next = safeNextPath(locale, (await searchParams)['next']);
  setRequestLocale(locale);
  const t = await getTranslations('auth');

  return (
    <AuthCard
      title={t('login.title')}
      footer={
        <>
          {t('login.noAccount')}{' '}
          <Link href={`/${locale}/register`} className="font-medium text-primary underline">
            {t('login.registerLink')}
          </Link>
        </>
      }
    >
      <LoginForm locale={locale} next={next} />
    </AuthCard>
  );
}
