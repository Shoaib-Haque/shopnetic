'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type CouponStatus, type SpendTierView } from '@shopnetic/contracts';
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
import { listSellerSpendTiers, pauseSellerSpendTier, resumeSellerSpendTier } from './api';
import { SellerSpendTierFormModal } from './seller-spend-tier-form-modal';

type TabStatus = CouponStatus | 'all';

export function SellerSpendTiersView({ locale }: { locale: string }) {
  const t = useTranslations('spendTiers');
  const tc = useTranslations('coupons');

  const [online, setOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine !== false,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const [tab, setTab] = useState<TabStatus>('active');
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const [tiers, setTiers] = useState<SpendTierView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'load' | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SpendTierView | null>(null);

  const [pauseTarget, setPauseTarget] = useState<{
    tier: SpendTierView;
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
        const res = await listSellerSpendTiers({
          status: tab === 'all' ? undefined : tab,
          q: debouncedQ.trim() || undefined,
          cursor,
          limit: 20,
        });
        if (no !== reqNo.current) return;
        setTiers((prev) => (isMore ? [...prev, ...res.data] : res.data));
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
    [online, tab, debouncedQ],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaved = (saved: SpendTierView) => {
    setModalOpen(false);
    setEditing(null);
    // A save can change the status (a budget raise reopens an ended tier), so the row leaves a
    // tab it no longer belongs to, as after pause/resume.
    setTiers((prev) => {
      const exists = prev.some((x) => x.id === saved.id);
      const next = exists ? prev.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...prev];
      return next.filter((x) => tab === 'all' || x.status === tab);
    });
  };

  const handlePauseResume = async () => {
    if (!pauseTarget || actionBusy) return;
    if (!online) {
      setActionError(t('offline'));
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseSellerSpendTier(pauseTarget.tier.id, { note: note.trim() || undefined })
          : await resumeSellerSpendTier(pauseTarget.tier.id, { note: note.trim() || undefined });
      setTiers((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .filter((x) => tab === 'all' || x.status === tab),
      );
      setPauseTarget(null);
      setNote('');
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('loadFailed'));
    } finally {
      setActionBusy(false);
    }
  };

  const formatSteps = (tier: SpendTierView) =>
    tier.steps
      .map((s) =>
        t('stepSummary', {
          threshold: formatMoney(s.thresholdMinor, 'USD', locale),
          save: formatMoney(s.saveMinor, 'USD', locale),
        }),
      )
      .join(' · ');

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
          className="h-11 w-56"
        />
      </div>

      {loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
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
      ) : tiers.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {search ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {tiers.map((tier) => (
            <div
              key={tier.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{tier.name}</span>
                  <StatusBadge
                    tone={
                      tier.status === 'active'
                        ? 'success'
                        : tier.status === 'paused'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {tc(`status.${tier.status}`)}
                  </StatusBadge>
                  {tier.status === 'paused' && tier.pausedBy === 'admin' && (
                    <StatusBadge tone="danger">{tc('badges.pausedByAdmin')}</StatusBadge>
                  )}
                </div>
                <p className="text-sm font-medium">{formatSteps(tier)}</p>
                <p className="text-xs text-muted-foreground">
                  {formatMoney(tier.spentMinor, 'USD', locale)} /{' '}
                  {tier.budgetMinor !== null ? formatMoney(tier.budgetMinor, 'USD', locale) : '∞'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="min-h-10"
                  onClick={() => {
                    setEditing(tier);
                    setModalOpen(true);
                  }}
                >
                  {tc('edit')}
                </Button>
                {tier.status === 'active' && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-10"
                    onClick={() => {
                      setNote('');
                      setPauseTarget({ tier, action: 'pause' });
                    }}
                  >
                    {tc('pause')}
                  </Button>
                )}
                {tier.status === 'paused' && tier.pausedBy !== 'admin' && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-10"
                    onClick={() => {
                      setNote('');
                      setPauseTarget({ tier, action: 'resume' });
                    }}
                  >
                    {tc('resume')}
                  </Button>
                )}
              </div>
            </div>
          ))}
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

      <SellerSpendTierFormModal
        open={modalOpen}
        tier={editing}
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
                    name: pauseTarget.tier.name,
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
              <label className="text-sm font-medium" htmlFor="seller-spend-tier-pause-note">
                {tc('noteLabel')}
              </label>
              <Input
                id="seller-spend-tier-pause-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPauseTarget(null)}>
                {tc('cancel')}
              </Button>
              <Button loading={actionBusy} onClick={() => void handlePauseResume()}>
                {tc('confirm')}
              </Button>
            </div>
          </div>
        </ModalContent>
      </Modal>
    </div>
  );
}
