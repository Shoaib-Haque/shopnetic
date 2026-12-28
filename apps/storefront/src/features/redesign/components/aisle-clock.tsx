'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRefreshAtZero } from '@/features/campaigns/use-refresh-at-zero';

interface AisleClockProps {
  /** ISO time the campaign ends. */
  targetAt: string;
  /** Campaign page: refresh again while the server still gives the old status (plan/49 CM-T36). */
  retryRefresh?: boolean;
  className?: string;
}

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * Large condensed countdown clock (plan/54 section 2, C2: aria-live="off" so screen readers aren't
 * interrupted every second). At zero it says "Ended" and the page refreshes itself (L9).
 */
export function AisleClock({ targetAt, retryRefresh = false, className }: AisleClockProps) {
  const t = useTranslations('catalog.redesign.clock');
  const tCountdown = useTranslations('catalog.campaigns.countdown');
  // Null until mounted: the server's clock is not the visitor's.
  const [seconds, setSeconds] = useState<number | null>(null);

  useEffect(() => {
    const tick = () =>
      setSeconds(Math.max(0, Math.floor((Date.parse(targetAt) - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [targetAt]);

  const ended = seconds === 0;
  useRefreshAtZero({
    reachedZero: ended,
    refresh: true,
    retry: retryRefresh,
    resetKey: targetAt,
  });

  if (ended) return <p className={`aisle-clock ${className ?? ''}`}>{tCountdown('ended')}</p>;

  return (
    <div className={`aisle-clock ${className ?? ''}`} aria-live="off" aria-label={t('label')}>
      <div>
        <span>{seconds === null ? '--' : two(Math.floor(seconds / 3600))}</span>
        <small>{t('hours')}</small>
      </div>
      <div>
        <span>{seconds === null ? '--' : two(Math.floor((seconds % 3600) / 60))}</span>
        <small>{t('minutes')}</small>
      </div>
      <div>
        <span>{seconds === null ? '--' : two(seconds % 60)}</span>
        <small>{t('seconds')}</small>
      </div>
    </div>
  );
}
