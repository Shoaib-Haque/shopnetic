'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CouponStatus, VolumePriceView } from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  Skeleton,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import {
  deleteSellerVolumePrice,
  listSellerVolumePrices,
  pauseSellerVolumePrice,
  restoreSellerVolumePrice,
  resumeSellerVolumePrice,
} from './api';
import { VolumePriceFormModal } from './volume-price-form-modal';

type TabStatus = CouponStatus | 'all';

/** "3+ 5% off · 5+ 10% off" */
export function stepsLine(
  steps: VolumePriceView['steps'],
  t: (key: 'step', values: { qty: number; percent: string }) => string,
): string {
  return steps
    .map((s) =>
      t('step', { qty: s.minQty, percent: String(Number((s.percentBps / 100).toFixed(2))) }),
    )
    .join(' · ');
}

/**
 * C5 seller volume prices (plan/34 VP7–VP9): tabs, product search, row patching on save and
 * pause/resume (no list reload), soft delete with an undo toast (G8).
 */
export function SellerVolumePricesView({ locale }: { locale: string }) {
  const t = useTranslations('volumePrices');
  const tc = useTranslations('coupons');

  const [tab, setTab] = useState<TabStatus>('active');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [rules, setRules] = useState<VolumePriceView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'load' | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<VolumePriceView | null>(null);
  const [pauseTarget, setPauseTarget] = useState<{
    rule: VolumePriceView;
    action: 'pause' | 'resume';
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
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
        const res = await listSellerVolumePrices({
          status: tab === 'all' ? undefined : tab,
          q: q || undefined,
          cursor,
          limit: 20,
        });
        if (no !== reqNo.current) return;
        setRules((prev) => (isMore ? [...prev, ...res.data] : res.data));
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

  const inTab = (r: VolumePriceView) => tab === 'all' || r.status === tab;

  const handleSaved = (saved: VolumePriceView) => {
    setModalOpen(false);
    setEditing(null);
    setRules((prev) =>
      (prev.some((x) => x.id === saved.id)
        ? prev.map((x) => (x.id === saved.id ? saved : x))
        : [saved, ...prev]
      ).filter(inTab),
    );
  };

  const handlePauseResume = async () => {
    if (!pauseTarget || busyId) return;
    setBusyId(pauseTarget.rule.id);
    setActionError(null);
    try {
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseSellerVolumePrice(pauseTarget.rule.id)
          : await resumeSellerVolumePrice(pauseTarget.rule.id);
      setRules((prev) => prev.map((x) => (x.id === updated.id ? updated : x)).filter(inTab));
      setPauseTarget(null);
    } catch (err) {
      setActionError(
        err instanceof Error && 'code' in err && err.code === 'COUPON_PAUSED_BY_ADMIN'
          ? t('errors.pausedByAdmin')
          : t('errors.action'),
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rule: VolumePriceView) => {
    if (busyId) return;
    setBusyId(rule.id);
    try {
      await deleteSellerVolumePrice(rule.id);
      setRules((prev) => prev.filter((x) => x.id !== rule.id));
      notify.undo(t('deleted', { name: rule.productTitle }), {
        undoLabel: t('undo'),
        undoneMessage: t('restored'),
        errorMessage: t('errors.restore'),
        onUndo: async () => {
          const back = await restoreSellerVolumePrice(rule.id);
          setRules((prev) =>
            inTab(back) ? [back, ...prev.filter((x) => x.id !== back.id)] : prev,
          );
        },
      });
    } catch {
      notify.error(t('errors.action'));
    } finally {
      setBusyId(null);
    }
  };

  const dateLine = (r: VolumePriceView) => {
    const fmt = (iso: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );
    if (r.startsAt && r.endsAt) return t('datesBoth', { from: fmt(r.startsAt), to: fmt(r.endsAt) });
    if (r.startsAt) return t('datesFrom', { from: fmt(r.startsAt) });
    if (r.endsAt) return t('datesUntil', { to: fmt(r.endsAt) });
    return t('alwaysOn');
  };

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
      ) : rules.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {q ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <ul className="space-y-3">
          {rules.map((rule) => (
            <li
              key={rule.id}
              className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{rule.productTitle}</span>
                  <StatusBadge
                    tone={
                      rule.status === 'active'
                        ? 'success'
                        : rule.status === 'paused'
                          ? 'warning'
                          : 'neutral'
                    }
                  >
                    {tc(`status.${rule.status}`)}
                  </StatusBadge>
                  {rule.scheduled && <StatusBadge tone="neutral">{t('scheduled')}</StatusBadge>}
                  {rule.pausedBy === 'admin' && (
                    <StatusBadge tone="warning">{tc('pausedByShopnetic')}</StatusBadge>
                  )}
                </div>
                <p className="text-sm font-medium">{stepsLine(rule.steps, t)}</p>
                <p className="text-xs text-muted-foreground">{dateLine(rule)}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {rule.status !== 'ended' && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => {
                      setEditing(rule);
                      setModalOpen(true);
                    }}
                  >
                    {tc('edit')}
                  </Button>
                )}
                {(rule.status === 'active' ||
                  (rule.status === 'paused' && rule.pausedBy !== 'admin')) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => {
                      setActionError(null);
                      setPauseTarget({
                        rule,
                        action: rule.status === 'active' ? 'pause' : 'resume',
                      });
                    }}
                  >
                    {rule.status === 'active' ? tc('pause') : tc('resume')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-11 text-destructive"
                  loading={busyId === rule.id && pauseTarget === null}
                  disabled={busyId !== null}
                  onClick={() => void handleDelete(rule)}
                >
                  {t('delete')}
                </Button>
              </div>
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

      <VolumePriceFormModal
        open={modalOpen}
        rule={editing}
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
                    name: pauseTarget.rule.productTitle,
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
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPauseTarget(null)} className="min-h-11">
                {tc('cancel')}
              </Button>
              <Button
                loading={busyId !== null}
                disabled={busyId !== null}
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
