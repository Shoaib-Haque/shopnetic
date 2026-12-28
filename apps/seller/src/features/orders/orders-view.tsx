'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  ORDER_SEARCH_MAX,
  SELLER_ORDER_TABS,
  formatMoney,
  type SellerOrderSummary,
  type SellerOrderTab,
  type SellerOrdersPage,
} from '@shopnetic/contracts';
import { Button, SearchInput, Skeleton, notify } from '@shopnetic/ui';
import { ClipboardList, RefreshCw } from 'lucide-react';
import { fetchOrders } from './api';
import { AutoAcceptSwitch } from './auto-accept-switch';
import { orderErrorKey } from './error-copy';
import { LocalTime } from './local-time';
import { OrderButtons } from './order-buttons';
import { CancelOrderDialog, ParcelCodeDialog, ReceivedBackDialog } from './order-dialogs';
import { OrderBadges, ParcelCode, PaymentCheckHint, PaymentFailed, ReturnReason } from './status';
import { isToBePacked, tabOfOrder } from './boxes';
import { useOnline } from './use-online';
import { useOrderActions } from './use-order-actions';

export interface OrdersViewProps {
  locale: string;
  initialTab: SellerOrderTab;
  initialQuery: string;
  /** null: could not be read on the server, the page reads it itself. */
  initialPage: SellerOrdersPage | null;
  autoAcceptOrders: boolean | null;
}

const SEARCH_DELAY_MS = 300;

export function OrdersView({
  locale,
  initialTab,
  initialQuery,
  initialPage,
  autoAcceptOrders,
}: OrdersViewProps) {
  const t = useTranslations('orders');
  const online = useOnline();
  const [tab, setTab] = useState(initialTab);
  const [search, setSearch] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState<SellerOrdersPage | null>(initialPage);
  const [counts, setCounts] = useState(initialPage?.counts ?? null);
  const [loading, setLoading] = useState(initialPage === null);
  const [errorKey, setErrorKey] = useState<ReturnType<typeof orderErrorKey> | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);
  const firstRender = useRef(true);

  async function load(nextTab: SellerOrderTab, nextQuery: string): Promise<void> {
    const no = ++requestNo.current;
    setLoading(true);
    setLoadingMore(false);
    setErrorKey(null);
    setPage(null);
    try {
      const result = await fetchOrders(nextTab, nextQuery);
      if (no !== requestNo.current) return;
      setPage(result);
      setCounts(result.counts);
    } catch (err: unknown) {
      if (no === requestNo.current) setErrorKey(orderErrorKey(err));
    } finally {
      if (no === requestNo.current) setLoading(false);
    }
  }

  async function loadMore(): Promise<void> {
    if (!page?.nextCursor || loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchOrders(tab, query, page.nextCursor);
      if (no !== requestNo.current) return;
      setPage((p) => {
        if (!p) return p;
        const known = new Set(p.data.map((o) => o.id));
        return { ...more, data: [...p.data, ...more.data.filter((o) => !known.has(o.id))] };
      });
      setCounts(more.counts);
    } catch (err: unknown) {
      if (no === requestNo.current) notify.error(t(`errors.${orderErrorKey(err)}`), 5000);
    } finally {
      if (no === requestNo.current) setLoadingMore(false);
    }
  }

  useEffect(() => {
    const handle = setTimeout(() => setQuery(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      if (initialPage !== null) return;
    }
    const params = new URLSearchParams({ tab, ...(query ? { q: query } : {}) });
    window.history.replaceState(null, '', `?${params}`);
    void load(tab, query);
    // `load` only reads its arguments.
  }, [tab, query, initialPage]);

  const actions = useOrderActions(
    (before, after) => {
      const from = tabOfOrder(before);
      const to = tabOfOrder(after);
      setPage((p) =>
        p
          ? {
              ...p,
              data:
                to === tab
                  ? p.data.map((o) => (o.id === after.id ? after : o))
                  : p.data.filter((o) => o.id !== after.id),
            }
          : p,
      );
      if (from !== to) {
        setCounts((c) => c && { ...c, [from]: Math.max(0, c[from] - 1), [to]: c[to] + 1 });
      }
    },
    (gone) => {
      setPage((p) => p && { ...p, data: p.data.filter((o) => o.id !== gone.id) });
    },
  );

  // On a phone the tabs scroll sideways; the chosen one must be visible.
  const activeTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  // The last visible row was moved away but there are more.
  const emptied = page !== null && page.data.length === 0 && page.nextCursor !== null;
  useEffect(() => {
    if (emptied) void load(tab, query);
  }, [emptied]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ClipboardList className="h-6 w-6 text-primary" aria-hidden />
            {t('title')}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {autoAcceptOrders !== null ? <AutoAcceptSwitch initial={autoAcceptOrders} /> : null}
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <nav aria-label={t('tabsLabel')} className="flex gap-1.5 overflow-x-auto p-1">
          {SELLER_ORDER_TABS.map((name) => (
            <button
              key={name}
              ref={tab === name ? activeTab : undefined}
              type="button"
              aria-current={tab === name ? 'page' : undefined}
              onClick={() => setTab(name)}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
                tab === name
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {t(`tabs.${name}`)} <span className="tabular-nums">{counts ? counts[name] : ''}</span>
            </button>
          ))}
        </nav>
        <div className="flex w-full items-center gap-2 lg:w-80">
          <SearchInput
            value={search}
            onValueChange={setSearch}
            maxLength={ORDER_SEARCH_MAX}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            clearLabel={t('clearSearch')}
            className="flex-1"
          />
          <Button
            variant="outline"
            onClick={() => void load(tab, query)}
            disabled={loading || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : errorKey ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${errorKey}`)}</p>
          <Button variant="outline" onClick={() => void load(tab, query)} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : page && page.data.length === 0 ? (
        <div className="rounded-xl border border-dashed py-16 text-center">
          <p className="font-medium">{query ? t('emptySearch', { query }) : t(`empty.${tab}`)}</p>
          {query ? (
            <Button variant="outline" onClick={() => setSearch('')} className="mt-4 min-h-11">
              {t('clearSearch')}
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="space-y-3">
          {page?.data.map((order) => (
            <OrderRow key={order.id} order={order} locale={locale}>
              <OrderButtons order={order} actions={actions} />
            </OrderRow>
          ))}
        </ul>
      )}

      {page?.nextCursor && !loading ? (
        <div className="text-center">
          <Button
            variant="outline"
            onClick={() => void loadMore()}
            loading={loadingMore}
            disabled={loadingMore || !online}
            className="min-h-11"
          >
            {t('loadMore')}
          </Button>
        </div>
      ) : null}

      <ReceivedBackDialog
        target={actions.receiving}
        busy={actions.busyId !== null}
        onClose={() => actions.askReceived(null)}
        onReceived={actions.receive}
      />
      <CancelOrderDialog
        target={actions.cancelling}
        busy={actions.busyId !== null}
        onClose={() => actions.askCancel(null)}
        onCancelOrder={actions.cancel}
      />
      <ParcelCodeDialog packed={actions.packed} locale={locale} onClose={actions.closePacked} />
    </div>
  );
}

function OrderRow({
  order,
  locale,
  children,
}: {
  order: SellerOrderSummary;
  locale: string;
  children: React.ReactNode;
}) {
  const t = useTranslations('orders');
  return (
    <li className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/${locale}/orders/${order.id}`}
            className="font-mono text-sm font-semibold underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {order.orderNumber}
          </Link>
          <OrderBadges order={order} />
        </div>
        <p className="break-words text-sm">
          {order.lineCount > 1
            ? t('itemsMore', {
                title: order.firstItemTitle,
                more: order.lineCount - 1,
                count: order.itemCount,
              })
            : t('items', { title: order.firstItemTitle, count: order.itemCount })}
        </p>
        <p className="text-xs text-muted-foreground">
          {t('forBuyer', { name: order.buyerName, city: order.buyerCity })}
          {' · '}
          {t('placed')} <LocalTime iso={order.placedAt} locale={locale} />
          {order.shipBy && isToBePacked(order) ? (
            <>
              {' · '}
              <span className={order.late ? 'font-medium text-destructive' : undefined}>
                {t('shipBy')} <LocalTime iso={order.shipBy} locale={locale} />
              </span>
            </>
          ) : null}
        </p>
        <ParcelCode order={order} locale={locale} />
        <PaymentFailed order={order} />
        <PaymentCheckHint order={order} />
        <ReturnReason order={order} />
        {order.cancelReason ? (
          <p className="text-xs text-muted-foreground">{t(`reason.${order.cancelReason}`)}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col gap-3 sm:items-end">
        <span className="text-base font-semibold tabular-nums">
          {formatMoney(order.itemsSubtotalMinor, 'USD', locale)}
        </span>
        {children}
      </div>
    </li>
  );
}
