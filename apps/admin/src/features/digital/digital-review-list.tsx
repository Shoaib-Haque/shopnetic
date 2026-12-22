'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { DigitalOffer, DigitalReviewState } from '@shopnetic/contracts';
import { Button, StatusBadge, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { getDigitalOffer, listDigitalOffers } from './api';
import { DigitalReviewBadge } from './badges';
import { digitalErrorKey } from './errors';
import { DigitalReviewModal } from './digital-review-modal';

type Tab = DigitalReviewState | 'all';
const TABS: readonly Tab[] = ['waiting', 'not_approved', 'approved', 'all'];

function parseTab(v: string | null): Tab {
  return TABS.find((x) => x === v) ?? 'waiting';
}

/** plan/51 DG1 A5: staff check digital offers before buyers can see them (DG-T28). */
export function DigitalReviewList() {
  const t = useTranslations('catalog.digital');
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => parseTab(searchParams.get('review')));
  const [targetId] = useState(() => searchParams.get('target'));
  const [active, setActive] = useState<DigitalOffer | null>(null);
  const openedTarget = useRef(false);

  useUrlParamsSync({ review: tab !== 'waiting' ? tab : undefined });

  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<DigitalOffer>> =>
      listDigitalOffers({ review: tab, ...(cursor ? { cursor } : {}) }),
    [tab],
  );
  const list = useScrollLoad<DigitalOffer>(fetchPage, [tab]);

  // `?target=<offerId>` (audit log, notices) opens that offer once.
  useEffect(() => {
    if (!targetId || openedTarget.current) return;
    openedTarget.current = true;
    getDigitalOffer(targetId)
      .then(setActive)
      .catch((err: unknown) => notify.error(t(digitalErrorKey(err))));
  }, [targetId, t]);

  const onReviewed = (updated: DigitalOffer): void => {
    setActive(updated);
    list.setItems((prev) =>
      prev
        .map((o) => (o.offerId === updated.offerId ? updated : o))
        .filter((o) => tab === 'all' || o.review === tab || o.offerId === updated.offerId),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('subtitle')} />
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
            {t(`tabs.${x}`)}
          </Button>
        ))}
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
                <th className="px-4 py-3">{t('cols.product')}</th>
                <th className="px-4 py-3">{t('cols.shop')}</th>
                <th className="px-4 py-3">{t('cols.contents')}</th>
                <th className="px-4 py-3">{t('cols.review')}</th>
                <th className="px-4 py-3 text-right">{t('cols.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.items.map((o) => (
                <tr key={o.offerId} className={o.offerId === targetId ? 'bg-primary/5' : undefined}>
                  <td className="px-4 py-3">
                    <p className="font-medium">{o.productTitle['en'] ?? o.skuCode}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`kind.${o.productKind}`)} · {o.skuCode}
                    </p>
                  </td>
                  <td className="px-4 py-3">{o.shopName}</td>
                  <td className="px-4 py-3 text-xs">
                    {o.productKind === 'digital_file'
                      ? t('contents.files', { count: o.files.length })
                      : t('contents.keys', { count: o.keys.free })}
                    {o.sellable ? null : (
                      <StatusBadge tone="warning" className="ml-2">
                        {t('detail.notSellable')}
                      </StatusBadge>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <DigitalReviewBadge review={o.review} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      size="sm"
                      variant={o.review === 'waiting' ? 'primary' : 'outline'}
                      onClick={() => setActive(o)}
                    >
                      {o.review === 'waiting' ? t('reviewBtn') : t('viewBtn')}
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

      <DigitalReviewModal
        offer={active}
        onOpenChange={(open) => !open && setActive(null)}
        onReviewed={onReviewed}
      />
    </div>
  );
}
