'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ADMIN_ORDER_SEARCH_MAX,
  formatMoney,
  orderStatusSchema,
  type AdminOrderPage,
  type OrderStatus,
} from '@shopnetic/contracts';
import {
  Button,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/crud/page-header';
import { LocalTime } from '@/features/deliveries/local-time';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useOnline } from '@/hooks/use-online';
import { fetchOrders } from './api';
import { orderErrorKey, type OrderErrorKey } from './error-copy';

const ALL = 'all';

/** Every order, newest first; search by number or buyer email (plan/42 section 8, OL-7a). */
export function OrdersView({
  locale,
  ordersPath,
  initialQ,
  initialStatus,
}: {
  locale: string;
  ordersPath: string;
  initialQ: string;
  initialStatus: OrderStatus | null;
}) {
  const t = useTranslations('orders');
  const id = useId();
  const online = useOnline();
  const [q, setQ] = useState(initialQ);
  const [status, setStatus] = useState<OrderStatus | null>(initialStatus);
  const search = useDebouncedSearch(q, 300);
  const [page, setPage] = useState<AdminOrderPage | null>(null);
  const [loadError, setLoadError] = useState<OrderErrorKey | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);

  const load = useCallback(async (filter: { q: string; status: OrderStatus | null }) => {
    const no = ++requestNo.current;
    setLoadError(null);
    setLoadingMore(false);
    setPage(null);
    try {
      const result = await fetchOrders(filter);
      if (no === requestNo.current) setPage(result);
    } catch (err: unknown) {
      if (no === requestNo.current) setLoadError(orderErrorKey(err));
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (search) params.set('q', search);
    if (status) params.set('status', status);
    const query = params.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
    void load({ q: search, status });
  }, [search, status, load]);

  async function loadMore(cursor: string): Promise<void> {
    if (loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchOrders({ q: search, status, cursor });
      if (no !== requestNo.current) return;
      setPage((p) => {
        if (!p) return p;
        const known = new Set(p.data.map((o) => o.id));
        return {
          data: [...p.data, ...more.data.filter((o) => !known.has(o.id))],
          nextCursor: more.nextCursor,
        };
      });
    } catch (err: unknown) {
      if (no === requestNo.current) notify.error(t(`errors.${orderErrorKey(err)}`), 5000);
    } finally {
      if (no === requestNo.current) setLoadingMore(false);
    }
  }

  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            variant="outline"
            onClick={() => void load({ q: search, status })}
            disabled={(!page && !loadError) || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        }
      />
      <div className="mb-4 grid gap-2 sm:grid-cols-[1fr_14rem]">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={t('clearSearch')}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchLabel')}
          maxLength={ADMIN_ORDER_SEARCH_MAX}
          inputClassName="min-h-11"
        />
        <Select
          value={status ?? ALL}
          onValueChange={(v) => setStatus(v === ALL ? null : orderStatusSchema.parse(v))}
        >
          <SelectTrigger id={`${id}-status`} aria-label={t('statusLabel')} className="min-h-11">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('allStatuses')}</SelectItem>
            {orderStatusSchema.options.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {!online ? (
        <p role="status" className="mb-4 rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          <Button
            variant="outline"
            onClick={() => void load({ q: search, status })}
            className="min-h-11"
          >
            {t('retry')}
          </Button>
        </div>
      ) : !page ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : page.data.length === 0 ? (
        <p className="rounded-xl border border-dashed py-16 text-center font-medium">
          {search || status ? t('emptyFiltered') : t('empty')}
        </p>
      ) : (
        <ul className="space-y-3">
          {page.data.map((o) => (
            <li key={o.id}>
              <Link
                href={`${ordersPath}/${o.id}`}
                className="block space-y-1 rounded-xl border bg-card p-4 text-sm shadow-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">{o.orderNumber}</span>
                  <StatusBadge tone={toneOf(o.status)}>{t(`status.${o.status}`)}</StatusBadge>
                  {o.isBeingChecked ? (
                    <StatusBadge tone="warning">{t('beingChecked')}</StatusBadge>
                  ) : null}
                  {o.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
                  {o.paymentMethodType === 'cod' ? (
                    <StatusBadge tone="warning">{t('cod')}</StatusBadge>
                  ) : null}
                  <span className="ms-auto font-semibold tabular-nums">
                    {money(o.grandTotalMinor)}
                  </span>
                </div>
                <p className="break-words">
                  {o.buyerName}
                  {o.buyerEmail ? ` · ${o.buyerEmail}` : ` · ${t('accountGone')}`}
                </p>
                <p className="break-words text-muted-foreground">
                  {t('row', { city: o.city, state: o.state, count: o.parcelCount })} ·{' '}
                  <LocalTime iso={o.placedAt} locale={locale} />
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {page?.nextCursor ? (
        <div className="mt-4 text-center">
          <Button
            variant="outline"
            onClick={() => page.nextCursor && void loadMore(page.nextCursor)}
            loading={loadingMore}
            disabled={loadingMore || !online}
            className="min-h-11"
          >
            {t('loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

export function toneOf(status: OrderStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'delivered') return 'success';
  if (status === 'cancelled' || status === 'returned') return 'danger';
  if (status === 'placed') return 'neutral';
  return 'warning';
}
