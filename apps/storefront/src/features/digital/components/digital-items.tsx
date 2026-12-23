'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Download as DownloadIcon } from 'lucide-react';
import type { MyDigitalItem } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { fetchDigitalItems, type DigitalError } from '../digital-api';
import { useOnline } from '@/features/orders/use-online';
import { DigitalItemCard } from './digital-item-card';

interface Props {
  locale: string;
  /** Only this order's items (the order page); all of them on "My downloads". */
  orderNumber?: string;
}

/**
 * plan/51 DG3: what a buyer bought, with Download and Show key. Loaded after the page (C3): the
 * links and the key are made on demand and never part of the page.
 */
export function DigitalItems({ locale, orderNumber }: Props) {
  const t = useTranslations('common.digital');
  const [items, setItems] = useState<MyDigitalItem[] | null>(null);
  const [error, setError] = useState<DigitalError | null>(null);
  const [loading, setLoading] = useState(true);
  const online = useOnline();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await fetchDigitalItems(orderNumber);
    if ('items' in result) setItems(result.items);
    else setError(result.error);
    setLoading(false);
  }, [orderNumber]);

  useEffect(() => {
    void load();
  }, [load]);

  const replace = useCallback((next: MyDigitalItem) => {
    setItems((list) => (list ? list.map((i) => (i.id === next.id ? next : i)) : list));
  }, []);

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true" data-testid="digital-items-loading">
        <Skeleton className="h-24 w-full" />
        {orderNumber ? null : <Skeleton className="h-24 w-full" />}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-control border border-border p-4 space-y-3" role="alert">
        <p className="text-caption text-destructive">
          {error === 'offline' ? t('errors.offline') : t('loadError')}
        </p>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  if (!items || items.length === 0) {
    if (orderNumber) return <p className="text-caption text-muted-foreground">{t('noneYet')}</p>;
    return (
      <div className="rounded-card bg-surface p-8 text-center shadow-1 space-y-3">
        <DownloadIcon className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
        <p className="text-body text-foreground">{t('empty')}</p>
        <Link
          href={`/${locale}`}
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-caption font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {t('emptyCta')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {online ? null : (
        <p
          className="rounded-control border border-border p-3 text-caption text-muted-foreground"
          role="status"
          data-testid="digital-items-offline"
        >
          {t('errors.offline')}
        </p>
      )}
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.id}>
            <DigitalItemCard
              item={item}
              locale={locale}
              showOrder={!orderNumber}
              onChange={replace}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
