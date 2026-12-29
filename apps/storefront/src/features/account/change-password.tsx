'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { Button, Skeleton, notify } from '@shopnetic/ui';
import { PasswordField } from '@/features/auth/components/password-field';
import { authErrorKey, extractErrorCode } from '@/features/auth/error-copy';
import { changeFormSchema, type ChangeFormValues } from '@/features/auth/password-schema';
import { markSignedOut, useSession } from '@/features/auth/session-store';
import { postJson } from '@/features/auth/submit';
import { useSingleSubmit } from '@/features/auth/use-single-submit';

const NONE: ChangeFormValues = { currentPassword: '', newPassword: '', repeat: '' };

/** RV-4. This device stays signed in, the others are signed out. */
export function ChangePassword({ locale }: { locale: string }) {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const session = useSession();
  const router = useRouter();
  const [error, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ChangeFormValues>({
    resolver: zodResolver(changeFormSchema),
    mode: 'onTouched',
    defaultValues: NONE,
  });

  useEffect(() => {
    if (session.status === 'anon') {
      router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/password`)}`);
    }
  }, [session.status, locale, router]);

  if (session.status !== 'user') {
    return (
      <div className="max-w-md space-y-4" aria-busy="true">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  return (
    <form
      method="post"
      noValidate
      className="flex max-w-md flex-col gap-4"
      onSubmit={once(
        handleSubmit(async ({ currentPassword, newPassword }) => {
          setFormError(null);
          const res = await postJson('/api/auth/change-password', { currentPassword, newPassword });
          if (res.ok) {
            reset(NONE);
            notify.saved(t('password.changed'));
            return;
          }
          if (res.status === 401) {
            // Leads to sign-in and back here.
            markSignedOut();
            return;
          }
          const code = extractErrorCode(res.body);
          if (code === 'INVALID_CREDENTIALS') {
            setError(
              'currentPassword',
              { type: 'server', message: 'wrongCurrent' },
              { shouldFocus: true },
            );
          } else if (code === 'PASSWORD_BREACHED') {
            setError('newPassword', { type: 'server', message: 'breached' }, { shouldFocus: true });
          } else {
            setFormError(res.status === 0 ? 'errors.network' : authErrorKey(code));
          }
        }),
      )}
    >
      {/* For password managers: which account the new password belongs to. */}
      <input
        type="email"
        name="username"
        autoComplete="username"
        value={session.user.email}
        readOnly
        hidden
      />
      <div>
        <PasswordField
          id="current-password"
          label={t('password.current')}
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...register('currentPassword')}
        />
        <Link
          href={`/${locale}/forgot-password`}
          className="inline-flex min-h-11 items-center text-body-sm font-medium text-primary underline"
        >
          {t('password.forgotLink')}
        </Link>
      </div>
      <PasswordField
        id="new-password"
        label={t('password.new')}
        hint={t('fields.passwordHint')}
        autoComplete="new-password"
        error={errors.newPassword?.message}
        {...register('newPassword')}
      />
      <PasswordField
        id="repeat-password"
        label={t('password.repeat')}
        autoComplete="new-password"
        error={errors.repeat?.message}
        {...register('repeat')}
      />
      {error ? (
        <p className="text-body-sm text-destructive" role="alert">
          {t(error)}
        </p>
      ) : null}
      <Button
        type="submit"
        loading={isSubmitting}
        loadingText={t('password.saving')}
        className="min-h-11 sm:self-start"
      >
        {t('password.change')}
      </Button>
    </form>
  );
}
