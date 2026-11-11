'use client';

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SlidersHorizontal } from 'lucide-react';
import type {
  ProductShadowDraftDto,
  ShadowDraftOwnerType,
  ShadowDraftStatus,
} from '@shopnetic/contracts';
import {
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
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
import { listShadowDrafts, getShadowDraft } from './api';
import { ShadowDraftDiffModal } from './shadow-draft-diff-modal';

export type StatusFilter = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'all';

const STATUS_OPTIONS: StatusFilter[] = ['pending', 'approved', 'rejected', 'cancelled', 'all'];

function parseStatus(v: string | null): StatusFilter {
  return v && (STATUS_OPTIONS as string[]).includes(v) ? (v as StatusFilter) : 'pending';
}

const OWNER_TYPE_OPTIONS: Array<ShadowDraftOwnerType | 'all'> = [
  'all',
  'product',
  'offer',
  'stock',
];

function parseOwnerType(v: string | null): ShadowDraftOwnerType | 'all' {
  return v && (OWNER_TYPE_OPTIONS as string[]).includes(v)
    ? (v as ShadowDraftOwnerType | 'all')
    : 'all';
}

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
  const tAdmin = useTranslations('admin');
  const searchParams = useSearchParams();
  const highlightId = searchParams.get('target');

  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const debouncedQuery = useDebouncedSearch(q);
  const [status, setStatus] = useState<StatusFilter>(() => parseStatus(searchParams.get('status')));
  const [ownerTypeFilter, setOwnerTypeFilter] = useState<ShadowDraftOwnerType | 'all'>(() =>
    parseOwnerType(searchParams.get('type')),
  );

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [totalCount, setTotalCount] = useState<number | undefined>(undefined);
  const [totalPending, setTotalPending] = useState<number | undefined>(undefined);

  // Active draft for diff modal
  const [activeModalDraft, setActiveModalDraft] = useState<ProductShadowDraftDto | null>(null);

  const filtersActive = status !== 'pending' || ownerTypeFilter !== 'all' || q !== '';

  const clearFilters = () => {
    setQ('');
    setStatus('pending');
    setOwnerTypeFilter('all');
  };

  useUrlParamsSync({
    q: debouncedQuery,
    status: status !== 'pending' ? status : undefined,
    type: ownerTypeFilter !== 'all' ? ownerTypeFilter : undefined,
    target: highlightId ?? undefined,
  });

  // Map StatusFilter to API status
  const apiStatus = useMemo<ShadowDraftStatus | 'all'>(() => {
    switch (status) {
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
  }, [status]);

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

      if (page.totalCount !== undefined) {
        setTotalCount(page.totalCount);
      }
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
    ...(status !== 'all'
      ? {
          tab: status === 'pending' ? 'live' : 'archived',
          setTab: (targetTab: 'live' | 'archived') =>
            setStatus(targetTab === 'live' ? 'pending' : 'all'),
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
    // Update counters if needed
    if (updated.status !== 'pending_review') {
      if (status === 'pending') {
        setTotalCount((prev) => (prev !== undefined ? Math.max(0, prev - 1) : undefined));
      }
      if (totalPending !== undefined) {
        setTotalPending(Math.max(0, totalPending - 1));
      }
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

  const tabFullLabel = t(`reviewQueue.tabs.${status}` as Parameters<typeof t>[0]);
  const tabWord = tabFullLabel.split(/\s+/)[0] ?? 'Pending';
  const currentCount =
    totalCount ?? (status === 'pending' ? totalPending : undefined) ?? list.items.length;
  const displayCount = currentCount > 9 ? '9+' : String(currentCount);
  const badgeText = `${tabWord} - ${displayCount}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader
        title={`${t('reviewQueue.title')} - ${tabWord}`}
        badge={
          <span
            data-testid="review-queue-count-badge"
            className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary"
          >
            {badgeText}
          </span>
        }
        description={t('reviewQueue.subtitle')}
      />

      {/* Toolbar: Search on left, Filters Popover on right */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SearchInput
          value={q}
          onValueChange={setQ}
          onClear={() => setQ('')}
          clearLabel={tAdmin('actions.clear')}
          placeholder={t('reviewQueue.searchPlaceholder')}
          aria-label={t('reviewQueue.searchPlaceholder')}
          className="w-full max-w-xs"
        />

        <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              aria-label={t('reviewQueue.filter.title')}
            >
              <SlidersHorizontal className="size-4" aria-hidden />
              <span>{t('reviewQueue.filter.title')}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent closeLabel={tAdmin('actions.close')} align="start" className="w-72">
            <h3 className="mb-3 pr-6 text-sm font-semibold">{t('reviewQueue.filter.title')}</h3>
            <div className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('reviewQueue.filter.statusLabel')}
                <Select value={status} onValueChange={(val) => setStatus(val as StatusFilter)}>
                  <SelectTrigger aria-label={t('reviewQueue.filter.statusLabel')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">
                      {t('reviewQueue.filter.statusOptions.pending')}
                    </SelectItem>
                    <SelectItem value="approved">
                      {t('reviewQueue.filter.statusOptions.approved')}
                    </SelectItem>
                    <SelectItem value="rejected">
                      {t('reviewQueue.filter.statusOptions.rejected')}
                    </SelectItem>
                    <SelectItem value="cancelled">
                      {t('reviewQueue.filter.statusOptions.cancelled')}
                    </SelectItem>
                    <SelectItem value="all">{t('reviewQueue.filter.statusOptions.all')}</SelectItem>
                  </SelectContent>
                </Select>
              </label>

              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('reviewQueue.filter.typeLabel')}
                <Select
                  value={ownerTypeFilter}
                  onValueChange={(val) => setOwnerTypeFilter(val as ShadowDraftOwnerType | 'all')}
                >
                  <SelectTrigger aria-label={t('reviewQueue.filter.typeLabel')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('reviewQueue.filterOwnerType.all')}</SelectItem>
                    <SelectItem value="product">
                      {t('reviewQueue.filterOwnerType.product')}
                    </SelectItem>
                    <SelectItem value="offer">{t('reviewQueue.filterOwnerType.offer')}</SelectItem>
                    <SelectItem value="stock">{t('reviewQueue.filterOwnerType.stock')}</SelectItem>
                  </SelectContent>
                </Select>
              </label>
            </div>
          </PopoverContent>
        </Popover>

        {filtersActive && (
          <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
            {t('reviewQueue.filter.clear')}
          </Button>
        )}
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
