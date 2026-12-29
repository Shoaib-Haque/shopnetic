'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  FRAUD_SEARCH_MAX,
  formatMoney,
  fraudCheckTabSchema,
  type AdminFraudCheck,
  type FraudCheckTab,
} from '@shopnetic/contracts';
import { Button, buttonVariants, SearchInput } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import { dateTime } from '@/features/campaigns/campaign-display';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { onStaffAlert } from '@/lib/staff-alert-event';
import { listChecks } from './api';
import { CheckStateBadge, SignList } from './check-display';
import { fraudErrorKey } from './errors';
import { SalesJumps } from './sales-jumps';
import { OrderCheckModal } from './order-check-modal';

const TABS = fraudCheckTabSchema.options;

/** plan/55 FR2: orders that wait for staff, decided ones, and ones with signs that went on. */
export function OrderChecksView({
  locale,
  basePath,
  canSuspend,
  canManage,
  canOpenOrder,
}: {
  locale: string;
  basePath: string;
  canSuspend: boolean;
  canManage: boolean;
  canOpenOrder: boolean;
}) {
  const t = useTranslations('fraud');
  const params = useSearchParams();
  const [tab, setTab] = useState<FraudCheckTab>(() => {
    const parsed = fraudCheckTabSchema.safeParse(params.get('tab'));
    return parsed.success ? parsed.data : 'waiting';
  });
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const search = useDebouncedSearch(q, 300);
  const target = params.get('target');
  const [activeId, setActiveId] = useState<string | null>(target);
  const [waiting, setWaiting] = useState<number | null>(null);
  const [errorKey, setErrorKey] = useState('failed');
  useUrlParamsSync({
    tab: tab === 'waiting' ? undefined : tab,
    q: search || undefined,
    target: activeId ?? undefined,
  });
  // The bell links here with `?target=`, also while this page is already open.
  useEffect(() => {
    if (target) setActiveId(target);
  }, [target]);

  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<AdminFraudCheck>> => {
      try {
        const page = await listChecks({ tab, q: search, cursor });
        setWaiting(page.waiting);
        return { items: page.items, nextCursor: page.nextCursor ?? undefined };
      } catch (err) {
        setErrorKey(fraudErrorKey(err));
        throw err;
      }
    },
    [tab, search],
  );
  const list = useScrollLoad<AdminFraudCheck>(fetchPage, [tab, search]);
  const { refresh } = list;
  useEffect(
    () => onStaffAlert(['order.held', 'order.hold_reminder', 'order.fraud_warning'], refresh),
    [refresh],
  );

  const root = `/${locale}/${basePath}`;
  const isEmpty = !list.loading && !list.loadError && list.items.length === 0;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          canManage ? (
            <Link
              href={`${root}/order-checks/limits`}
              className={buttonVariants({ variant: 'outline' })}
            >
              {t('limitsLink')}
            </Link>
          ) : undefined
        }
      />
      <SalesJumps locale={locale} root={root} />
      <div className="space-y-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={t('clearSearch')}
          placeholder={t('search')}
          aria-label={t('search')}
          maxLength={FRAUD_SEARCH_MAX}
          inputClassName="min-h-11"
        />
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('tabsLabel')}>
          {TABS.map((x) => (
            <Button
              key={x}
              role="tab"
              aria-selected={tab === x}
              size="sm"
              variant={tab === x ? 'primary' : 'outline'}
              onClick={() => setTab(x)}
            >
              {t(`tab.${x}`)}
              {x === 'waiting' && waiting !== null ? ` (${waiting})` : null}
            </Button>
          ))}
        </div>
      </div>

      {list.loading && list.items.length === 0 ? <ScrollLoadSkeleton /> : null}
      {list.loadError && list.items.length === 0 ? (
        <ScrollLoadError onRetry={list.retry} message={t(`errors.${errorKey}`)} />
      ) : null}
      {isEmpty ? (
        <p className="rounded-lg border bg-card p-12 text-center text-sm">
          {search ? t('emptySearch') : t(`empty.${tab}`)}
        </p>
      ) : null}

      {list.items.length > 0 ? (
        <ul className="divide-y rounded-xl border bg-card">
          {list.items.map((c) => (
            <li
              key={c.orderId}
              className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between ${
                c.orderId === activeId ? 'bg-primary/5' : ''
              }`}
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold">{c.orderNumber}</span>
                  <CheckStateBadge state={c.state} />
                  {c.state === 'noted' && c.wouldHold ? (
                    <span className="text-xs text-muted-foreground">{t('wouldHold')}</span>
                  ) : null}
                </div>
                <p className="break-words text-xs text-muted-foreground">
                  {formatMoney(c.totalMinor, c.currency, locale)} ·{' '}
                  {t(`payment.${c.paymentMethodType}`)} · {c.buyerEmail ?? t('deletedBuyer')} ·{' '}
                  {t('placed', { when: dateTime(c.createdAt, locale) })}
                </p>
                <SignList signs={c.signs} short />
              </div>
              <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                {c.state === 'held' && c.deadlineAt ? (
                  <p className="text-xs font-medium">
                    {t('cancelledAt', { when: dateTime(c.deadlineAt, locale) })}
                  </p>
                ) : c.decidedAt ? (
                  <p className="text-xs text-muted-foreground">
                    {t(c.decidedByName ? 'decidedBy' : 'decidedAt', {
                      name: c.decidedByName ?? '',
                      when: dateTime(c.decidedAt, locale),
                    })}
                  </p>
                ) : null}
                <Button
                  size="sm"
                  variant={c.state === 'held' ? 'primary' : 'outline'}
                  aria-label={t('openNamed', { number: c.orderNumber })}
                  onClick={() => setActiveId(c.orderId)}
                >
                  {t(c.state === 'held' ? 'decide' : 'open')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {list.items.length > 0 ? (
        <ScrollLoadFooter
          hasMore={list.hasMore}
          loadingMore={list.loadingMore}
          loadError={list.loadError}
          sentinelRef={list.sentinelRef}
          onRetry={list.retry}
        />
      ) : null}

      <OrderCheckModal
        orderId={activeId}
        locale={locale}
        root={root}
        canSuspend={canSuspend}
        canOpenOrder={canOpenOrder}
        onClose={() => setActiveId(null)}
        onDecided={refresh}
      />
    </div>
  );
}
