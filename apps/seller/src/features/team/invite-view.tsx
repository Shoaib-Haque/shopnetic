'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Users } from 'lucide-react';
import type { SellerTeamInvitePreview } from '@shopnetic/contracts';
import { Button, buttonVariants, notify } from '@shopnetic/ui';
import { LoginForm } from '@/features/auth/components/login-form';
import { signOutOfPortal } from '@/features/auth/sign-out';
import { TeamApiError, acceptInvite, teamErrorKey } from './team-api';
import { inviteProblemOf, type InviteProblem } from './invite-state';

/** The page behind the link of an invite email (plan/53 SD6). */
export function InviteView({
  locale,
  token,
  preview,
  problem,
  signedInAs,
  registerUrl,
}: {
  locale: string;
  token: string;
  preview: SellerTeamInvitePreview | null;
  problem: InviteProblem | null;
  signedInAs: string | null;
  registerUrl: string;
}) {
  const t = useTranslations('team.invitePage');
  const tTeam = useTranslations('team');
  const format = useFormatter();
  const router = useRouter();
  const [found, setFound] = useState<InviteProblem | null>(null);
  const [busy, setBusy] = useState<'accept' | 'signOut' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloading, startReload] = useTransition();
  const running = useRef(false);

  const shown = problem ?? found;

  async function once(kind: 'accept' | 'signOut', work: () => Promise<void>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    setError(null);
    try {
      await work();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  const accept = () =>
    once('accept', async () => {
      try {
        await acceptInvite(token);
        notify.saved(t('joined', { shop: preview?.shopName ?? '' }));
        // `replace`: the link with its token leaves the history.
        router.replace(`/${locale}/dashboard`);
        router.refresh();
      } catch (err: unknown) {
        const next = err instanceof TeamApiError ? inviteProblemOf(err.code) : null;
        if (next) setFound(next);
        else setError(tTeam(`errors.${teamErrorKey(err)}`));
      }
    });

  const signOut = () =>
    once('signOut', async () => {
      try {
        await signOutOfPortal();
      } catch {
        setError(t(navigator.onLine ? 'signOutFailed' : 'signOutOffline'));
        return;
      }
      setFound(null);
      router.refresh();
    });

  const alert = error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;

  if (shown === 'unavailable') {
    return (
      <Card title={t('unavailable.title')} body={t('unavailable.body')}>
        <Button
          className="min-h-11"
          loading={reloading}
          disabled={reloading}
          onClick={() => startReload(() => router.refresh())}
        >
          {tTeam('retry')}
        </Button>
      </Card>
    );
  }

  if (shown === 'wrongAccount') {
    return (
      <Card
        title={t('wrongAccount.title')}
        body={t('wrongAccount.body', { email: preview?.email ?? '', current: signedInAs ?? '' })}
      >
        {alert}
        <Button
          className="min-h-11"
          loading={busy === 'signOut'}
          disabled={busy !== null}
          onClick={() => void signOut()}
        >
          {t('signOut')}
        </Button>
      </Card>
    );
  }

  if (shown || !preview) {
    const kind = shown ?? 'invalid';
    return (
      <Card title={t(`${kind}.title`)} body={t(`${kind}.body`)}>
        {kind === 'accepted' || kind === 'hasShop' ? (
          <Link href={`/${locale}`} className={buttonVariants({ className: 'min-h-11' })}>
            {t('openPortal')}
          </Link>
        ) : null}
      </Card>
    );
  }

  const expires = (
    <p className="text-xs text-muted-foreground">
      {t('expires', {
        date: format.dateTime(new Date(preview.expiresAt), {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }),
      })}
    </p>
  );
  const title = t('title', { shop: preview.shopName });
  const body = t('body', { role: tTeam(`roles.${preview.role}`), email: preview.email });

  if (!signedInAs) {
    return (
      <>
        <Card title={title} body={body}>
          {expires}
        </Card>
        <LoginForm
          locale={locale}
          returnTo={`/${locale}/team-invite?token=${encodeURIComponent(token)}`}
          invitedEmail={preview.email}
        />
        <div className="mx-auto w-full max-w-md space-y-3 px-4 pb-12 text-center">
          <p className="break-words text-sm text-muted-foreground">
            {t('noAccount', { email: preview.email })}
          </p>
          <a
            href={registerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: 'outline', className: 'min-h-11' })}
          >
            {t('createAccount')}
          </a>
        </div>
      </>
    );
  }

  return (
    <Card title={title} body={body}>
      {expires}
      {alert}
      <Button
        className="min-h-11"
        loading={busy === 'accept'}
        disabled={busy !== null}
        onClick={() => void accept()}
      >
        {t('accept')}
      </Button>
    </Card>
  );
}

function Card({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-md px-4 pt-12" data-testid="team-invite-card">
      <div className="space-y-4 rounded-xl border border-border bg-card p-6 text-center shadow-sm sm:p-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Users className="h-6 w-6" aria-hidden />
        </div>
        <h1 className="break-words text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        <p className="break-words text-sm text-muted-foreground">{body}</p>
        {children}
      </div>
    </div>
  );
}
