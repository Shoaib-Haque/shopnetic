'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Bell, BellRing } from 'lucide-react';
import { campaignReminderStateSchema, type CampaignReminderState } from '@shopnetic/contracts';
import { Button, Spinner } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';

function parseReminderState(raw: unknown): CampaignReminderState | null {
  const direct = campaignReminderStateSchema.safeParse(raw);
  if (direct.success) return direct.data;
  if (raw && typeof raw === 'object' && 'data' in raw) {
    const nested = campaignReminderStateSchema.safeParse(raw.data);
    if (nested.success) return nested.data;
  }
  return null;
}

export interface RemindMeButtonProps {
  slug: string;
  locale: string;
}

/**
 * plan/49 CM-T35: buyer "Remind me" toggle for a scheduled campaign.
 * Guests are sent to sign in and back to this campaign page.
 */
export function RemindMeButton({ slug, locale }: RemindMeButtonProps) {
  const t = useTranslations('catalog.campaigns.remindMe');
  const router = useRouter();
  const session = useSession();

  const [loading, setLoading] = useState(session.status !== 'anon');
  const [reminded, setReminded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    // Not known yet: the button waits, or a signed-in buyer would be sent to sign in.
    if (session.status === 'loading') return;
    if (session.status === 'anon') {
      setLoading(false);
      setReminded(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);

    void (async () => {
      try {
        const res = await fetch(`/api/campaigns/${encodeURIComponent(slug)}/reminder`, {
          method: 'GET',
          credentials: 'same-origin',
        });
        if (cancelled) return;
        if (res.status === 401) {
          setReminded(false);
          return;
        }
        if (!res.ok) {
          return;
        }
        const raw: unknown = await res.json();
        const parsed = parseReminderState(raw);
        if (parsed) {
          setReminded(parsed.reminded);
        }
      } catch {
        // Leave button usable; user can retry via click.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [slug, session.status]);

  function redirectToLogin() {
    const nextPath =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : `/${locale}/campaigns/${slug}`;
    router.push(`/${locale}/login?next=${encodeURIComponent(nextPath)}`);
  }

  async function handleToggle() {
    if (inFlightRef.current || loading) return;

    if (session.status !== 'user') {
      redirectToLogin();
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setErrorMsg(null);

    const method = reminded ? 'DELETE' : 'PUT';
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(slug)}/reminder`, {
        method,
        credentials: 'same-origin',
        ...(method === 'PUT'
          ? { headers: { 'Content-Type': 'application/json' }, body: '{}' }
          : {}),
      });

      if (res.status === 401) {
        redirectToLogin();
        return;
      }

      if (res.status === 409) {
        setErrorMsg(t('closed'));
        router.refresh();
        return;
      }

      if (!res.ok) {
        setErrorMsg(t('error'));
        return;
      }

      const raw: unknown = await res.json();
      const parsed = parseReminderState(raw);
      if (parsed) {
        setReminded(parsed.reminded);
      } else {
        setReminded(!reminded);
      }
    } catch {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setErrorMsg(isOffline ? t('offline') : t('error'));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant={reminded ? 'primary' : 'outline'}
        size="sm"
        disabled={loading || busy}
        aria-pressed={reminded}
        aria-busy={loading || busy}
        onClick={() => void handleToggle()}
        className="min-h-11 gap-1.5"
      >
        {busy || loading ? (
          <Spinner />
        ) : reminded ? (
          <BellRing className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Bell className="h-4 w-4" aria-hidden="true" />
        )}
        <span>{reminded ? t('set') : t('label')}</span>
      </Button>
      {errorMsg && (
        <p className="text-caption text-danger" role="alert">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
