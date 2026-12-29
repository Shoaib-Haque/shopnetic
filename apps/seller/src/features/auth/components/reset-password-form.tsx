'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslations } from 'next-intl';
import { CheckCircle2, KeyRound, Link2Off, WifiOff } from 'lucide-react';
import { Button, Skeleton, buttonVariants } from '@shopnetic/ui';
import {
  checkResetLink,
  isLinkProblem,
  resetPassword,
  type LinkProblem,
  type PasswordProblem,
} from '../password-api';
import { resetFormSchema, type ResetFormValues } from '../password-schema';
import { useSingleSubmit } from '../use-single-submit';
import { AuthCard } from './auth-card';
import { FormAlert } from './form-alert';
import { PasswordField } from './password-field';

type View =
  | { kind: 'checking' | 'form' | 'done' }
  | { kind: 'dead'; problem: LinkProblem }
  /** The check itself failed: the link may be fine. */
  | { kind: 'unknown'; problem: PasswordProblem };

function tokenOfAddress(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';
}

/** RV-4. The token stands after `#`, so no server log has it; it leaves the address at the end. */
export function ResetPasswordForm({ locale }: { locale: string }) {
  const t = useTranslations('auth');
  const once = useSingleSubmit();
  const router = useRouter();
  const token = useRef('');
  const [view, setView] = useState<View>({ kind: 'checking' });
  const [problem, setProblem] = useState<PasswordProblem | null>(null);
  const {
    register,
    handleSubmit,
    setError,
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
    setProblem(null);
    if (!asked) {
      setView({ kind: 'dead', problem: 'linkInvalid' });
      return;
    }
    setView({ kind: 'checking' });
    const found = await checkResetLink(asked);
    // Another link was opened in this tab meanwhile.
    if (token.current !== asked) return;
    if (!found) setView({ kind: 'form' });
    else if (isLinkProblem(found)) end({ kind: 'dead', problem: found });
    else setView({ kind: 'unknown', problem: found });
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

  if (view.kind === 'checking') {
    return (
      <AuthCard icon={KeyRound} title={t('password.resetTitle')} body={t('password.checking')}>
        <div className="space-y-4" aria-hidden data-testid="reset-checking">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </AuthCard>
    );
  }

  if (view.kind === 'done') {
    return (
      <AuthCard
        icon={CheckCircle2}
        title={t('password.doneTitle')}
        body={t('password.doneBody')}
        focusTitle
      >
        <Link
          href={`/${locale}/login`}
          className={buttonVariants({ className: 'min-h-11 w-full' })}
        >
          {t('signIn')}
        </Link>
      </AuthCard>
    );
  }

  if (view.kind === 'dead') {
    return (
      <AuthCard
        icon={Link2Off}
        title={t(`password.${view.problem}Title`)}
        body={t(`password.errors.${view.problem}`)}
        focusTitle
      >
        <Link
          href={`/${locale}/forgot-password`}
          className={buttonVariants({ className: 'min-h-11 w-full' })}
        >
          {t('password.newLink')}
        </Link>
      </AuthCard>
    );
  }

  if (view.kind === 'unknown') {
    return (
      <AuthCard
        icon={WifiOff}
        title={t('password.checkFailedTitle')}
        body={t(`password.errors.${view.problem}`)}
        focusTitle
      >
        <Button className="min-h-11 w-full" onClick={() => void check()}>
          {t('password.retry')}
        </Button>
      </AuthCard>
    );
  }

  return (
    <AuthCard icon={KeyRound} title={t('password.resetTitle')} body={t('password.resetBody')}>
      {problem ? <FormAlert>{t(`password.errors.${problem}`)}</FormAlert> : null}
      <form
        method="post"
        noValidate
        className="space-y-4"
        onSubmit={once(
          handleSubmit(async ({ newPassword }) => {
            setProblem(null);
            const found = await resetPassword(token.current, newPassword);
            if (!found) {
              end({ kind: 'done' });
              // This browser was signed out too: the frame around the page must know.
              router.refresh();
            } else if (isLinkProblem(found)) {
              end({ kind: 'dead', problem: found });
            } else if (found === 'breached') {
              setError('newPassword', { type: 'server', message: found }, { shouldFocus: true });
            } else {
              setProblem(found);
            }
          }),
        )}
      >
        <PasswordField
          id="new-password"
          label={t('password.new')}
          hint={t('password.hint')}
          autoComplete="new-password"
          autoFocus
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
          className="min-h-11 w-full"
        >
          {t('password.save')}
        </Button>
      </form>
    </AuthCard>
  );
}
