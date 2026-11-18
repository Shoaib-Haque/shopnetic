'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@shopnetic/ui';
import { useSignOut } from './use-sign-out';

export function SignOutButton({ locale, className }: { locale: string; className?: string }) {
  const t = useTranslations('common.account');
  const { signOut, busy } = useSignOut(locale);
  return (
    <Button
      variant="outline"
      className={className}
      loading={busy}
      loadingText={t('signingOut')}
      onClick={() => void signOut()}
    >
      {t('signOut')}
    </Button>
  );
}
