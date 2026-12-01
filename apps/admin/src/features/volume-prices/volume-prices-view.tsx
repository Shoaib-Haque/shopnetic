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
} from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { useOnline } from '@/hooks/use-online';
import { SellerCombobox } from '@/features/catalog/products/seller-combobox';
import { listAdminVolumePrices, pauseAdminVolumePrice, resumeAdminVolumePrice } from './api';

type TabStatus = CouponStatus | 'all';

/**
 * C5 admin volume prices (plan/34 CP-D39, VP7): every seller's rules, seller filter, product
 * search, pause and resume with a note. Rows patch in place (no list reload).
 */
export function VolumePricesView({ locale }: { locale: string }) {
  const t = useTranslations('coupons.volumePrices');
  const tc = useTranslations('coupons');
  const online = useOnline();

  const [tab, setTab] = useState<TabStatus>('active');
  const [sellerId, setSellerId] = useState('');
  const [search, setSearch] = useState('');
  const debouncedQ = useDebouncedSearch(search);
  const [rules, setRules] = useState<VolumePriceView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'load' | null>(null);
  const [pauseTarget, setPauseTarget] = useState<{
    rule: VolumePriceView;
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
        const res = await listAdminVolumePrices({
          status: tab === 'all' ? undefined : tab,
          sellerId: sellerId || undefined,
          q: debouncedQ.trim() || undefined,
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
    [online, tab, sellerId, debouncedQ],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const handlePauseResume = async () => {
    if (!pauseTarget || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const input = { note: note.trim() || undefined };
      const updated =
        pauseTarget.action === 'pause'
          ? await pauseAdminVolumePrice(pauseTarget.rule.id, input)
          : await resumeAdminVolumePrice(pauseTarget.rule.id, input);
      setRules((prev) =>
        prev
          .map((x) => (x.id === updated.id ? updated : x))
          .filter((x) => tab === 'all' || x.status === tab),
      );
      setPauseTarget(null);
      setNote('');
    } catch (err) {
      setActionError(err instanceof Error && err.message ? err.message : t('errors.action'));
    } finally {
      setActionBusy(false);
    }
  };

  const percent = (bps: number) => String(Number((bps / 100).toFixed(2)));
  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
  const dateLine = (r: VolumePriceView) =>
    r.startsAt && r.endsAt
      ? t('datesBoth', { from: fmt(r.startsAt), to: fmt(r.endsAt) })
      : r.startsAt
        ? t('datesFrom', { from: fmt(r.startsAt) })
        : r.endsAt
          ? t('datesUntil', { to: fmt(r.endsAt) })
          : t('alwaysOn');

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('intro')} />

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
          <div className="w-56">
            <SellerCombobox
              value={sellerId}
              onChange={setSellerId}
              sellers={[]}
              placeholder={t('allSellers')}
              ariaLabel={t('sellerFilter')}
            />
          </div>
          {sellerId && (
            <Button variant="ghost" className="min-h-11" onClick={() => setSellerId('')}>
              {t('clearSeller')}
            </Button>
          )}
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
      ) : rules.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {search || sellerId ? t('emptyFiltered') : t('empty')}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">{t('columns.product')}</th>
                <th className="px-4 py-3">{t('columns.seller')}</th>
                <th className="px-4 py-3">{t('columns.breaks')}</th>
                <th className="px-4 py-3">{t('columns.dates')}</th>
                <th className="px-4 py-3">{tc('columns.status')}</th>
                <th className="px-4 py-3 text-right">{tc('columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rules.map((r) => (
                <tr key={r.id} className="align-top hover:bg-muted/20">
                  <td className="px-4 py-3 font-semibold">{r.productTitle}</td>
                  <td className="px-4 py-3">{r.sellerName ?? t('unknownSeller')}</td>
                  <td className="px-4 py-3">
                    {r.steps
                      .map((s) => t('step', { qty: s.minQty, percent: percent(s.percentBps) }))
                      .join(' · ')}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">{dateLine(r)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      tone={
                        r.status === 'active'
                          ? 'success'
                          : r.status === 'paused'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {tc(`status.${r.status}`)}
                    </StatusBadge>
                    {r.scheduled && (
                      <div className="mt-1 text-xs text-muted-foreground">{t('scheduled')}</div>
                    )}
                    {r.pausedBy && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        {t(`pausedBy.${r.pausedBy}`)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {(r.status === 'active' || r.status === 'paused') && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="min-h-10"
                        onClick={() => {
                          setNote('');
                          setActionError(null);
                          setPauseTarget({
                            rule: r,
                            action: r.status === 'active' ? 'pause' : 'resume',
                          });
                        }}
                      >
                        {r.status === 'active' ? tc('pause') : tc('resume')}
                      </Button>
                    )}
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
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="vp-note">
                {tc('noteLabel')}
              </label>
              <Input
                id="vp-note"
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
                disabled={actionBusy}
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
