'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { KeyRound, MailCheck } from 'lucide-react';
import { Button, Field, Input } from '@shopnetic/ui';
import { requestResetLink, type PasswordProblem } from '../password-api';
import { forgotFormSchema, type ForgotFormValues } from '../password-schema';
import { useSingleSubmit } from '../use-single-submit';
import { AuthCard } from './auth-card';
import { FormAlert } from './form-alert';

/** RV-4. The answer never tells whether the address has an account. */
export function ForgotPasswordForm({ locale }: { locale: string }) {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotFormValues>({ resolver: zodResolver(forgotFormSchema), mode: 'onTouched' });

  const back = (
    <Link
      href={`/${locale}/login`}
      className="flex min-h-11 items-center justify-center text-sm font-medium text-primary hover:underline"
    >
      {t('password.backToSignIn')}
    </Link>
  );

  if (sentTo) {
    return (
      <AuthCard
        icon={MailCheck}
        title={t('password.sentTitle')}
        body={t('password.sentBody', { email: sentTo })}
        focusTitle
      >
        <div className="space-y-2">
          <Button variant="outline" className="min-h-11 w-full" onClick={() => setSentTo(null)}>
            {t('password.sendAgain')}
          </Button>
          {back}
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard icon={KeyRound} title={t('password.forgotTitle')} body={t('password.forgotBody')}>
      {problem ? <FormAlert>{t(`password.errors.${problem}`)}</FormAlert> : null}
      <form
        method="post"
        noValidate
        className="space-y-4"
        onSubmit={once(
          handleSubmit(async ({ email }) => {
            setProblem(null);
            const found = await requestResetLink(email);
            if (found) setProblem(found);
            else setSentTo(email);
          }),
        )}
      >
        <Field
          label={t('emailLabel')}
          htmlFor="email"
          error={errors.email ? t('emailInvalid') : undefined}
        >
          <Input
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            aria-invalid={errors.email ? true : undefined}
            {...register('email')}
          />
        </Field>
        <Button
          type="submit"
          loading={isSubmitting}
          loadingText={t('password.sending')}
          className="min-h-11 w-full"
        >
          {t('password.sendLink')}
        </Button>
      </form>
      {back}
    </AuthCard>
  );
}
