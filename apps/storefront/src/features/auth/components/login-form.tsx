'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useFormatter, useTranslations } from 'next-intl';
import {
  deletionScheduledErrorSchema,
  loginRequestSchema,
  type LoginRequest,
} from '@shopnetic/contracts';
import { Button, Field, Input, PasswordInput } from '@shopnetic/ui';
import { postJson } from '../submit';
import { authErrorKey, extractErrorCode } from '../error-copy';
import { ResendVerification } from './resend-verification';
import { loadSession } from '../session-store';
import { cartStore } from '@/features/cart/cart-store';

/** `next` is already validated server-side (`safeNextPath`). */
export function LoginForm({ locale, next }: { locale: string; next?: string }) {
  const t = useTranslations('auth');
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  /** plan/43 BM-D4: the account is set to be deleted on this date; ask before signing in. */
  const [deletionDueAt, setDeletionDueAt] = useState<string | null>(null);
  // The typed details, kept only while the keep-or-go-back question is open.
  const pending = useRef<LoginRequest | null>(null);
  const format = useFormatter();

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<LoginRequest>({ resolver: zodResolver(loginRequestSchema), mode: 'onTouched' });

  async function signIn(values: LoginRequest): Promise<void> {
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    setNeedsVerification(false);
    const res = await postJson('/api/auth/login', values);
    setSubmitting(false);

    if (res.ok) {
      pending.current = null;
      setDeletionDueAt(null);
      // Header islands keep their session in memory across soft navigation — re-read it.
      void loadSession(true);
      void cartStore.refetchSummary();
      router.replace(next ?? `/${locale}`);
      router.refresh();
      return;
    }
    const scheduled = deletionScheduledErrorSchema.safeParse(res.body);
    if (scheduled.success) {
      pending.current = { email: values.email, password: values.password };
      setDeletionDueAt(scheduled.data.error.deletionDueAt);
      return;
    }
    const code = extractErrorCode(res.body);
    if (code === 'EMAIL_NOT_VERIFIED') setNeedsVerification(true);
    setFormError(res.status === 0 ? t('errors.network') : t(authErrorKey(code)));
  }

  function goBack(): void {
    pending.current = null;
    setDeletionDueAt(null);
    setFormError(null);
  }

  if (deletionDueAt) {
    return (
      <div
        className="flex w-full flex-col gap-4"
        role="region"
        aria-labelledby="keep-account-title"
      >
        <h2 id="keep-account-title" className="text-lg font-semibold">
          {t('keepAccount.title')}
        </h2>
        <p className="text-body-sm">
          {t('keepAccount.body', {
            date: format.dateTime(new Date(deletionDueAt), { dateStyle: 'long', timeZone: 'UTC' }),
          })}
        </p>
        {formError ? (
          <p className="text-body-sm text-destructive" role="alert">
            {formError}
          </p>
        ) : null}
        <Button
          loading={submitting}
          loadingText={t('login.submitting')}
          disabled={submitting}
          onClick={() => {
            const values = pending.current;
            if (values) void signIn({ ...values, keepAccount: true });
          }}
          className="min-h-11"
        >
          {t('keepAccount.confirm')}
        </Button>
        <Button variant="outline" onClick={goBack} disabled={submitting} className="min-h-11">
          {t('keepAccount.back')}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <form
        method="post"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((values) => signIn(values))}
      >
        <Field
          label={t('fields.email')}
          htmlFor="login-email"
          error={errors.email ? t('fields.emailInvalid') : undefined}
        >
          <Input
            id="login-email"
            type="email"
            autoComplete="email"
            invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </Field>

        <Field
          label={t('fields.password')}
          htmlFor="login-password"
          error={errors.password ? t('fields.passwordRequired') : undefined}
        >
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            invalid={Boolean(errors.password)}
            showLabel={t('fields.showPassword')}
            hideLabel={t('fields.hidePassword')}
            {...register('password')}
          />
        </Field>
        <Link
          href={`/${locale}/forgot-password`}
          className="-my-2 inline-flex min-h-11 items-center self-start text-body-sm font-medium text-primary underline"
        >
          {t('password.forgotLink')}
        </Link>

        {formError ? (
          <p className="text-body-sm text-destructive" role="alert">
            {formError}
          </p>
        ) : null}

        <Button type="submit" loading={submitting} loadingText={t('login.submitting')}>
          {t('login.submit')}
        </Button>
      </form>

      {needsVerification ? (
        <div className="border-t border-border pt-4">
          <p className="mb-2 text-body-sm text-muted-foreground">{t('login.resendPrompt')}</p>
          <ResendVerification defaultEmail={getValues('email') ?? ''} />
        </div>
      ) : null}
    </div>
  );
}
