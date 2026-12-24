'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  adminSellerHealthSortSchema,
  adminSellerHealthTabSchema,
  SELLER_HEALTH_REASON_MAX,
  SELLER_HEALTH_REASON_MIN,
  type AdminSellerHealthRow,
  type AdminSellerHealthSort,
  type AdminSellerHealthTab,
  type SellerHealthLevel,
} from '@shopnetic/contracts';
import {
  Button,
  notify,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  type StatusTone,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useScrollLoad, type ScrollLoadPage } from '@/components/crud/use-scroll-load';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { listSellerHealth, sellerHealthCaseAction, sellerHealthErrorKey } from './api';
import { ReasonDialog } from './reason-dialog';

const TABS = adminSellerHealthTabSchema.options;
const SORTS = adminSellerHealthSortSchema.options;
const SEARCH_MAX = 100;

const LEVEL_TONE: Record<SellerHealthLevel, StatusTone> = {
  good: 'success',
  at_risk: 'warning',
  poor: 'danger',
  not_enough: 'neutral',
};
const CASE_TONE: Record<string, StatusTone> = {
  warning: 'warning',
  offers_hidden: 'danger',
  suggested: 'danger',
  suspended: 'neutral',
};

type Action = 'suspend' | 'keep_watching' | 'restore';
/** Words for the action: "restore" on a warning has no hidden offers, so it reads "End warning". */
type ActionCopy = Action | 'end_warning';

const copyOf = (action: Action, row: AdminSellerHealthRow): ActionCopy =>
  action === 'restore' && row.case?.status === 'warning' ? 'end_warning' : action;

function pct(v: number | null, locale: string): string {
  return v === null
    ? '—'
    : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(v)}%`;
}

/** plan/53 SD-P10: every seller's health, the ladder step, and the staff actions. */
export function SellerHealthList({
  locale,
  basePath,
  canManage,
}: {
  locale: string;
  basePath: string;
  canManage: boolean;
}) {
  const t = useTranslations('sellers.healthPage');
  const tl = useTranslations('sellers.accountHealth');
  const searchParams = useSearchParams();
  const [tab, setTab] = useState<AdminSellerHealthTab>(() => {
    const r = adminSellerHealthTabSchema.safeParse(searchParams.get('tab'));
    return r.success ? r.data : 'all';
  });
  const [sort, setSort] = useState<AdminSellerHealthSort>(() => {
    const r = adminSellerHealthSortSchema.safeParse(searchParams.get('sort'));
    return r.success ? r.data : 'odr';
  });
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const search = useDebouncedSearch(q, 300);
  const [counts, setCounts] = useState<Partial<Record<AdminSellerHealthTab, number>>>({});
  const [pending, setPending] = useState<{ row: AdminSellerHealthRow; action: Action } | null>(
    null,
  );

  useUrlParamsSync({
    tab: tab !== 'all' ? tab : undefined,
    sort: sort !== 'odr' ? sort : undefined,
    q: search || undefined,
  });

  const fetchPage = useCallback(
    async (cursor?: string): Promise<ScrollLoadPage<AdminSellerHealthRow>> => {
      const res = await listSellerHealth({
        tab,
        sort,
        q: search,
        ...(cursor ? { cursor: Number(cursor) } : {}),
      });
      setCounts(res.counts);
      return {
        items: res.rows,
        nextCursor: res.nextCursor === null ? undefined : String(res.nextCursor),
      };
    },
    [tab, sort, search],
  );
  const list = useScrollLoad<AdminSellerHealthRow>(fetchPage, [tab, sort, search]);

  const confirm = async (reason: string): Promise<string | null> => {
    if (!pending?.row.case) return null;
    const { row, action } = pending;
    const c = row.case;
    if (!c) return null;
    try {
      await sellerHealthCaseAction(c.id, {
        action,
        reason,
        expectedUpdatedAt: c.updatedAt,
      });
      notify.saved(t(`toast.${copyOf(action, row)}`, { name: row.name }));
      setPending(null);
      // Reload so the row leaves a tab it no longer belongs to and the counts are right.
      list.retry();
      return null;
    } catch (err) {
      const key = sellerHealthErrorKey(err);
      if (key === 'errors.CONFLICT') {
        setPending(null);
        list.retry();
        notify.error(t(key));
        return null;
      }
      return t(key);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchInput
            value={q}
            onValueChange={setQ}
            onClear={() => setQ('')}
            clearLabel={t('clearSearch')}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            maxLength={SEARCH_MAX}
            inputClassName="min-h-11"
          />
          <Select value={sort} onValueChange={(v) => setSort(adminSellerHealthSortSchema.parse(v))}>
            <SelectTrigger className="sm:w-56" aria-label={t('sortLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s} value={s}>
                  {t(`sort.${s}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
              {counts[x] !== undefined ? ` (${counts[x]})` : ''}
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
                <th className="px-4 py-3">{t('cols.seller')}</th>
                <th className="px-4 py-3">{t('cols.level')}</th>
                <th className="px-4 py-3 text-right">{tl('metric.odr')}</th>
                <th className="px-4 py-3 text-right">{tl('metric.lsr')}</th>
                <th className="px-4 py-3 text-right">{tl('metric.cr')}</th>
                <th className="px-4 py-3 text-right">{tl('metric.vtr')}</th>
                <th className="px-4 py-3">{t('cols.step')}</th>
                <th className="px-4 py-3 text-right">{t('cols.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.items.map((r) => (
                <tr key={r.sellerId} data-testid={`health-row-${r.sellerId}`}>
                  <td className="px-4 py-3">
                    <Link
                      href={`/${locale}/${basePath}/sellers?target=${encodeURIComponent(r.sellerId)}&open=inspect`}
                      className="font-medium hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {r.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {t(`sellerStatus.${r.sellerStatus}`)}
                      {r.openAppealId ? ` · ${t('openAppeal')}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={LEVEL_TONE[r.level]}>{tl(`level.${r.level}`)}</StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(r.odr, locale)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(r.lsr, locale)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(r.cr, locale)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{pct(r.vtr, locale)}</td>
                  <td className="px-4 py-3">
                    {r.case ? (
                      <div className="flex flex-col gap-1">
                        <StatusBadge tone={CASE_TONE[r.case.status] ?? 'neutral'}>
                          {t(`step.${r.case.status}`)}
                        </StatusBadge>
                        {r.case.hiddenOfferCount > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {t('hiddenCount', { count: r.case.hiddenOfferCount })}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {canManage && r.case && r.case.status !== 'suspended' ? (
                      <div className="flex flex-wrap justify-end gap-2">
                        {r.case.status === 'suggested' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPending({ row: r, action: 'keep_watching' })}
                          >
                            {t('actions.keep_watching')}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setPending({ row: r, action: 'restore' })}
                          >
                            {t(`actions.${copyOf('restore', r)}`)}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setPending({ row: r, action: 'suspend' })}
                        >
                          {t('actions.suspend')}
                        </Button>
                      </div>
                    ) : null}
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

      <ReasonDialog
        open={pending !== null}
        title={
          pending
            ? t(`dialogs.${copyOf(pending.action, pending.row)}.title`, { name: pending.row.name })
            : ''
        }
        description={pending ? t(`dialogs.${copyOf(pending.action, pending.row)}.description`) : ''}
        label={t('dialog.reason')}
        confirmLabel={pending ? t(`actions.${copyOf(pending.action, pending.row)}`) : ''}
        min={SELLER_HEALTH_REASON_MIN}
        max={SELLER_HEALTH_REASON_MAX}
        danger={pending?.action === 'suspend'}
        onClose={() => setPending(null)}
        onConfirm={confirm}
      />
    </div>
  );
}
