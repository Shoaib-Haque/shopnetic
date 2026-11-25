'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerOrderDetail } from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { fetchOrder } from './api';
import { orderErrorKey } from './error-copy';
import { OrderDetailView } from './order-detail-view';

/** Reads the order in the browser when the server could not (expired token, API down). */
export function OrderLoader({
  id,
  locale,
  initialOrder,
}: {
  id: string;
  locale: string;
  initialOrder: SellerOrderDetail | null;
}) {
  const t = useTranslations('orders');
  const [order, setOrder] = useState(initialOrder);
  const [errorKey, setErrorKey] = useState<ReturnType<typeof orderErrorKey> | null>(null);

  const load = useCallback(async () => {
    setErrorKey(null);
    try {
      setOrder(await fetchOrder(id));
    } catch (err: unknown) {
      setErrorKey(orderErrorKey(err));
    }
  }, [id]);

  useEffect(() => {
    if (initialOrder === null) void load();
  }, [initialOrder, load]);

  if (order) return <OrderDetailView initialOrder={order} locale={locale} />;
  if (errorKey) {
    return (
      <div
        role="alert"
        className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
      >
        <p className="text-sm text-destructive">{t(`errors.${errorKey}`)}</p>
        {errorKey === 'notFound' ? null : (
          <Button variant="outline" onClick={() => void load()} className="min-h-11">
            {t('retry')}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-4" role="status" aria-label={t('loading')}>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
