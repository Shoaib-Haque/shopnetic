'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type BogoDealView,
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
  Skeleton,
  StatusBadge,
} from '@shopnetic/ui';
import { listSellerBogoDeals, pauseSellerBogoDeal, resumeSellerBogoDeal } from './api';
import { SellerBogoDealFormModal } from './seller-bogo-deal-form-modal';

type TabStatus = CouponStatus | 'all';

/** "Buy 2, get 1 free" in the current locale (BG13). */
export function useDealRewardText(locale: string): (d: BogoReward) => string {
  const t = useTranslations('bogoDeals.reward');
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

export function SellerBogoDealsView({ locale }: { locale: string }) {
  const t = useTranslations('bogoDeals');
  const tc = useTranslations('coupons');
  const rewardText = useDealRewardText(locale);

  const [tab, setTab] = useState<TabStatus>('active');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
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

  useEffect(() => {
    const handle = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(handle);
  }, [search]);

  const load = useCallback(
    async (cursor?: string) => {
      const isMore = cursor !== undefined;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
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
        const res = await listSellerBogoDeals({
          status: tab === 'all' ? undefined : tab,
          q: q || undefined,
          cursor,
          limit: 20,
        });
        if (no !== reqNo.current) return;
        setDeals((prev) => (isMore ? [...prev, ...res.data] : res.data));
        setNextCursor(res.meta.nextCursor);
      } catch {
        if (no === reqNo.current && !isMore) setError('load');
      } finally {
        if (no === reqNo.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [tab, q],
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
    setActionBusy(true);
    setActionError(null);
    try {
      const input = { note: note.trim() || undefined };
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseSellerBogoDeal(pauseTarget.deal.id, input)
          : await resumeSellerBogoDeal(pauseTarget.deal.id, input);
      setDeals((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .filter((x) => tab === 'all' || x.status === tab),
      );
      setPauseTarget(null);
      setNote('');
    } catch (err) {
      setActionError(
        err instanceof Error && 'code' in err && err.code === 'COUPON_PAUSED_BY_ADMIN'
          ? t('errors.pausedByAdmin')
          : err instanceof Error && err.message
            ? err.message
            : t('errors.load'),
      );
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
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="min-h-11"
        >
          {t('create')}
        </Button>
      </div>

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
        <Input
          aria-label={t('searchLabel')}
          placeholder={t('searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 w-full sm:w-56"
        />
      </div>

      {loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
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
          {q ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <ul className="space-y-3">
          {deals.map((deal) => (
            <li
              key={deal.id}
              className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{deal.name}</span>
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
                  {deal.ownerType === 'platform' && (
                    <StatusBadge tone="neutral">{t('paidByShopnetic')}</StatusBadge>
                  )}
                  {deal.pausedBy === 'admin' && (
                    <StatusBadge tone="warning">{tc('pausedByShopnetic')}</StatusBadge>
                  )}
                </div>
                <p className="text-sm font-medium">{rewardText(deal)}</p>
                <p className="text-xs text-muted-foreground">
                  {t('buyLine', { names: listNames(deal.buyProducts) })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('getLine', { names: listNames(deal.getProducts) })}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {t('spentLine', {
                    spent: formatMoney(deal.spentMinor, 'USD', locale),
                    budget:
                      deal.budgetMinor !== null
                        ? formatMoney(deal.budgetMinor, 'USD', locale)
                        : '∞',
                  })}
                </p>
              </div>
              {deal.ownerType === 'seller' && (
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => {
                      setEditing(deal);
                      setModalOpen(true);
                    }}
                  >
                    {tc('edit')}
                  </Button>
                  {(deal.status === 'active' ||
                    (deal.status === 'paused' && deal.pausedBy !== 'admin')) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11"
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
              )}
            </li>
          ))}
        </ul>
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

      <SellerBogoDealFormModal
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
              <label className="text-sm font-medium" htmlFor="sbogo-note">
                {tc('noteLabel')}
              </label>
              <Input
                id="sbogo-note"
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
