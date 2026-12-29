import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ForgotPasswordForm } from '@/features/auth/components/forgot-password-form';

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth.password' });
  return { title: t('forgotMetaTitle'), robots: { index: false, follow: false } };
}

/** RV-4. Also open while signed in: somebody who forgot the current password comes here too. */
export default async function ForgotPasswordPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ForgotPasswordForm locale={locale} />;
}
