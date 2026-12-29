'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  BadgeCheck,
  Bell,
  CreditCard,
  KeyRound,
  MailWarning,
  Coins,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { useSession } from '@/features/auth/session-store';
import { DeleteAccount } from '@/features/account/delete-account';
import { LatestOrderCard } from '@/features/orders/components/latest-order-card';
import { SignOutButton } from './sign-out-button';

/**
 * Account page body. The refresh cookie is scoped to `/api/auth` (it never
 * reaches page requests), so the viewer is read client-side through the auth
 * BFF — same source as the header. Signed-out visitors go to sign-in and come
 * back here.
 */
export function AccountDetails({ locale }: { locale: string }) {
  const t = useTranslations('common.accountPage');
  const session = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session.status === 'anon') {
      router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account`)}`);
    }
  }, [session.status, locale, router]);

  if (session.status !== 'user') {
    return (
      <div className="grid gap-4 sm:grid-cols-2" aria-busy="true">
        <div className="h-28 animate-pulse rounded-lg bg-muted sm:col-span-2" />
        <div className="h-32 animate-pulse rounded-lg bg-muted" />
        <div className="h-32 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  const { user } = session;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <section className="rounded-lg border border-border bg-background p-5 sm:col-span-2">
        <h2 className="text-sm font-semibold text-muted-foreground">{t('signedInAs')}</h2>
        <p className="mt-1 break-all text-lg font-semibold">{user.email}</p>
        <p
          className={`mt-2 flex items-center gap-1.5 text-sm ${user.emailVerified ? 'text-success' : 'text-warning'}`}
        >
          {user.emailVerified ? (
            <BadgeCheck className="h-4 w-4" aria-hidden="true" />
          ) : (
            <MailWarning className="h-4 w-4" aria-hidden="true" />
          )}
          {user.emailVerified ? t('emailVerified') : t('emailNotVerified')}
        </p>
      </section>

      <LatestOrderCard locale={locale} />

      <section className="rounded-lg border border-border bg-background p-5">
        <h2 className="font-semibold">{t('securityTitle')}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{t('signOutHint')}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link
            href={`/${locale}/account/password`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <KeyRound className="h-4 w-4" aria-hidden="true" />
            {t('passwordLink')}
          </Link>
          <Link
            href={`/${locale}/account/notifications`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {t('notificationsLink')}
          </Link>
          <Link
            href={`/${locale}/account/privacy`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {t('suggestionsLink')}
          </Link>
          <Link
            href={`/${locale}/account/points`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <Coins className="h-4 w-4" aria-hidden="true" />
            {t('pointsLink')}
          </Link>
          <Link
            href={`/${locale}/account/wallet`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <Wallet className="h-4 w-4" aria-hidden="true" />
            {t('walletLink')}
          </Link>
          <Link
            href={`/${locale}/account/payment-methods`}
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            <CreditCard className="h-4 w-4" aria-hidden="true" />
            {t('paymentMethodsLink')}
          </Link>
          <SignOutButton locale={locale} className="min-h-11 w-full sm:w-auto" />
        </div>
      </section>

      <DeleteAccount locale={locale} />
    </div>
  );
}
