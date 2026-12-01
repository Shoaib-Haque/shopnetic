'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type BogoDealView,
  type BogoOwnerType,
  type BogoReward,
  type CouponStatus,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusBadge,
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useOnline } from '@/hooks/use-online';
import { listAdminBogoDeals, pauseAdminBogoDeal, resumeAdminBogoDeal } from './api';
import { BogoDealFormModal } from './bogo-deal-form-modal';

type TabStatus = CouponStatus | 'all';
type OwnerFilter = BogoOwnerType | 'all';

/** "Buy 2, get 1 free" in the current locale (BG13). */
export function useDealRewardText(locale: string): (d: BogoReward) => string {
  const t = useTranslations('coupons.bogoDeals.reward');
  return (d) =>
    d.rewardKind === 'free'
      ? t('free', { buy: d.buyQty, get: d.getQty })
      : d.rewardKind === 'percent'
        ? t('percent', { buy: d.buyQty, get: d.getQty, percent: (d.percentBps ?? 0) / 100 })
        : t('fixed', {
            buy: d.buyQty,
            get: d.getQty,
            amount: formatMoney(d.amountMinor ?? 0, 'USD', locale),
          });
}

export function BogoDealsView({ locale }: { locale: string }) {
  const t = useTranslations('coupons.bogoDeals');
  const tc = useTranslations('coupons');
  const online = useOnline();
  const rewardText = useDealRewardText(locale);

  const [tab, setTab] = useState<TabStatus>('active');
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('all');
  const [search, setSearch] = useState('');
  const debouncedQ = useDebouncedSearch(search);

  const [deals, setDeals] = useState<BogoDealView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'load' | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BogoDealView | null>(null);
  const [pauseTarget, setPauseTarget] = useState<{
    deal: BogoDealView;
    action: 'pause' | 'resume';
  } | null>(null);
  const [note, setNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const reqNo = useRef(0);

  const load = useCallback(
    async (cursor?: string) => {
      const isMore = cursor !== undefined;
      if (!online) {
        if (!isMore) {
          setError('offline');
          setLoading(false);
        }
        return;
      }
      const no = ++reqNo.current;
      if (isMore) setLoadingMore(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await listAdminBogoDeals({
          status: tab === 'all' ? undefined : tab,
          ownerType: ownerFilter === 'all' ? undefined : ownerFilter,
          q: debouncedQ.trim() || undefined,
          cursor,
          limit: 20,
        });
        if (no !== reqNo.current) return;
        setDeals((prev) => (isMore ? [...prev, ...res.data] : res.data));
        setNextCursor(res.meta.nextCursor);
      } catch {
        if (no !== reqNo.current) return;
        if (!isMore) setError('load');
      } finally {
        if (no === reqNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [online, tab, ownerFilter, debouncedQ],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaved = (saved: BogoDealView) => {
    setModalOpen(false);
    setEditing(null);
    // A save can change the status (a budget raise reopens an ended deal), so the row leaves a
    // tab it no longer belongs to, as after pause/resume.
    setDeals((prev) =>
      (prev.some((x) => x.id === saved.id)
        ? prev.map((x) => (x.id === saved.id ? saved : x))
        : [saved, ...prev]
      ).filter((x) => tab === 'all' || x.status === tab),
    );
  };

  const handlePauseResume = async () => {
    if (!pauseTarget || actionBusy) return;
    if (!online) {
      setActionError(t('errors.offline'));
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const input = { note: note.trim() || undefined };
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseAdminBogoDeal(pauseTarget.deal.id, input)
          : await resumeAdminBogoDeal(pauseTarget.deal.id, input);
      setDeals((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .filter((x) => tab === 'all' || x.status === tab),
      );
      setPauseTarget(null);
      setNote('');
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('errors.load'));
    } finally {
      setActionBusy(false);
    }
  };

  const listNames = (products: BogoDealView['buyProducts']) =>
    products.length <= 2
      ? products.map((p) => p.title).join(', ')
      : t('productsMore', {
          first: products
            .map((p) => p.title)
            .slice(0, 2)
            .join(', '),
          count: products.length - 2,
        });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setModalOpen(true);
            }}
            className="min-h-11"
          >
            {t('create')}
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
          {(['active', 'paused', 'ended', 'all'] as const).map((status) => (
            <Button
              key={status}
              role="tab"
              aria-selected={tab === status}
              variant={tab === status ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setTab(status)}
              className="min-h-11"
            >
              {tc(`tabs.${status}`)}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 w-48"
          />
          <Select
            value={ownerFilter}
            onValueChange={(v) => {
              if (v === 'all' || v === 'platform' || v === 'seller') setOwnerFilter(v);
            }}
          >
            <SelectTrigger className="h-11 w-40" aria-label={tc('ownerLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tc('allOwners')}</SelectItem>
              <SelectItem value="platform">{tc('ownerTypes.platform')}</SelectItem>
              <SelectItem value="seller">{tc('ownerTypes.seller')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${error}`)}</p>
          <Button variant="outline" onClick={() => void load()} className="min-h-11">
            {tc('retry')}
          </Button>
        </div>
      ) : deals.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {search || ownerFilter !== 'all' ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.name')}</th>
                <th className="px-4 py-3">{tc('columns.owner')}</th>
                <th className="px-4 py-3">{t('columns.deal')}</th>
                <th className="px-4 py-3">{tc('columns.spent')}</th>
                <th className="px-4 py-3">{tc('columns.status')}</th>
                <th className="px-4 py-3 text-right">{tc('columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {deals.map((deal) => (
                <tr key={deal.id} className="align-top hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <div className="font-semibold">{deal.name}</div>
                    {deal.appliesToSaleItems && (
                      <div className="mt-1">
                        <StatusBadge tone="neutral">{tc('badges.saleItems')}</StatusBadge>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div>{tc(`ownerTypes.${deal.ownerType}`)}</div>
                    <div className="text-xs text-muted-foreground">{deal.sellerName}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{rewardText(deal)}</div>
                    <div className="text-xs text-muted-foreground">
                      {t('buyLine', { names: listNames(deal.buyProducts) })}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t('getLine', { names: listNames(deal.getProducts) })}
                    </div>
                    {deal.maxSetsPerOrder !== null && (
                      <div className="text-xs text-muted-foreground">
                        {t('maxSetsLine', { count: deal.maxSetsPerOrder })}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(deal.spentMinor, 'USD', locale)} /{' '}
                    {deal.budgetMinor !== null ? formatMoney(deal.budgetMinor, 'USD', locale) : '∞'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      tone={
                        deal.status === 'active'
                          ? 'success'
                          : deal.status === 'paused'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {tc(`status.${deal.status}`)}
                    </StatusBadge>
                    {deal.pausedBy && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {t(`pausedBy.${deal.pausedBy}`)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {deal.ownerType === 'platform' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-10"
                          onClick={() => {
                            setEditing(deal);
                            setModalOpen(true);
                          }}
                        >
                          {tc('edit')}
                        </Button>
                      )}
                      {(deal.status === 'active' || deal.status === 'paused') && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="min-h-10"
                          onClick={() => {
                            setNote('');
                            setActionError(null);
                            setPauseTarget({
                              deal,
                              action: deal.status === 'active' ? 'pause' : 'resume',
                            });
                          }}
                        >
                          {deal.status === 'active' ? tc('pause') : tc('resume')}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={loadingMore}
            disabled={loadingMore}
            onClick={() => void load(nextCursor)}
            className="min-h-11"
          >
            {tc('loadMore')}
          </Button>
        </div>
      )}

      <BogoDealFormModal
        open={modalOpen}
        deal={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onSaved={handleSaved}
      />

      <Modal
        open={pauseTarget !== null}
        onOpenChange={(next: boolean) => {
          if (!next) {
            setPauseTarget(null);
            setActionError(null);
          }
        }}
      >
        <ModalContent className="max-w-md p-6">
          <ModalHeader>
            <ModalTitle>
              {pauseTarget
                ? t(pauseTarget.action === 'pause' ? 'pauseTitle' : 'resumeTitle', {
                    name: pauseTarget.deal.name,
                  })
                : ''}
            </ModalTitle>
          </ModalHeader>
          <div className="space-y-4">
            {actionError && (
              <div
                role="alert"
                className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {actionError}
              </div>
            )}
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-pause-note">
                {tc('noteLabel')}
              </label>
              <Input
                id="bogo-pause-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tc('notePlaceholder')}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPauseTarget(null)} className="min-h-11">
                {tc('cancel')}
              </Button>
              <Button
                loading={actionBusy}
                onClick={() => void handlePauseResume()}
                className="min-h-11"
              >
                {tc('confirm')}
              </Button>
            </div>
          </div>
        </ModalContent>
      </Modal>
    </div>
  );
}
