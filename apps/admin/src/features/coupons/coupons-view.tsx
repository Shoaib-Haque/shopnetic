'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type CouponOwnerType,
  type CouponStatus,
  type CouponView,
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
import { listAdminCoupons, pauseAdminCoupon, resumeAdminCoupon } from './api';
import { CouponFormModal } from './coupon-form-modal';

type TabStatus = CouponStatus | 'all';
type OwnerFilter = CouponOwnerType | 'all';

export function CouponsView({ locale }: { locale: string }) {
  const t = useTranslations('coupons');
  const online = useOnline();

  const [tab, setTab] = useState<TabStatus>('active');
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('all');
  const [search, setSearch] = useState('');
  const debouncedQ = useDebouncedSearch(search);

  const [coupons, setCoupons] = useState<CouponView[]>([]);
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
  const [actionBusy, setActionBusy] = useState(false);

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
        const res = await listAdminCoupons({
          status: tab === 'all' ? undefined : tab,
          ownerType: ownerFilter === 'all' ? undefined : ownerFilter,
          q: debouncedQ.trim() || undefined,
          cursor,
          limit: 20,
        });
        if (no !== reqNo.current) return;
        setCoupons((prev) => (isMore ? [...prev, ...res.data] : res.data));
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
          ? await pauseAdminCoupon(pauseTarget.coupon.id, note.trim() ? { note: note.trim() } : {})
          : await resumeAdminCoupon(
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

  const discountLabel = (c: CouponView) =>
    c.kind === 'free_shipping'
      ? c.maxDiscountMinor !== null
        ? t('freeShippingCapped', { cap: formatMoney(c.maxDiscountMinor, 'USD', locale) })
        : t('freeShipping')
      : c.kind === 'percent' && c.percentBps !== null
        ? `${c.percentBps / 100}%`
        : formatMoney(c.amountMinor ?? 0, 'USD', locale);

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
          >
            {t('create')}
          </Button>
        }
      />

      {/* Tabs + Filters */}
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

        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label={t('searchLabel')}
            placeholder={t('searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-52"
          />
          <Select value={ownerFilter} onValueChange={(v) => setOwnerFilter(v as OwnerFilter)}>
            <SelectTrigger className="w-40" aria-label={t('ownerLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('allOwners')}</SelectItem>
              <SelectItem value="platform">{t('ownerTypes.platform')}</SelectItem>
              <SelectItem value="seller">{t('ownerTypes.seller')}</SelectItem>
              <SelectItem value="co_funded">{t('ownerTypes.co_funded')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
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
          {debouncedQ.trim() || ownerFilter !== 'all' ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.code')}</th>
                <th className="px-4 py-3">{t('columns.owner')}</th>
                <th className="px-4 py-3">{t('columns.discount')}</th>
                <th className="px-4 py-3">{t('columns.uses')}</th>
                <th className="px-4 py-3">{t('columns.spent')}</th>
                <th className="px-4 py-3">{t('columns.status')}</th>
                <th className="px-4 py-3 text-right">{t('columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {coupons.map((c) => (
                <tr key={c.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <div className="font-mono font-semibold">{c.code}</div>
                    <div className="text-xs text-muted-foreground">{c.name}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <StatusBadge tone={c.isPublic ? 'success' : 'neutral'}>
                        {t(c.isPublic ? 'badges.public' : 'badges.private')}
                      </StatusBadge>
                      {c.ownerType === 'co_funded' && c.sellerAcceptedAt === null && (
                        <StatusBadge tone="warning">{t('badges.waitingForSeller')}</StatusBadge>
                      )}
                      {c.sellerStoppedAt !== null && (
                        <StatusBadge tone="danger">{t('badges.stoppedBySeller')}</StatusBadge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{t(`ownerTypes.${c.ownerType}`)}</div>
                    {c.sellerName && (
                      <div className="text-xs text-muted-foreground">{c.sellerName}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-medium">{discountLabel(c)}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {c.redemptionCount} / {c.maxRedemptions ?? '∞'}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(c.spentMinor, 'USD', locale)} /{' '}
                    {c.budgetMinor !== null ? formatMoney(c.budgetMinor, 'USD', locale) : '∞'}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      tone={
                        c.status === 'active'
                          ? 'success'
                          : c.status === 'paused'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {t(`status.${c.status}`)}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-2">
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
                      {c.status !== 'ended' && (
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" loading={loadingMore} onClick={() => void load(nextCursor)}>
            {t('loadMore')}
          </Button>
        </div>
      )}

      <CouponFormModal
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
              <label htmlFor="coupon-action-note" className="text-sm font-medium">
                {t('noteLabel')}
              </label>
              <Input
                id="coupon-action-note"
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
    </div>
  );
}
