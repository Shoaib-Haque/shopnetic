import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ChangePasswordForm } from '@/features/auth/components/change-password-form';
import { getCurrentActor } from '@/features/auth/current-actor';

type PageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth.password' });
  return { title: t('securityMetaTitle') };
}

/** RV-4. For everybody who is signed in: owners, team members and applicants. */
export default async function SecurityPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const actor = await getCurrentActor();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/settings/security`);
  const t = await getTranslations('auth.password');

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('securityTitle')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('securityBody')}</p>
      </div>
      <ChangePasswordForm locale={locale} email={actor.email} />
    </div>
  );
}
