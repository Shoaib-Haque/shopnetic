'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  adminBuyerWalletViewSchema,
  formatMoney,
  type AdminBuyerWalletView,
} from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/**
 * plan/47 RT4 (RT-T22): the buyer's wallet on the admin buyer page: balance, open cash-out and the
 * latest entries. `cashoutsPath` is null for staff without `wallet:manage`.
 */
export function BuyerWalletCard({
  buyerId,
  locale,
  cashoutsPath,
}: {
  buyerId: string;
  locale: string;
  cashoutsPath: string | null;
}) {
  const t = useTranslations('buyers.wallet');
  const [data, setData] = useState<AdminBuyerWalletView | null>(null);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError('offline');
      return;
    }
    try {
      const raw = await adminApi<unknown>(`/buyers/${encodeURIComponent(buyerId)}/wallet`);
      const parsed = adminBuyerWalletViewSchema.safeParse(raw);
      if (parsed.success) setData(parsed.data);
      else setError('failed');
    } catch (err: unknown) {
      setError(err instanceof AdminApiError && err.code === 'OFFLINE' ? 'offline' : 'failed');
    }
  }, [buyerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-4 shadow-sm"
      data-testid="buyer-wallet"
    >
      <h2 className="font-semibold">{t('title')}</h2>
      {error ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="text-destructive">{t(`errors.${error}`)}</p>
          <Button variant="outline" onClick={() => void load()} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : !data ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <>
          <p className="text-lg font-semibold tabular-nums">
            {t('balance', { balance: money(data.balanceMinor) })}
          </p>
          {data.openCashout ? (
            <p className="rounded-md bg-muted/50 p-2 text-sm">
              {t('openCashout', {
                amount: money(data.openCashout.amountMinor),
                date: date(data.openCashout.createdAt),
              })}{' '}
              {cashoutsPath ? (
                <Link
                  href={`${cashoutsPath}?target=${encodeURIComponent(data.openCashout.id)}`}
                  className="underline underline-offset-2"
                >
                  {t('openCashoutLink')}
                </Link>
              ) : null}
            </p>
          ) : null}
          {data.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('none')}</p>
          ) : (
            <ul className="divide-y text-sm">
              {data.entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-medium">{t(`kind.${e.kind}`)}</span>
                  {e.returnNumber ? (
                    <span className="text-muted-foreground">{e.returnNumber}</span>
                  ) : null}
                  {e.orderNumber ? (
                    <span className="text-muted-foreground">{e.orderNumber}</span>
                  ) : null}
                  <span className="text-muted-foreground">{date(e.createdAt)}</span>
                  <span
                    className={`ms-auto tabular-nums ${e.amountMinor > 0 ? 'text-success' : ''}`}
                  >
                    {e.amountMinor > 0 ? '+' : '−'}
                    {money(Math.abs(e.amountMinor))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
