'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type MyCash } from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge } from '@shopnetic/ui';
import { fetchMyCash } from './api';
import { deliveryErrorKey, type DeliveryErrorKey } from './error-copy';
import { LocalTime } from './local-time';

/** The cash a delivery staff member still has (plan/42 section 8, OL-6). */
export function CashPanel({
  locale,
  onTotal,
}: {
  locale: string;
  onTotal: (totalMinor: number) => void;
}) {
  const t = useTranslations('deliveries');
  const [cash, setCash] = useState<MyCash | null>(null);
  const [error, setError] = useState<DeliveryErrorKey | null>(null);
  const requestNo = useRef(0);
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);

  const load = useCallback(async (): Promise<void> => {
    const no = ++requestNo.current;
    setCash(null);
    setError(null);
    try {
      const result = await fetchMyCash();
      if (no !== requestNo.current) return;
      setCash(result);
      onTotal(result.totalMinor);
    } catch (err: unknown) {
      if (no === requestNo.current) setError(deliveryErrorKey(err));
    }
  }, [onTotal]);

  useEffect(() => {
    void load();
    return () => {
      requestNo.current += 1;
    };
  }, [load]);

  if (error) {
    return (
      <div
        role="alert"
        className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
      >
        <p className="text-sm text-destructive">{t(`errors.${error}`)}</p>
        <Button variant="outline" onClick={() => void load()} className="min-h-11">
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!cash) {
    return (
      <div className="space-y-3" role="status" aria-label={t('cash.loading')}>
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="space-y-1 rounded-xl border bg-card p-4 shadow-sm">
        <h2 className="text-sm text-muted-foreground">{t('cash.title')}</h2>
        <p className="text-3xl font-semibold tabular-nums">{money(cash.totalMinor)}</p>
        <p className="text-sm text-muted-foreground">
          {cash.parcelCount === 0
            ? t('cash.empty')
            : `${t('cash.parcels', { count: cash.parcelCount })} · ${t('cash.hint')}`}
        </p>
      </div>
      {cash.parcels.length > 0 ? (
        <ul className="divide-y rounded-xl border bg-card px-4 shadow-sm">
          {cash.parcels.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-3 py-3 text-sm">
              <span className="min-w-0 break-words">
                <span className="font-mono font-semibold">{p.orderNumber}</span>
                <span className="block text-muted-foreground">
                  {p.shopName} · <LocalTime iso={p.collectedAt} locale={locale} />
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{money(p.amountMinor)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {cash.parcels.length < cash.parcelCount ? (
        <p className="text-xs text-muted-foreground">
          {t('cash.more', { count: cash.parcels.length })}
        </p>
      ) : null}
      {cash.handins.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">{t('cash.history')}</h2>
          <ul className="divide-y rounded-xl border bg-card px-4 shadow-sm">
            {cash.handins.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <span className="text-muted-foreground">
                  <LocalTime iso={h.createdAt} locale={locale} />
                </span>
                <span className="font-semibold tabular-nums">{money(h.receivedMinor)}</span>
                <StatusBadge tone={h.differenceMinor === 0 ? 'success' : 'warning'}>
                  {h.differenceMinor === 0
                    ? t('cash.exact')
                    : t(h.differenceMinor < 0 ? 'cash.short' : 'cash.over', {
                        amount: money(Math.abs(h.differenceMinor)),
                      })}
                </StatusBadge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
