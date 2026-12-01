'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { formatMoney, type CheckoutPointsView } from '@shopnetic/contracts';
import { Button, Input } from '@shopnetic/ui';

export interface CheckoutPointsProps {
  points: CheckoutPointsView;
  currency: string;
  locale: string;
  busy: boolean;
  isOffline: boolean;
  error: string | null;
  onSetPoints: (points: number) => Promise<boolean>;
}

/**
 * plan/34 LP4, LP7: "Use points" under the promo code. Pre-filled with the most points this cart
 * can take (steps of 100, from 500, up to half the items). 100 points = $1.
 */
export function CheckoutPoints({
  points,
  currency,
  locale,
  busy,
  isOffline,
  error,
  onSetPoints,
}: CheckoutPointsProps) {
  const t = useTranslations('checkout.points');
  const [value, setValue] = useState(String(points.maxUsable || ''));
  const [localError, setLocalError] = useState<string | null>(null);

  // Follow the cart: a new limit refills the box while nothing is applied.
  useEffect(() => {
    if (points.applied === 0) setValue(points.maxUsable > 0 ? String(points.maxUsable) : '');
  }, [points.maxUsable, points.applied]);

  const money = (n: number) => formatMoney(n, currency, locale);
  const lowered = points.requested > points.applied;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || isOffline) return;
    const n = Number(value.trim());
    if (!Number.isInteger(n) || n <= 0 || n % points.step !== 0) {
      setLocalError(t('stepError', { step: points.step }));
      return;
    }
    if (n > points.maxUsable) {
      setLocalError(t('overError', { max: points.maxUsable }));
      return;
    }
    setLocalError(null);
    await onSetPoints(n);
  };

  const shownError = localError ?? error;

  return (
    <div className="space-y-2 border-b border-border pb-4" data-testid="checkout-points">
      <div className="flex items-center justify-between gap-2 text-caption">
        <span className="font-semibold text-foreground">{t('heading')}</span>
        <span className="text-muted-foreground">
          {t('balance', { points: points.balance, value: money(points.balance) })}
        </span>
      </div>

      {points.applied > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success-muted px-3 py-1 text-caption font-semibold text-success">
            <span>{t('applied', { points: points.applied, value: money(points.applied) })}</span>
            <button
              type="button"
              disabled={busy || isOffline}
              aria-label={t('remove')}
              onClick={() => void onSetPoints(0)}
              className="-my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-success/20 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
          {lowered && (
            <p className="w-full text-caption text-muted-foreground">
              {t('lowered', { points: points.applied })}
            </p>
          )}
        </div>
      ) : points.balance < points.minBalance ? (
        <p className="text-caption text-muted-foreground">
          {t('belowMinimum', { min: points.minBalance })}
        </p>
      ) : points.maxUsable === 0 ? (
        <p className="text-caption text-muted-foreground">{t('nothingFits')}</p>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex gap-2">
          <label htmlFor="checkout-points-input" className="sr-only">
            {t('label')}
          </label>
          <Input
            id="checkout-points-input"
            inputMode="numeric"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setLocalError(null);
            }}
            disabled={busy || isOffline}
            aria-invalid={Boolean(shownError)}
            className="h-11 min-h-[44px] flex-1"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={busy || isOffline || !value.trim()}
            loading={busy}
            className="h-11 min-h-[44px] shrink-0 px-4"
          >
            {busy ? t('applying') : t('apply')}
          </Button>
        </form>
      )}

      {points.applied === 0 && points.maxUsable > 0 && (
        <p className="text-caption text-muted-foreground">
          {t('hint', { max: points.maxUsable, value: money(points.maxUsable) })}
        </p>
      )}

      {points.expiring && (
        <p className="text-caption font-medium text-warning">
          {t('expiring', {
            points: points.expiring.points,
            date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(
              new Date(points.expiring.expiresAt),
            ),
          })}
        </p>
      )}

      {shownError && (
        <p role="alert" className="text-caption font-medium text-destructive">
          {shownError}
        </p>
      )}
    </div>
  );
}
