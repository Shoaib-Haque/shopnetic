'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@shopnetic/ui';

const DAY_MS = 24 * 60 * 60 * 1000;

export function formatUtcDate(isoString: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(isoString),
    );
  } catch {
    return isoString.slice(0, 10);
  }
}

export function formatCountdownDuration(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const hms = [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
  return days > 0 ? `${days}d ${hms}` : hms;
}

export interface CampaignCountdownProps {
  targetAt: string;
  type: 'event' | 'flash';
  mode?: 'ends' | 'starts';
  refreshOnZero?: boolean;
  /** Landing page only (CM-T36): refresh again while the server still gives the old status. */
  retryRefresh?: boolean;
  locale: string;
  className?: string;
}

/**
 * Shared campaign countdown (plan/49 CM-T32):
 * - SSR and first client paint show the date (zero hydration mismatch).
 * - Screen readers announce the end/start date once via `aria-label`; ticking text is `aria-hidden`.
 * - Flash sales always show the live clock; events show it in the last 24 hours.
 * - At 0 it shows "Ended" and with `refreshOnZero` calls `router.refresh()` once after 0–5s;
 *   with `retryRefresh` also every 30s after that, at most 5 times (CM-T36).
 */
export function CampaignCountdown({
  targetAt,
  type,
  mode = 'ends',
  refreshOnZero = false,
  retryRefresh = false,
  locale,
  className,
}: CampaignCountdownProps) {
  const t = useTranslations('catalog.campaigns.countdown');
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [nowMs, setNowMs] = useState(0);
  const refreshedRef = useRef(false);
  const routerRef = useRef(router);
  routerRef.current = router;

  const targetMs = Date.parse(targetAt);
  const dateLabel = formatUtcDate(targetAt, locale);
  const staticLabel = t(mode === 'starts' ? 'startsOn' : 'endsOn', { date: dateLabel });

  useEffect(() => {
    setMounted(true);
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [targetAt]);

  const remainingMs = mounted && Number.isFinite(targetMs) ? targetMs - nowMs : 0;
  const reachedZero = mounted && Number.isFinite(targetMs) && remainingMs <= 0;

  useEffect(() => {
    refreshedRef.current = false;
  }, [targetAt, mode]);

  useEffect(() => {
    if (!reachedZero || !refreshOnZero || refreshedRef.current) return;
    refreshedRef.current = true;
    const delayMs = Math.floor(Math.random() * 5000);
    let retryInterval: ReturnType<typeof setInterval> | null = null;
    let retries = 0;

    const timeout = setTimeout(() => {
      routerRef.current.refresh();
      if (!retryRefresh) return;
      retryInterval = setInterval(() => {
        retries += 1;
        routerRef.current.refresh();
        if (retries >= 5 && retryInterval !== null) {
          clearInterval(retryInterval);
          retryInterval = null;
        }
      }, 30_000);
    }, delayMs);

    return () => {
      clearTimeout(timeout);
      if (retryInterval !== null) {
        clearInterval(retryInterval);
      }
    };
  }, [reachedZero, refreshOnZero, retryRefresh, targetAt, mode]);

  let visibleText = staticLabel;
  if (reachedZero) {
    visibleText = t(mode === 'starts' ? 'started' : 'ended');
  } else if (mounted && Number.isFinite(targetMs)) {
    const showClock = type === 'flash' || mode === 'starts' || remainingMs <= DAY_MS;
    if (showClock) {
      const time = formatCountdownDuration(remainingMs);
      if (mode === 'starts') {
        visibleText = t('startsIn', { time });
      } else if (type === 'flash') {
        visibleText = t('flashEndsIn', { time });
      } else {
        visibleText = t('endsIn', { time });
      }
    }
  }

  return (
    <time
      dateTime={targetAt}
      aria-label={staticLabel}
      className={cn('inline-block text-caption font-medium text-warning', className)}
    >
      <span aria-hidden="true">{visibleText}</span>
    </time>
  );
}
