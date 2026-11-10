'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Spinner,
  StatusBadge,
} from '@shopnetic/ui';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useHighlightTarget } from '@/hooks/use-highlight-target';
import { listShadowDrafts, getShadowDraft, AdminApiError } from './api';
import { ShadowDraftDiffModal } from './shadow-draft-diff-modal';
import { catalogErrorKey } from '@/features/catalog/error-copy';

type TabStatus = 'pending' | 'approved' | 'rejected' | 'all';

export function ReviewQueueList() {
  const t = useTranslations('catalog');
  const searchParams = useSearchParams();
  const highlightId = searchParams.get('target');

  const [tab, setTab] = useState<TabStatus>('pending');
  const [ownerTypeFilter, setOwnerTypeFilter] = useState<ShadowDraftOwnerType | 'all'>('all');
  const [q, setQ] = useState('');
  const debouncedQuery = useDebouncedSearch(q);

  const [items, setItems] = useState<ProductShadowDraftDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [totalPending, setTotalPending] = useState<number | undefined>(undefined);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Active draft for diff modal
  const [activeModalDraft, setActiveModalDraft] = useState<ProductShadowDraftDto | null>(null);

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
    () => highlighted ?? (highlightId ? (items.find((x) => x.id === highlightId) ?? null) : null),
    [highlighted, highlightId, items],
  );

  // Map TabStatus to API status
  const apiStatus = useMemo<ShadowDraftStatus | 'all'>(() => {
    switch (tab) {
      case 'pending':
        return 'pending_review';
      case 'approved':
        return 'approved';
      case 'rejected':
        return 'rejected';
      case 'all':
        return 'all';
    }
  }, [tab]);

  // Initial / filter change fetch
  const fetchDrafts = useCallback(
    async (cursor?: string, append = false) => {
      try {
        if (!append) setLoading(true);
        else setLoadingMore(true);
        setErrorMsg(null);

        const page = await listShadowDrafts({
          status: apiStatus,
          ownerType: ownerTypeFilter,
          ...(debouncedQuery.trim() ? { search: debouncedQuery.trim() } : {}),
          ...(cursor ? { cursor } : {}),
          limit: 25,
        });

        if (append) {
          setItems((prev) => [...prev, ...page.items]);
        } else {
          setItems(page.items);
        }
        setNextCursor(page.nextCursor);
        if (page.totalPending !== undefined) {
          setTotalPending(page.totalPending);
        }
      } catch (err) {
        const code = err instanceof AdminApiError ? err.code : undefined;
        setErrorMsg(t(catalogErrorKey(code) as Parameters<typeof t>[0]));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [apiStatus, ownerTypeFilter, debouncedQuery, t],
  );

  useEffect(() => {
    fetchDrafts();
  }, [fetchDrafts]);

  // Load more pagination
  const handleLoadMore = () => {
    if (!nextCursor || loadingMore) return;
    fetchDrafts(nextCursor, true);
  };

  // Update item after review in modal
  const handleReviewed = (updated: ProductShadowDraftDto) => {
    setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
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
    if (!effectiveHighlighted) return items;
    const exists = items.some((i) => i.id === effectiveHighlighted.id);
    if (exists) {
      // Put highlighted at the very top
      return [effectiveHighlighted, ...items.filter((i) => i.id !== effectiveHighlighted.id)];
    }
    return [effectiveHighlighted, ...items];
  }, [items, effectiveHighlighted]);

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
        <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-1">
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

      {/* Error Banner */}
      {errorMsg && (
        <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
          {errorMsg}
        </div>
      )}

      {/* Main Table / List */}
      <div className="rounded-lg border border-border bg-card overflow-hidden shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-4 py-3">{t('reviewQueue.cols.product')}</th>
              <th className="px-4 py-3">{t('reviewQueue.cols.ownerType')}</th>
              <th className="px-4 py-3">{t('reviewQueue.cols.changedFields')}</th>
              <th className="px-4 py-3">{t('reviewQueue.cols.proposedBy')}</th>
              <th className="px-4 py-3">{t('reviewQueue.cols.proposedAt')}</th>
              <th className="px-4 py-3">{t('reviewQueue.cols.status')}</th>
              <th className="px-4 py-3 text-right">{t('reviewQueue.cols.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading && (
              <tr>
                <td colSpan={7} className="py-16 text-center text-muted-foreground">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <Spinner className="size-6" />
                    <span>Loading review drafts…</span>
                  </div>
                </td>
              </tr>
            )}

            {!loading && displayItems.length === 0 && (
              <tr>
                <td colSpan={7} className="py-16 text-center text-muted-foreground">
                  <div className="max-w-md mx-auto space-y-1">
                    <p className="font-medium text-foreground">{t('reviewQueue.empty')}</p>
                    <p className="text-xs text-muted-foreground">{t('reviewQueue.emptyHint')}</p>
                  </div>
                </td>
              </tr>
            )}

            {!loading &&
              displayItems.map((draft) => {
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
                            className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono text-muted-foreground"
                          >
                            {field}
                          </span>
                        ))}
                      </div>
                    </td>

                    {/* Proposed By */}
                    <td className="px-4 py-3.5 text-xs text-muted-foreground">
                      <div className="font-medium text-foreground">
                        {draft.proposedByType === 'staff' ? 'Staff Admin' : 'Seller Partner'}
                      </div>
                      <div className="font-mono text-[10px] truncate max-w-[120px]">
                        {draft.proposedBy}
                      </div>
                    </td>

                    {/* Proposed At */}
                    <td className="px-4 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                      {new Date(draft.createdAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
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

        {/* Load More Button */}
        {nextCursor && (
          <div className="flex justify-center border-t border-border p-4 bg-muted/20">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleLoadMore}
              disabled={loadingMore}
            >
              {loadingMore && <Spinner className="size-4 mr-2" />}
              Load more drafts
            </Button>
          </div>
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
