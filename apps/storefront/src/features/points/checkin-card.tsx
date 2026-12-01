'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { CalendarCheck } from 'lucide-react';
import {
  CHECKIN_STREAK_DAYS,
  apiErrorSchema,
  pointsCheckinResultSchema,
  type PointsCheckinState,
} from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';

const resultEnvelope = z.object({ data: pointsCheckinResultSchema });

/**
 * plan/34 C6b CI1: "Check in" once a day for 5 points; day 7 in a row gives 50 more. The dots show
 * the streak; a missed day starts again at 1.
 */
export function CheckinCard({
  state,
  onCheckedIn,
}: {
  state: PointsCheckinState;
  onCheckedIn: () => void;
}) {
  const t = useTranslations('common.points.checkin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const checkIn = async () => {
    if (busyRef.current || state.checkedInToday) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError(t('errors.offline'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/points/check-in', { method: 'POST' });
      const raw: unknown = await res.json().catch(() => null);
      if (res.ok) {
        const parsed = resultEnvelope.safeParse(raw);
        if (parsed.success) {
          notify.saved(
            t('done', { points: parsed.data.data.points, day: parsed.data.data.streakDay }),
          );
        }
        onCheckedIn();
        return;
      }
      const err = apiErrorSchema.safeParse(raw);
      if (err.success && err.data.error.code === 'CHECKIN_DONE') {
        onCheckedIn();
        return;
      }
      setError(
        err.success && err.data.error.code === 'BUYER_BLOCKED'
          ? t('errors.buyerBlocked')
          : res.status >= 500
            ? t('errors.server')
            : t('errors.generic'),
      );
    } catch {
      setError(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? t('errors.offline')
          : t('errors.server'),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-card border border-border bg-surface p-5 shadow-1 space-y-3"
      data-testid="checkin-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CalendarCheck className="h-6 w-6 text-primary" aria-hidden="true" />
          <div>
            <h2 className="font-semibold">{t('title')}</h2>
            <p className="text-sm text-muted-foreground">
              {state.checkedInToday
                ? t('comeBack', { points: state.nextPoints })
                : t('today', { points: state.nextPoints })}
            </p>
          </div>
        </div>
        <Button
          className="min-h-11"
          onClick={() => void checkIn()}
          loading={busy}
          disabled={busy || state.checkedInToday}
        >
          {state.checkedInToday ? t('checkedIn') : busy ? t('checkingIn') : t('checkIn')}
        </Button>
      </div>
      <ol className="flex gap-1.5" aria-label={t('streak', { day: state.streakDay })}>
        {Array.from({ length: CHECKIN_STREAK_DAYS }, (_, i) => i + 1).map((d) => (
          <li
            key={d}
            className={`flex h-8 flex-1 items-center justify-center rounded-control text-caption font-semibold ${
              d <= state.streakDay
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {d === CHECKIN_STREAK_DAYS ? t('bonusDay') : d}
          </li>
        ))}
      </ol>
      <p className="text-caption text-muted-foreground">{t('rules')}</p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
