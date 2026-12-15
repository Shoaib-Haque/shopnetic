'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { campaignStatusSchema, type CampaignStatus } from '@shopnetic/contracts';
import { Button, SearchInput, StatusBadge, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { listCampaigns } from './api';
import { campaignErrorKey, CAMPAIGN_TONE, dateTime, percentOf } from './campaign-display';
import { CampaignFormModal } from './campaign-form-modal';

type Tab = CampaignStatus | 'all';
const TABS: Tab[] = ['all', ...campaignStatusSchema.options];

/** plan/49 CM-T13: every campaign by status, with the number of waiting applications. */
export function CampaignsView({ locale, path }: { locale: string; path: string }) {
  const t = useTranslations('campaigns');
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const q = useDebouncedSearch(search);
  const [offline, setOffline] = useState(false);
  const list = useScrollLoad(
    async (cursor) => {
      const status = tab === 'all' ? undefined : tab;
      const page = await listCampaigns({ status, q, cursor }).catch((err: unknown) => {
        setOffline(campaignErrorKey(err) === 'offline');
        throw err;
      });
      return { items: page.data, nextCursor: page.meta.nextCursor ?? undefined };
    },
    [tab, q],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button className="min-h-11" onClick={() => setCreating(true)}>
            {t('create')}
          </Button>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
          {TABS.map((s) => (
            <Button
              key={s}
              role="tab"
              aria-selected={tab === s}
              variant={tab === s ? 'primary' : 'outline'}
              size="sm"
              className="min-h-11"
              onClick={() => setTab(s)}
            >
              {s === 'all' ? t('all') : t(`status.${s}`)}
            </Button>
          ))}
        </div>
        <SearchInput
          value={search}
          onValueChange={setSearch}
          aria-label={t('searchLabel')}
          placeholder={t('searchPlaceholder')}
          clearLabel={t('clearSearch')}
          className="w-full sm:w-64"
          inputClassName="h-11"
        />
      </div>

      {list.loading ? (
        <ScrollLoadSkeleton />
      ) : list.loadError && list.items.length === 0 ? (
        <ScrollLoadError onRetry={list.retry} message={offline ? t('errors.offline') : undefined} />
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {tab === 'all' && !q ? t('empty') : t('emptyFiltered')}
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {list.items.map((c) => (
              <li key={c.id}>
                <Link
                  href={`${path}/${c.id}`}
                  className="flex flex-col gap-1 p-4 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-semibold">{c.name.en}</span>
                    <StatusBadge tone={CAMPAIGN_TONE[c.status]}>
                      {t(`status.${c.status}`)}
                    </StatusBadge>
                    <StatusBadge>{t(`types.${c.type}`)}</StatusBadge>
                    {c.counts.pending > 0 && (
                      <StatusBadge tone="warning">
                        {t('waiting', { count: c.counts.pending })}
                      </StatusBadge>
                    )}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {dateTime(c.startsAt, locale)} – {dateTime(c.endsAt, locale)} ·{' '}
                    {t('entries.off', { percent: percentOf(c.minDiscountBps) })}
                  </span>
                  <span className="text-xs text-muted-foreground">{t('counts', c.counts)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.loadMore}
          />
        </>
      )}

      {creating && (
        <CampaignFormModal
          campaign={null}
          onClose={() => setCreating(false)}
          onSaved={(saved) => {
            notify.saved(t('saved'));
            router.push(`${path}/${saved.id}`);
          }}
        />
      )}
    </div>
  );
}
