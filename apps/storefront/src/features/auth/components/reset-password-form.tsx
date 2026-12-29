'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { Button, Skeleton, buttonVariants } from '@shopnetic/ui';
import { authErrorKey, extractErrorCode } from '../error-copy';
import { resetFormSchema, type ResetFormValues } from '../password-schema';
import { markSignedOut } from '../session-store';
import { postJson, type SubmitResult } from '../submit';
import { useSingleSubmit } from '../use-single-submit';
import { PasswordField } from './password-field';

type View =
  | { kind: 'checking' }
  | { kind: 'form' }
  /** `text`: a key under `auth`. `unknown`: the check itself failed, the link may be fine. */
  | { kind: 'done' | 'dead' | 'unknown'; text: string };

const DEAD_LINK: Partial<Record<string, string>> = {
  PASSWORD_RESET_TOKEN_INVALID: 'password.linkInvalid',
  PASSWORD_RESET_TOKEN_ALREADY_USED: 'password.linkUsed',
  PASSWORD_RESET_TOKEN_EXPIRED: 'password.linkExpired',
};

function tokenOfAddress(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
}

function errorOf(res: SubmitResult): string {
  return res.status === 0 ? 'errors.network' : authErrorKey(extractErrorCode(res.body));
}

/** RV-4. The token stands after `#`, so no server log has it; it leaves the address at the end. */
export function ResetPasswordForm({ locale }: { locale: string }) {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const router = useRouter();
  const token = useRef('');
  const news = useRef<HTMLParagraphElement>(null);
  const [view, setView] = useState<View>({ kind: 'checking' });
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    reset: clearForm,
    formState: { errors, isSubmitting },
  } = useForm<ResetFormValues>({ resolver: zodResolver(resetFormSchema), mode: 'onTouched' });

  const end = useCallback((next: View) => {
    window.history.replaceState(null, '', window.location.pathname);
    setView(next);
  }, []);

  const check = useCallback(async () => {
    const asked = tokenOfAddress() || token.current;
    token.current = asked;
    setError(null);
    if (!asked) {
      setView({ kind: 'dead', text: 'password.linkInvalid' });
      return;
    }
    setView({ kind: 'checking' });
    const res = await postJson('/api/auth/reset-password/check', { token: asked });
    // Another link was opened in this tab meanwhile.
    if (token.current !== asked) return;
    const dead = DEAD_LINK[extractErrorCode(res.body) ?? ''];
    if (res.ok) setView({ kind: 'form' });
    else if (dead) end({ kind: 'dead', text: dead });
    else setView({ kind: 'unknown', text: errorOf(res) });
  }, [end]);

  useEffect(() => {
    // A second link opened in the same tab changes only the part after `#`: no new page load.
    const onHash = () => {
      if (!tokenOfAddress()) return;
      clearForm();
      void check();
    };
    void check();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [check, clearForm]);

  // The form is gone: a screen reader goes on at the news.
  useEffect(() => {
    news.current?.focus();
  }, [view]);

  if (view.kind === 'checking') {
    return (
      <div className="flex flex-col gap-4" role="status">
        <span className="sr-only">{t('password.checking')}</span>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }

  if (view.kind !== 'form') {
    return (
      <div className="flex flex-col gap-4">
        <p ref={news} tabIndex={-1} className="text-body-sm outline-none">
          {t(view.text)}
        </p>
        {view.kind === 'unknown' ? (
          <Button className="min-h-11" onClick={() => void check()}>
            {t('password.retry')}
          </Button>
        ) : (
          <Link
            href={`/${locale}/${view.kind === 'done' ? 'login' : 'forgot-password'}`}
            className={buttonVariants({ className: 'min-h-11' })}
          >
            {t(view.kind === 'done' ? 'login.submit' : 'password.newLink')}
          </Link>
        )}
      </div>
    );
  }

  return (
    <form
      method="post"
      noValidate
      className="flex flex-col gap-4"
      onSubmit={once(
        handleSubmit(async ({ newPassword }) => {
          setError(null);
          const res = await postJson('/api/auth/reset-password', {
            token: token.current,
            newPassword,
          });
          const code = extractErrorCode(res.body);
          const dead = DEAD_LINK[code ?? ''];
          if (res.ok) {
            end({ kind: 'done', text: 'password.done' });
            // This browser was signed out too: the header must know.
            markSignedOut();
            router.refresh();
          } else if (dead) {
            end({ kind: 'dead', text: dead });
          } else if (code === 'PASSWORD_BREACHED') {
            setFieldError(
              'newPassword',
              { type: 'server', message: 'breached' },
              { shouldFocus: true },
            );
          } else {
            setError(errorOf(res));
          }
        }),
      )}
    >
      <p className="text-body-sm text-muted-foreground">{t('password.resetIntro')}</p>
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
      <Button type="submit" loading={isSubmitting} loadingText={t('password.saving')}>
        {t('password.save')}
      </Button>
    </form>
  );
}
