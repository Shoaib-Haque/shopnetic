'use client';

import { useCallback, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { accessStatusSchema, type AccessStatus, type AdminDigitalSale } from '@shopnetic/contracts';
import { Button, SearchInput } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { listDigitalSales } from './api';
import { DigitalSaleStatusBadge } from './badges';
import { DigitalSaleModal } from './digital-sale-modal';

type StatusTab = AccessStatus | 'all';
const TABS: readonly StatusTab[] = ['all', 'active', 'blocked', 'ended', 'refunded'];
const SEARCH_MAX = 200;

function parseTab(v: string | null): StatusTab {
  return accessStatusSchema.safeParse(v).success ? accessStatusSchema.parse(v) : 'all';
}

/** plan/51 DG5 E1: staff find a sold file or key by order number or buyer email. */
export function DigitalSalesList() {
  const t = useTranslations('catalog.digital.sales');
  const format = useFormatter();
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<StatusTab>(() => parseTab(searchParams.get('status')));
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const search = useDebouncedSearch(q, 300);
  const [activeId, setActiveId] = useState<string | null>(() => searchParams.get('target'));

  useUrlParamsSync({ status: tab !== 'all' ? tab : undefined, q: search || undefined });

  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<AdminDigitalSale>> =>
      listDigitalSales({ q: search, status: tab, ...(cursor ? { cursor } : {}) }),
    [search, tab],
  );
  const list = useScrollLoad<AdminDigitalSale>(fetchPage, [search, tab]);

  const onChanged = (updated: AdminDigitalSale): void => {
    list.setItems((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="space-y-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={t('detail.cancel')}
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchLabel')}
          maxLength={SEARCH_MAX}
          inputClassName="min-h-11"
        />
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('statusLabel')}>
          {TABS.map((x) => (
            <Button
              key={x}
              role="tab"
              aria-selected={tab === x}
              size="sm"
              variant={tab === x ? 'primary' : 'outline'}
              onClick={() => setTab(x)}
            >
              {t(`status.${x}`)}
            </Button>
          ))}
        </div>
      </div>

      {list.loading && list.items.length === 0 ? <ScrollLoadSkeleton /> : null}
      {list.loadError && list.items.length === 0 ? <ScrollLoadError onRetry={list.retry} /> : null}
      {!list.loading && !list.loadError && list.items.length === 0 ? (
        <div className="rounded-lg border border-border bg-card p-12 text-center">
          <p className="font-medium">{t('empty')}</p>
          <p className="text-xs text-muted-foreground">{t('emptyHint')}</p>
        </div>
      ) : null}

      {list.items.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('cols.item')}</th>
                <th className="px-4 py-3">{t('cols.order')}</th>
                <th className="px-4 py-3">{t('cols.buyer')}</th>
                <th className="px-4 py-3">{t('cols.status')}</th>
                <th className="px-4 py-3">{t('cols.released')}</th>
                <th className="px-4 py-3 text-right">{t('cols.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.items.map((s) => (
                <tr key={s.id} className={s.id === activeId ? 'bg-primary/5' : undefined}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{s.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`kind.${s.kind}`)} · {t('unit', { n: s.unitNo })} · {s.sellerName}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs">{s.orderNumber}</td>
                  <td className="px-4 py-3 text-xs">{s.buyerEmail}</td>
                  <td className="px-4 py-3">
                    <DigitalSaleStatusBadge status={s.status} />
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {format.dateTime(new Date(s.releasedAt), { dateStyle: 'medium' })}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button size="sm" variant="outline" onClick={() => setActiveId(s.id)}>
                      {t('view')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 pb-3">
            <ScrollLoadFooter
              hasMore={list.hasMore}
              loadingMore={list.loadingMore}
              loadError={list.loadError}
              sentinelRef={list.sentinelRef}
              onRetry={list.retry}
            />
          </div>
        </div>
      ) : null}

      <DigitalSaleModal
        accessId={activeId}
        onOpenChange={(open) => !open && setActiveId(null)}
        onChanged={onChanged}
      />
    </div>
  );
}
