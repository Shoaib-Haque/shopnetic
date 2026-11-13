'use client';

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FileCheck, ShieldCheck } from 'lucide-react';
import type { KycDocument, KycDocumentStatus, KycQueueItem } from '@shopnetic/contracts';
import {
  Button,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { listKycQueue } from './api';
import { KycReviewModal } from './kyc-review-modal';

export type KycStatusFilter = KycDocumentStatus | 'all';

const STATUS_OPTIONS: KycStatusFilter[] = [
  'pending',
  'verified',
  'rejected_resubmit_needed',
  'all',
];

function parseStatus(v: string | null): KycStatusFilter {
  return v && (STATUS_OPTIONS as string[]).includes(v) ? (v as KycStatusFilter) : 'pending';
}

export interface KycQueueViewProps {
  locale?: string;
  basePath?: string;
}

export function KycQueueView({
  locale: _locale = 'en',
  basePath: _basePath = 'x7f2k9t3m1qp',
}: KycQueueViewProps) {
  const t = useTranslations('kyc');
  const tAdmin = useTranslations('admin');
  const searchParams = useSearchParams();
  const highlightId = searchParams.get('target');

  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const debouncedQuery = useDebouncedSearch(q);
  const [status, setStatus] = useState<KycStatusFilter>(() =>
    parseStatus(searchParams.get('status')),
  );

  const [activeReviewItem, setActiveReviewItem] = useState<KycQueueItem | null>(null);

  useUrlParamsSync({
    status: status !== 'pending' ? status : undefined,
    q: debouncedQuery || undefined,
  });

  const fetchPage = useCallback(
    async (cursor: string | undefined): Promise<ScrollLoadPage<KycQueueItem>> => {
      const page = await listKycQueue({
        ...(status !== 'all' ? { status } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      });
      return {
        items: page.items,
        nextCursor: page.nextCursor,
      };
    },
    [status],
  );

  const list = useScrollLoad<KycQueueItem>(fetchPage, [status]);

  const [highlighted, setHighlighted] = useHighlightTarget<KycQueueItem>({
    targetId: highlightId,
    fetchById: async (id) => {
      const page = await listKycQueue({ limit: 100 });
      const found = page.items.find((item) => item.id === id);
      if (!found) throw new Error('Document not found');
      return found;
    },
  });

  const effectiveHighlighted = highlighted;

  // Filter items in memory by client-side search query (seller name, legal name, kind)
  const displayItems = useMemo(() => {
    let items = list.items;
    if (debouncedQuery.trim()) {
      const term = debouncedQuery.toLowerCase().trim();
      items = items.filter(
        (it) =>
          it.sellerLegalName.toLowerCase().includes(term) ||
          (it.sellerShopName && it.sellerShopName.toLowerCase().includes(term)) ||
          it.kind.toLowerCase().includes(term) ||
          it.sellerCountry.toLowerCase().includes(term),
      );
    }

    if (effectiveHighlighted) {
      const exists = items.some((i) => i.id === effectiveHighlighted.id);
      if (exists) {
        return [effectiveHighlighted, ...items.filter((i) => i.id !== effectiveHighlighted.id)];
      }
      return [effectiveHighlighted, ...items];
    }
    return items;
  }, [list.items, debouncedQuery, effectiveHighlighted]);

  const handleReviewed = (updated: KycDocument) => {
    list.setItems((prev) =>
      prev.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              status: updated.status,
              rejectReason: updated.rejectReason,
              updatedAt: updated.updatedAt,
            }
          : item,
      ),
    );
    if (highlighted && highlighted.id === updated.id) {
      setHighlighted({
        ...highlighted,
        status: updated.status,
        ...(updated.rejectReason ? { rejectReason: updated.rejectReason } : {}),
        updatedAt: updated.updatedAt,
      });
    }
  };

  const pendingCount = list.items.filter((i) => i.status === 'pending').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title={t('title')}
        badge={
          <span
            data-testid="kyc-queue-count-badge"
            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary"
          >
            <ShieldCheck className="size-3.5" aria-hidden />
            <span>
              {status === 'pending'
                ? `${t('status.pending')} - ${pendingCount}`
                : t(`filter.${status}`)}
            </span>
          </span>
        }
        description={t('subtitle')}
      />

      {/* Toolbar: Search on left, Status Select on right */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={tAdmin('actions.clear')}
          placeholder="Filter seller, shop, country, kind…"
          aria-label="Search KYC documents"
          className="w-full max-w-xs"
        />

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">{t('filter.statusLabel')}:</span>
          <Select value={status} onValueChange={(val) => setStatus(val as KycStatusFilter)}>
            <SelectTrigger aria-label={t('filter.statusLabel')} className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">{t('filter.pending')}</SelectItem>
              <SelectItem value="verified">{t('filter.verified')}</SelectItem>
              <SelectItem value="rejected_resubmit_needed">
                {t('filter.rejected_resubmit_needed')}
              </SelectItem>
              <SelectItem value="all">{t('filter.all')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Main Content Area */}
      {list.loading ? (
        <ScrollLoadSkeleton />
      ) : list.loadError ? (
        <ScrollLoadError onRetry={list.retry} />
      ) : displayItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-12 text-center text-sm text-muted-foreground">
          <FileCheck className="mx-auto mb-3 size-8 text-muted-foreground/60" aria-hidden />
          <p className="font-medium text-foreground">
            {debouncedQuery || status !== 'all' ? t('emptyFilter') : t('empty')}
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">{t('cols.seller')}</th>
                  <th className="px-4 py-3">{t('cols.kind')}</th>
                  <th className="px-4 py-3">{t('cols.status')}</th>
                  <th className="px-4 py-3">{t('cols.submittedAt')}</th>
                  <th className="px-4 py-3 text-right">{t('cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {displayItems.map((item) => {
                  const isTarget = effectiveHighlighted?.id === item.id;
                  const isPending = item.status === 'pending';

                  return (
                    <tr
                      key={item.id}
                      data-testid={`kyc-row-${item.id}`}
                      className={`transition-colors hover:bg-muted/30 ${
                        isTarget ? 'bg-primary/5 ring-1 ring-inset ring-primary/20' : ''
                      }`}
                    >
                      {/* Seller & Shop */}
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {item.sellerShopName || item.sellerLegalName}
                        </div>
                        {item.sellerShopName && (
                          <div className="text-xs text-muted-foreground">
                            {item.sellerLegalName}
                          </div>
                        )}
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {item.sellerCountry}
                        </div>
                      </td>

                      {/* Document Kind */}
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground">
                          {t(`kind.${item.kind}`)}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3.5">
                        <StatusBadge
                          tone={
                            item.status === 'verified'
                              ? 'success'
                              : item.status === 'rejected_resubmit_needed'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {t(`status.${item.status}`)}
                        </StatusBadge>
                      </td>

                      {/* Submitted At */}
                      <td className="px-4 py-3.5 text-xs text-muted-foreground">
                        {new Date(item.createdAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          size="sm"
                          variant={isPending ? 'primary' : 'outline'}
                          onClick={() => setActiveReviewItem(item)}
                        >
                          {isPending ? 'Review' : 'View'}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.loadMore}
          />
        </>
      )}

      {/* Review & Preview Modal */}
      <KycReviewModal
        open={Boolean(activeReviewItem)}
        onOpenChange={(open) => {
          if (!open) setActiveReviewItem(null);
        }}
        item={activeReviewItem}
        onReviewed={handleReviewed}
      />
    </div>
  );
}
