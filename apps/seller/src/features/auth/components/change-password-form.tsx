'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { Button, notify } from '@shopnetic/ui';
import { changePassword, type PasswordProblem } from '../password-api';
import { changeFormSchema, type ChangeFormValues } from '../password-schema';
import { useSingleSubmit } from '../use-single-submit';
import { FormAlert } from './form-alert';
import { PasswordField } from './password-field';

const NONE: ChangeFormValues = { currentPassword: '', newPassword: '', repeat: '' };

/** RV-4. This device stays signed in, the others are signed out. */
export function ChangePasswordForm({ locale, email }: { locale: string; email: string }) {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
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

  return (
    <form
      method="post"
      noValidate
      className="max-w-md space-y-4"
      onSubmit={once(
        handleSubmit(async ({ currentPassword, newPassword }) => {
          setProblem(null);
          const found = await changePassword(currentPassword, newPassword);
          if (!found) {
            reset(NONE);
            notify.saved(t('password.changed'));
          } else if (found === 'wrongCurrent') {
            setError('currentPassword', { type: 'server', message: found }, { shouldFocus: true });
          } else if (found === 'breached') {
            setError('newPassword', { type: 'server', message: found }, { shouldFocus: true });
          } else {
            setProblem(found);
          }
        }),
      )}
    >
      {problem ? (
        <FormAlert>
          {t(`password.errors.${problem}`)}{' '}
          {problem === 'signedOut' ? (
            <Link
              href={`/${locale}/login?returnTo=/${locale}/settings/security`}
              className="font-medium underline"
            >
              {t('signIn')}
            </Link>
          ) : null}
        </FormAlert>
      ) : null}
      {/* For password managers: which account the new password belongs to. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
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
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline"
        >
          {t('password.forgotLink')}
        </Link>
      </div>
      <PasswordField
        id="new-password"
        label={t('password.new')}
        hint={t('password.hint')}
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
      <Button
        type="submit"
        loading={isSubmitting}
        loadingText={t('password.saving')}
        className="min-h-11 w-full sm:w-auto"
      >
        {t('password.change')}
      </Button>
    </form>
  );
}
