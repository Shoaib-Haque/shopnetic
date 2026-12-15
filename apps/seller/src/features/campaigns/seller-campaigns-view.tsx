'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SellerCampaign, SellerCampaignListQuery } from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge } from '@shopnetic/ui';
import { campaignErrorKey, listCampaigns } from './api';
import { CAMPAIGN_TONE } from './campaign-display';
import { CampaignTerms } from './campaign-terms';

type Tab = SellerCampaignListQuery['tab'];

/** plan/49 CM-T15: campaigns a shop can join, and those it is in or invited to. */
export function SellerCampaignsView({ locale }: { locale: string }) {
  const t = useTranslations('campaigns');
  const [tab, setTab] = useState<Tab>('open');
  const [items, setItems] = useState<SellerCampaign[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'more' | 'idle' | 'offline' | 'load'>('loading');
  const requestNo = useRef(0);

  const load = useCallback(
    async (cursor?: string): Promise<void> => {
      const no = ++requestNo.current;
      setState(cursor ? 'more' : 'loading');
      try {
        const page = await listCampaigns(tab, cursor);
        if (no !== requestNo.current) return;
        setItems((prev) => (cursor ? [...prev, ...page.data] : page.data));
        setNextCursor(page.meta.nextCursor);
        setState('idle');
      } catch (err) {
        if (no !== requestNo.current) return;
        if (!cursor) setItems([]);
        setState(campaignErrorKey(err) === 'offline' ? 'offline' : 'load');
      }
    },
    [tab],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const failed = state === 'offline' || state === 'load';
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
        {(['open', 'mine'] as const).map((key) => (
          <Button
            key={key}
            role="tab"
            aria-selected={tab === key}
            variant={tab === key ? 'primary' : 'outline'}
            size="sm"
            className="min-h-11"
            onClick={() => setTab(key)}
          >
            {t(`tabs.${key}`)}
          </Button>
        ))}
      </div>

      {state === 'loading' ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : (
        <>
          {items.length === 0 && !failed && (
            <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
              {t(`empty.${tab}`)}
            </p>
          )}
          <ul className="space-y-3">
            {items.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/${locale}/campaigns/${c.id}`}
                  className="block space-y-3 rounded-xl border bg-card p-4 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-semibold">{c.name.en}</span>
                    <StatusBadge tone={CAMPAIGN_TONE[c.status]}>
                      {t(`status.${c.status}`)}
                    </StatusBadge>
                    <StatusBadge>{t(`types.${c.type}`)}</StatusBadge>
                    {c.counts.invited > 0 && (
                      <StatusBadge tone="warning">
                        {t('invitations', { count: c.counts.invited })}
                      </StatusBadge>
                    )}
                  </span>
                  <CampaignTerms campaign={c} locale={locale} />
                  {c.counts.approved + c.counts.pending > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {t('counts', c.counts)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {failed && (
            <div
              role="alert"
              className="space-y-3 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
            >
              <p className="text-sm text-destructive">{t(`errors.${state}`)}</p>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => void load(items.length > 0 ? (nextCursor ?? undefined) : undefined)}
              >
                {t('retry')}
              </Button>
            </div>
          )}
          {nextCursor && !failed && (
            <div className="text-center">
              <Button
                variant="outline"
                className="min-h-11"
                loading={state === 'more'}
                onClick={() => void load(nextCursor)}
              >
                {t('loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
