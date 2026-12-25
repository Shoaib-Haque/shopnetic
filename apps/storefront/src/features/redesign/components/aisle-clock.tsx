'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

interface AisleClockProps {
  /** ISO timestamp to count down to; defaults to next local midnight. */
  targetAt?: string | null;
  className?: string;
}

function getRemaining(targetAt?: string | null): { h: string; m: string; s: string } {
  const now = new Date();
  let endMs: number;
  if (targetAt) {
    endMs = new Date(targetAt).getTime();
  } else {
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    endMs = midnight.getTime();
  }
  const diff = Math.max(0, Math.floor((endMs - now.getTime()) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return {
    h: String(h).padStart(2, '0'),
    m: String(m).padStart(2, '0'),
    s: String(s).padStart(2, '0'),
  };
}

/**
 * Large condensed countdown clock (plan/54 section 2, C2: aria-live="off" so
 * screen readers aren't interrupted every second).
 */
export function AisleClock({ targetAt, className }: AisleClockProps) {
  const t = useTranslations('catalog.redesign.clock');
  const [rem, setRem] = useState<{ h: string; m: string; s: string }>({
    h: '--',
    m: '--',
    s: '--',
  });

  useEffect(() => {
    setRem(getRemaining(targetAt));
    const timer = setInterval(() => {
      setRem(getRemaining(targetAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [targetAt]);

  return (
    <div className={`aisle-clock ${className ?? ''}`} aria-live="off" aria-label={t('label')}>
      <div>
        <span>{rem.h}</span>
        <small>{t('hours')}</small>
      </div>
      <div>
        <span>{rem.m}</span>
        <small>{t('minutes')}</small>
      </div>
      <div>
        <span>{rem.s}</span>
        <small>{t('seconds')}</small>
      </div>
    </div>
  );
}
