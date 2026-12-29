'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type CouponStatus, type CouponView } from '@shopnetic/contracts';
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
import {
  SellerCouponError,
  acceptCoFundedCoupon,
  listSellerCoFundedCoupons,
  listSellerCoupons,
  pauseSellerCoupon,
  resumeSellerCoupon,
  stopCoFundedCoupon,
} from './api';
import { SellerCouponFormModal } from './seller-coupon-form-modal';

type TabStatus = CouponStatus | 'all';

export function SellerCouponsView({ locale }: { locale: string }) {
  const t = useTranslations('coupons');

  const [tab, setTab] = useState<TabStatus>('active');
  const [search, setSearch] = useState('');

  const [coupons, setCoupons] = useState<CouponView[]>([]);
  const [coFunded, setCoFunded] = useState<CouponView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'load' | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CouponView | null>(null);

  const [pauseTarget, setPauseTarget] = useState<{
    coupon: CouponView;
    action: 'pause' | 'resume';
  } | null>(null);
  const [note, setNote] = useState('');
  const [stopTarget, setStopTarget] = useState<CouponView | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  /** Offer whose accept did not go through: its terms changed meanwhile, or the call failed. */
  const [acceptIssue, setAcceptIssue] = useState<{
    id: string;
    kind: 'changed' | 'failed' | 'offline';
  } | null>(null);

  const reqNo = useRef(0);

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
        const [ownRes, coRes] = await Promise.all([
          listSellerCoupons({
            status: tab === 'all' ? undefined : tab,
            q: search.trim() || undefined,
            cursor,
            limit: 20,
          }),
          isMore ? Promise.resolve(null) : listSellerCoFundedCoupons({ limit: 50 }),
        ]);
        if (no !== reqNo.current) return;
        setCoupons((prev) => (isMore ? [...prev, ...ownRes.data] : ownRes.data));
        setNextCursor(ownRes.meta.nextCursor);
        if (coRes) setCoFunded(coRes.data);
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
    [tab, search],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaved = (saved: CouponView) => {
    setModalOpen(false);
    setEditing(null);
    setCoupons((prev) => {
      const exists = prev.some((c) => c.id === saved.id);
      if (exists) return prev.map((c) => (c.id === saved.id ? saved : c));
      return [saved, ...prev];
    });
  };

  const handlePauseResume = async () => {
    if (!pauseTarget || actionBusy) return;
    setActionBusy(true);
    try {
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseSellerCoupon(pauseTarget.coupon.id, note.trim() ? { note: note.trim() } : {})
          : await resumeSellerCoupon(
              pauseTarget.coupon.id,
              note.trim() ? { note: note.trim() } : {},
            );
      setCoupons((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setPauseTarget(null);
      setNote('');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAccept = async (c: CouponView) => {
    if (actionBusy) return;
    setActionBusy(true);
    setAcceptIssue(null);
    try {
      const updated = await acceptCoFundedCoupon(c.id, { expectedUpdatedAt: c.updatedAt });
      setCoFunded((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    } catch (err) {
      const offline = !navigator.onLine;
      let kind: 'changed' | 'failed' | 'offline' = offline ? 'offline' : 'failed';
      if (err instanceof SellerCouponError && err.status === 409) {
        // Say "changed" only once the new terms are on the screen.
        try {
          setCoFunded((await listSellerCoFundedCoupons({ limit: 50 })).data);
          kind = 'changed';
        } catch {
          // The old terms stay; the next click is refused again and loads them again.
        }
      }
      setAcceptIssue({ id: c.id, kind });
    } finally {
      setActionBusy(false);
    }
  };

  const handleStop = async () => {
    if (!stopTarget || actionBusy) return;
    setActionBusy(true);
    try {
      const updated = await stopCoFundedCoupon(stopTarget.id);
      setCoFunded((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setStopTarget(null);
    } finally {
      setActionBusy(false);
    }
  };

  const discountLabel = (c: CouponView) =>
    c.kind === 'free_shipping'
      ? c.maxDiscountMinor !== null
        ? t('freeShippingCapped', { cap: formatMoney(c.maxDiscountMinor, 'USD', locale) })
        : t('freeShipping')
      : c.kind === 'percent' && c.percentBps !== null
        ? `${c.percentBps / 100}%`
        : formatMoney(c.amountMinor ?? 0, 'USD', locale);

  const day = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
  /** Everything Shopnetic can still change before the seller accepts. */
  const offerTerms = (c: CouponView) =>
    [
      t('terms.dates', { from: day(c.startsAt), to: day(c.endsAt) }),
      ...(c.kind === 'percent' && c.maxDiscountMinor !== null
        ? [t('terms.cap', { amount: formatMoney(c.maxDiscountMinor, 'USD', locale) })]
        : []),
      c.minSpendMinor > 0
        ? t('terms.minSpend', { amount: formatMoney(c.minSpendMinor, 'USD', locale) })
        : t('terms.noMinSpend'),
      c.budgetMinor !== null
        ? t('terms.budget', { amount: formatMoney(c.budgetMinor, 'USD', locale) })
        : t('terms.noBudget'),
      ...(c.maxRedemptions !== null ? [t('terms.maxUses', { count: c.maxRedemptions })] : []),
      t('terms.perBuyer', { count: c.maxPerBuyer }),
      t(c.appliesToSaleItems ? 'terms.saleItems' : 'terms.noSaleItems'),
    ].join(' · ');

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
        >
          {t('create')}
        </Button>
      </div>

      {/* Own shop coupons */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-lg border bg-card p-1" role="tablist">
            {(['active', 'paused', 'ended', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={tab === s}
                onClick={() => setTab(s)}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                  tab === s
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(`tabs.${s}`)}
              </button>
            ))}
          </div>

          <Input
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-56"
          />
        </div>

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : error ? (
          <div className="rounded-xl border bg-card p-6 text-center space-y-3">
            <p className="text-sm text-destructive">{t(`errors.${error}`)}</p>
            <Button variant="outline" onClick={() => void load()}>
              {t('retry')}
            </Button>
          </div>
        ) : coupons.length === 0 ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            {search.trim() ? t('emptyFiltered') : tab === 'active' ? t('emptyActive') : t('empty')}
          </div>
        ) : (
          <div className="divide-y rounded-xl border bg-card">
            {coupons.map((c) => {
              const pausedByAdmin = c.status === 'paused' && c.pausedBy === 'admin';
              return (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">{c.code}</span>
                      <span className="text-sm font-medium">{c.name}</span>
                      <StatusBadge tone="neutral">{discountLabel(c)}</StatusBadge>
                      <StatusBadge tone={c.isPublic ? 'success' : 'neutral'}>
                        {t(c.isPublic ? 'public' : 'private')}
                      </StatusBadge>
                      <StatusBadge
                        tone={
                          c.status === 'active'
                            ? 'success'
                            : c.status === 'paused'
                              ? 'warning'
                              : 'neutral'
                        }
                      >
                        {pausedByAdmin ? t('pausedByShopnetic') : t(`status.${c.status}`)}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('usesLabel', {
                        count: c.redemptionCount,
                        max: c.maxRedemptions ?? '∞',
                      })}{' '}
                      ·{' '}
                      {t('spentLabel', {
                        spent: formatMoney(c.spentMinor, 'USD', locale),
                        budget:
                          c.budgetMinor !== null ? formatMoney(c.budgetMinor, 'USD', locale) : '∞',
                      })}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(c);
                        setModalOpen(true);
                      }}
                    >
                      {t('edit')}
                    </Button>
                    {c.status !== 'ended' && !pausedByAdmin && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNote('');
                          setPauseTarget({
                            coupon: c,
                            action: c.status === 'active' ? 'pause' : 'resume',
                          });
                        }}
                      >
                        {t(c.status === 'active' ? 'pause' : 'resume')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {nextCursor && (
          <div className="flex justify-center">
            <Button variant="outline" loading={loadingMore} onClick={() => void load(nextCursor)}>
              {t('loadMore')}
            </Button>
          </div>
        )}
      </section>

      {/* Co-funded offers from Shopnetic */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('coFundedTitle')}</h2>
        {coFunded.length === 0 ? (
          <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
            {t('coFundedEmpty')}
          </div>
        ) : (
          <div className="divide-y rounded-xl border bg-card">
            {coFunded.map((c) => {
              const platformPct = c.platformSharePct ?? 50;
              const sellerPct = 100 - platformPct;
              const stopped = c.sellerStoppedAt !== null;
              const accepted = c.sellerAcceptedAt !== null;
              return (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">{c.code}</span>
                      <span className="text-sm font-medium">{c.name}</span>
                      <StatusBadge tone="neutral">{discountLabel(c)}</StatusBadge>
                      <StatusBadge tone={stopped ? 'danger' : accepted ? 'success' : 'warning'}>
                        {stopped
                          ? t('coFundedStopped')
                          : accepted
                            ? t('coFundedAccepted')
                            : t('coFundedPending')}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('coFundedSplit', { platformPct, sellerPct })}
                    </p>
                    <p className="text-xs text-muted-foreground">{offerTerms(c)}</p>
                    {acceptIssue?.id === c.id && (
                      <p
                        role="alert"
                        className={
                          acceptIssue.kind === 'changed'
                            ? 'text-sm font-medium text-warning'
                            : 'text-sm text-destructive'
                        }
                      >
                        {acceptIssue.kind === 'offline'
                          ? t('errors.offline')
                          : t(acceptIssue.kind === 'changed' ? 'offerChanged' : 'errors.accept')}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {!accepted && !stopped && c.status !== 'ended' && (
                      <Button size="sm" disabled={actionBusy} onClick={() => void handleAccept(c)}>
                        {t('acceptOffer')}
                      </Button>
                    )}
                    {accepted && !stopped && c.status !== 'ended' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={actionBusy}
                        onClick={() => setStopTarget(c)}
                      >
                        {t('stopOffer')}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <SellerCouponFormModal
        open={modalOpen}
        coupon={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onSaved={handleSaved}
      />

      <Modal
        open={pauseTarget !== null}
        onOpenChange={(next: boolean) => (!next ? setPauseTarget(null) : undefined)}
      >
        <ModalContent className="max-w-md">
          <ModalHeader>
            <ModalTitle>
              {pauseTarget
                ? t(pauseTarget.action === 'pause' ? 'pauseTitle' : 'resumeTitle', {
                    code: pauseTarget.coupon.code,
                  })
                : ''}
            </ModalTitle>
          </ModalHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="seller-coupon-note" className="text-sm font-medium">
                {t('noteLabel')}
              </label>
              <Input
                id="seller-coupon-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('notePlaceholder')}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPauseTarget(null)} disabled={actionBusy}>
                {t('cancel')}
              </Button>
              <Button
                loading={actionBusy}
                disabled={actionBusy}
                onClick={() => void handlePauseResume()}
              >
                {t('confirm')}
              </Button>
            </div>
          </div>
        </ModalContent>
      </Modal>

      <Modal
        open={stopTarget !== null}
        onOpenChange={(next: boolean) => (!next ? setStopTarget(null) : undefined)}
      >
        <ModalContent className="max-w-md">
          <ModalHeader>
            <ModalTitle>{stopTarget ? t('stopTitle', { code: stopTarget.code }) : ''}</ModalTitle>
          </ModalHeader>
          <p className="text-sm text-muted-foreground">{t('stopWarning')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setStopTarget(null)} disabled={actionBusy}>
              {t('cancel')}
            </Button>
            <Button
              variant="destructive"
              loading={actionBusy}
              disabled={actionBusy}
              onClick={() => void handleStop()}
            >
              {t('stopConfirm')}
            </Button>
          </div>
        </ModalContent>
      </Modal>
    </div>
  );
}
