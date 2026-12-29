import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ResetPasswordForm } from '@/features/auth/components/reset-password-form';

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth.password' });
  return { title: t('resetMetaTitle'), robots: { index: false, follow: false } };
}

/** RV-4. Also open while signed in: somebody who forgot the current password comes here too. */
export default async function ResetPasswordPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ResetPasswordForm locale={locale} />;
}
