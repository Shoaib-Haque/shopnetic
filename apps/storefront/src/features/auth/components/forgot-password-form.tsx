'use client';

import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { emailSchema } from '@shopnetic/contracts';
import { Button, Field, Input } from '@shopnetic/ui';
import { authErrorKey, extractErrorCode } from '../error-copy';
import { postJson } from '../submit';
import { useSingleSubmit } from '../use-single-submit';

const formSchema = z.object({ email: emailSchema });

/** RV-4. The answer never tells whether the address has an account. */
export function ForgotPasswordForm() {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const news = useRef<HTMLParagraphElement>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    mode: 'onTouched',
  });

  // The form is gone: a screen reader goes on at the news.
  useEffect(() => {
    if (sentTo) news.current?.focus();
  }, [sentTo]);

  if (sentTo) {
    return (
      <div className="flex flex-col gap-4">
        <p ref={news} tabIndex={-1} className="break-words text-body-sm outline-none">
          {t('password.sent', { email: sentTo })}
        </p>
        <Button variant="outline" className="min-h-11" onClick={() => setSentTo(null)}>
          {t('password.sendAgain')}
        </Button>
      </div>
    );
  }

  return (
    <form
      method="post"
      noValidate
      className="flex flex-col gap-4"
      onSubmit={once(
        handleSubmit(async ({ email }) => {
          setError(null);
          const res = await postJson('/api/auth/forgot-password', { email });
          if (res.ok) setSentTo(email);
          else
            setError(
              res.status === 0 ? 'errors.network' : authErrorKey(extractErrorCode(res.body)),
            );
        }),
      )}
    >
      <p className="text-body-sm text-muted-foreground">{t('password.forgotIntro')}</p>
      <Field
        label={t('fields.email')}
        htmlFor="forgot-email"
        error={errors.email ? t('fields.emailInvalid') : undefined}
      >
        <Input
          id="forgot-email"
          type="email"
          autoComplete="email"
          invalid={Boolean(errors.email)}
          {...register('email')}
        />
      </Field>
      {error ? (
        <p className="text-body-sm text-destructive" role="alert">
          {t(error)}
        </p>
      ) : null}
      <Button type="submit" loading={isSubmitting} loadingText={t('password.sending')}>
        {t('password.sendLink')}
      </Button>
    </form>
  );
}
