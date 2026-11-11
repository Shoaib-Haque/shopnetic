'use client';

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type {
  ProductShadowDraftDto,
  ShadowDraftOwnerType,
  ShadowDraftStatus,
} from '@shopnetic/contracts';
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
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { listShadowDrafts, getShadowDraft } from './api';
import { ShadowDraftDiffModal } from './shadow-draft-diff-modal';

type TabStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'all';

export function humanizeFieldKey(
  field: string,
  t: (key: Parameters<ReturnType<typeof useTranslations<'catalog'>>>[0]) => string,
): string {
  const map: Record<string, string> = {
    titleI18n: 'title',
    title: 'title',
    descriptionI18n: 'description',
    description: 'description',
    brandId: 'brand',
    categoryId: 'category',
    slug: 'slug',
    currency: 'currency',
    basePriceMinor: 'basePrice',
    priceMinor: 'price',
    condition: 'condition',
    conditionNotes: 'conditionNotes',
    spec: 'spec',
  };
  const key = map[field] ?? (field.startsWith('spec.') ? 'spec' : field);
  try {
    return t(`reviewQueue.fields.${key}` as Parameters<typeof t>[0]);
  } catch {
    return field;
  }
}

export function ReviewQueueList() {
  const t = useTranslations('catalog');
  const searchParams = useSearchParams();
  const highlightId = searchParams.get('target');

  const [tab, setTab] = useState<TabStatus>('pending');
  const [ownerTypeFilter, setOwnerTypeFilter] = useState<ShadowDraftOwnerType | 'all'>('all');
  const [q, setQ] = useState('');
  const debouncedQuery = useDebouncedSearch(q);

  const [totalPending, setTotalPending] = useState<number | undefined>(undefined);

  // Active draft for diff modal
  const [activeModalDraft, setActiveModalDraft] = useState<ProductShadowDraftDto | null>(null);

  // Map TabStatus to API status
  const apiStatus = useMemo<ShadowDraftStatus | 'all'>(() => {
    switch (tab) {
      case 'pending':
        return 'pending_review';
      case 'approved':
        return 'approved';
      case 'rejected':
        return 'rejected';
      case 'cancelled':
        return 'cancelled';
      case 'all':
        return 'all';
    }
  }, [tab]);

  // Page fetching using standard useScrollLoad hook
  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<ProductShadowDraftDto>> => {
      const page = await listShadowDrafts({
        status: apiStatus,
        ownerType: ownerTypeFilter,
        ...(debouncedQuery.trim() ? { search: debouncedQuery.trim() } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      });

      if (page.totalPending !== undefined) {
        setTotalPending(page.totalPending);
      }

      return { items: page.items, nextCursor: page.nextCursor ?? undefined };
    },
    [apiStatus, ownerTypeFilter, debouncedQuery],
  );

  const list = useScrollLoad<ProductShadowDraftDto>(fetchPage, [
    apiStatus,
    ownerTypeFilter,
    debouncedQuery,
  ]);

  // Deep-linking target via useHighlightTarget
  const [highlighted, setHighlighted] = useHighlightTarget<ProductShadowDraftDto>({
    targetId: highlightId,
    fetchById: getShadowDraft,
    ...(tab !== 'all'
      ? {
          tab: tab === 'pending' ? 'live' : 'archived',
          setTab: (targetTab: 'live' | 'archived') =>
            setTab(targetTab === 'live' ? 'pending' : 'all'),
          isArchived: (d: ProductShadowDraftDto) => d.status !== 'pending_review',
        }
      : {}),
  });

  const effectiveHighlighted = useMemo(
    () =>
      highlighted ?? (highlightId ? (list.items.find((x) => x.id === highlightId) ?? null) : null),
    [highlighted, highlightId, list.items],
  );

  // Update item after review in modal
  const handleReviewed = (updated: ProductShadowDraftDto) => {
    list.setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (highlighted?.id === updated.id) {
      setHighlighted(updated);
    }
    // Update total pending counter if needed
    if (totalPending !== undefined && updated.status !== 'pending_review') {
      setTotalPending(Math.max(0, totalPending - 1));
    }
  };

  // Combine pinned highlight item with items (avoid duplication per AGENTS.md §5.5)
  const displayItems = useMemo(() => {
    if (!effectiveHighlighted) return list.items;
    const exists = list.items.some((i) => i.id === effectiveHighlighted.id);
    if (exists) {
      // Put highlighted at the very top
      return [effectiveHighlighted, ...list.items.filter((i) => i.id !== effectiveHighlighted.id)];
    }
    return [effectiveHighlighted, ...list.items];
  }, [list.items, effectiveHighlighted]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t('reviewQueue.title')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('reviewQueue.subtitle')}</p>
      </div>

      {/* Tabs & Filters */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        {/* Status Tabs */}
        <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-1 flex-wrap">
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'pending'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('reviewQueue.tabs.pending')}
            {totalPending !== undefined && totalPending > 0 && (
              <span className="rounded-full bg-primary/10 px-1.5 py-0.2 text-[10px] font-semibold text-primary">
                {totalPending}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('approved')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'approved'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('reviewQueue.tabs.approved')}
          </button>
          <button
            type="button"
            onClick={() => setTab('rejected')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'rejected'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('reviewQueue.tabs.rejected')}
          </button>
          <button
            type="button"
            onClick={() => setTab('cancelled')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'cancelled'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('reviewQueue.tabs.cancelled')}
          </button>
          <button
            type="button"
            onClick={() => setTab('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'all'
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t('reviewQueue.tabs.all')}
          </button>
        </div>

        {/* Search & Owner Filter */}
        <div className="flex flex-1 items-center gap-2 sm:max-w-md sm:justify-end">
          <div className="w-full sm:w-64">
            <SearchInput
              value={q}
              onValueChange={setQ}
              placeholder={t('reviewQueue.searchPlaceholder')}
              aria-label={t('reviewQueue.searchPlaceholder')}
            />
          </div>

          <Select
            value={ownerTypeFilter}
            onValueChange={(val) => setOwnerTypeFilter(val as ShadowDraftOwnerType | 'all')}
          >
            <SelectTrigger className="w-32 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('reviewQueue.filterOwnerType.all')}</SelectItem>
              <SelectItem value="product">{t('reviewQueue.filterOwnerType.product')}</SelectItem>
              <SelectItem value="offer">{t('reviewQueue.filterOwnerType.offer')}</SelectItem>
              <SelectItem value="stock">{t('reviewQueue.filterOwnerType.stock')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Main Container */}
      <div className="space-y-4">
        {/* Loading Skeleton */}
        {list.loading && list.items.length === 0 && <ScrollLoadSkeleton />}

        {/* Error Banner */}
        {list.loadError && list.items.length === 0 && <ScrollLoadError onRetry={list.retry} />}

        {/* Empty State */}
        {!list.loading && !list.loadError && displayItems.length === 0 && (
          <div className="rounded-lg border border-border bg-card p-12 text-center text-muted-foreground">
            <div className="max-w-md mx-auto space-y-1">
              <p className="font-medium text-foreground">{t('reviewQueue.empty')}</p>
              <p className="text-xs text-muted-foreground">{t('reviewQueue.emptyHint')}</p>
            </div>
          </div>
        )}

        {/* Desktop Table (hidden below lg) */}
        {displayItems.length > 0 && (
          <div className="hidden lg:block rounded-lg border border-border bg-card overflow-hidden shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">{t('reviewQueue.cols.product')}</th>
                  <th className="px-4 py-3">{t('reviewQueue.cols.ownerType')}</th>
                  <th className="px-4 py-3">{t('reviewQueue.cols.changedFields')}</th>
                  <th className="px-4 py-3">{t('reviewQueue.cols.proposed')}</th>
                  <th className="px-4 py-3">{t('reviewQueue.cols.status')}</th>
                  <th className="px-4 py-3 text-right">{t('reviewQueue.cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {displayItems.map((draft) => {
                  const isTarget = effectiveHighlighted?.id === draft.id;
                  const isPending = draft.status === 'pending_review';

                  return (
                    <tr
                      key={draft.id}
                      className={`transition-colors hover:bg-muted/40 ${
                        isTarget ? 'bg-primary/5 ring-1 ring-inset ring-primary/20' : ''
                      }`}
                    >
                      {/* Product */}
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {draft.productTitle?.['en'] ?? draft.productSlug ?? 'Product'}
                        </div>
                        {draft.productSlug && (
                          <div className="font-mono text-xs text-muted-foreground">
                            {draft.productSlug}
                          </div>
                        )}
                      </td>

                      {/* Owner Type */}
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center rounded-md border border-border bg-muted/60 px-2 py-0.5 text-xs font-medium uppercase text-muted-foreground">
                          {draft.ownerType}
                        </span>
                      </td>

                      {/* Changed fields */}
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1 max-w-xs">
                          {draft.changedFields.map((field) => (
                            <span
                              key={field}
                              className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                              title={field}
                            >
                              {humanizeFieldKey(field, t)}
                            </span>
                          ))}
                        </div>
                      </td>

                      {/* Proposed By & At (Combined) */}
                      <td className="px-4 py-3.5 text-xs text-muted-foreground">
                        <div className="font-medium text-foreground">
                          {draft.proposedByType === 'staff' ? 'Staff Admin' : 'Seller Partner'}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {new Date(draft.createdAt).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                        <div className="font-mono text-[10px] text-muted-foreground/75 truncate max-w-[120px]">
                          {draft.proposedBy}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3.5">
                        <StatusBadge
                          tone={
                            draft.status === 'approved'
                              ? 'success'
                              : draft.status === 'rejected'
                                ? 'danger'
                                : draft.status === 'pending_review'
                                  ? 'warning'
                                  : 'neutral'
                          }
                        >
                          {t(`reviewQueue.status.${draft.status}`)}
                        </StatusBadge>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          size="sm"
                          variant={isPending ? 'primary' : 'outline'}
                          onClick={() => setActiveModalDraft(draft)}
                        >
                          {isPending ? t('reviewQueue.reviewBtn') : t('reviewQueue.viewDiffBtn')}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Mobile Card View (lg:hidden) */}
        {displayItems.length > 0 && (
          <div className="lg:hidden space-y-3">
            {displayItems.map((draft) => {
              const isTarget = effectiveHighlighted?.id === draft.id;
              const isPending = draft.status === 'pending_review';

              return (
                <div
                  key={draft.id}
                  className={`rounded-xl border bg-card p-4 space-y-3 shadow-sm transition-colors ${
                    isTarget
                      ? 'border-primary/40 bg-primary/5 ring-1 ring-primary/20'
                      : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-sm text-foreground">
                        {draft.productTitle?.['en'] ?? draft.productSlug ?? 'Product'}
                      </div>
                      {draft.productSlug && (
                        <div className="font-mono text-xs text-muted-foreground">
                          {draft.productSlug}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="inline-flex items-center rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                        {draft.ownerType}
                      </span>
                      <StatusBadge
                        tone={
                          draft.status === 'approved'
                            ? 'success'
                            : draft.status === 'rejected'
                              ? 'danger'
                              : draft.status === 'pending_review'
                                ? 'warning'
                                : 'neutral'
                        }
                        className="text-[10px]"
                      >
                        {t(`reviewQueue.status.${draft.status}`)}
                      </StatusBadge>
                    </div>
                  </div>

                  {/* Proposed Changes */}
                  <div className="space-y-1 pt-1 border-t border-border/50">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">
                      {t('reviewQueue.cols.changedFields')}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {draft.changedFields.map((field) => (
                        <span
                          key={field}
                          className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                          title={field}
                        >
                          {humanizeFieldKey(field, t)}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Proposed By & At */}
                  <div className="flex items-center justify-between text-xs pt-2 border-t border-border/50 text-muted-foreground">
                    <div>
                      <span className="font-medium text-foreground">
                        {draft.proposedByType === 'staff' ? 'Staff Admin' : 'Seller Partner'}
                      </span>
                      <span className="mx-1.5">•</span>
                      <span>
                        {new Date(draft.createdAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={isPending ? 'primary' : 'outline'}
                      onClick={() => setActiveModalDraft(draft)}
                    >
                      {isPending ? t('reviewQueue.reviewBtn') : t('reviewQueue.viewDiffBtn')}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Scroll Load Footer */}
        {displayItems.length > 0 && (
          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.retry}
          />
        )}
      </div>

      {/* Diff Review Modal */}
      <ShadowDraftDiffModal
        draft={activeModalDraft}
        open={activeModalDraft !== null}
        onOpenChange={(open) => {
          if (!open) setActiveModalDraft(null);
        }}
        onReviewed={handleReviewed}
      />
    </div>
  );
}
