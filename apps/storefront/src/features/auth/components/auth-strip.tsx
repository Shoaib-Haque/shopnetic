'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SessionUser } from '@shopnetic/contracts';
import { LogoutButton } from './logout-button';

type State = { status: 'loading' } | { status: 'anon' } | { status: 'user'; user: SessionUser };

/**
 * Per-viewer sign-in state in the header's dark band. A client island so the
 * page it sits on stays static/ISR (plan/CODING-RULES.md section C5) — this is
 * not indexable content.
 */
export function AuthStrip({ locale }: { locale: string }) {
  const t = useTranslations('common.account');
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    void fetch('/api/auth/session')
      .then((r) => r.json())
      .then((body: { data?: { user?: SessionUser | null } }) => {
        if (!active) return;
        const user = body.data?.user ?? null;
        setState(user ? { status: 'user', user } : { status: 'anon' });
      })
      .catch(() => active && setState({ status: 'anon' }));
    return () => {
      active = false;
    };
  }, []);

  if (state.status === 'loading') {
    // Same footprint as the loaded state — no header reflow (section C5).
    return (
      <span className="flex h-10 w-28 flex-col justify-center gap-1.5" aria-hidden="true">
        <span className="h-2.5 w-20 animate-pulse rounded bg-background/20" />
        <span className="h-3 w-14 animate-pulse rounded bg-background/30" />
      </span>
    );
  }

  if (state.status === 'user') {
    const name = state.user.email.split('@')[0] ?? state.user.email;
    return (
      <div className="flex items-center gap-3">
        <span className="hidden flex-col leading-tight sm:flex">
          <span className="max-w-40 truncate text-xs text-background/80">
            {t('greetingUser', { name })}
          </span>
          <span className="text-sm font-bold">{t('accountLabel')}</span>
        </span>
        <LogoutButton className="border-background/40 bg-transparent text-background hover:bg-background/10" />
      </div>
    );
  }

  return (
    <Link
      href={`/${locale}/login`}
      className="flex flex-col rounded px-1.5 py-1 leading-tight ring-1 ring-transparent transition hover:ring-background/60 focus-visible:outline-none focus-visible:ring-background"
    >
      <span className="text-xs text-background/80">{t('greetingGuest')}</span>
      <span className="text-sm font-bold">{t('accountLabel')}</span>
    </Link>
  );
}
