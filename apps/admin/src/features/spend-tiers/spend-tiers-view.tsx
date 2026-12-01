'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type CouponStatus,
  type SpendTierOwnerType,
  type SpendTierView,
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
import { listAdminSpendTiers, pauseAdminSpendTier, resumeAdminSpendTier } from './api';
import { SpendTierFormModal } from './spend-tier-form-modal';

type TabStatus = CouponStatus | 'all';
type OwnerFilter = SpendTierOwnerType | 'all';

export function SpendTiersView({ locale }: { locale: string }) {
  const t = useTranslations('coupons.spendTiers');
  const tc = useTranslations('coupons');
  const online = useOnline();

  const [tab, setTab] = useState<TabStatus>('active');
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('all');
  const [search, setSearch] = useState('');
  const debouncedQ = useDebouncedSearch(search);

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
        const res = await listAdminSpendTiers({
          status: tab === 'all' ? undefined : tab,
          ownerType: ownerFilter === 'all' ? undefined : ownerFilter,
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
    [online, tab, ownerFilter, debouncedQ],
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
          ? await pauseAdminSpendTier(pauseTarget.tier.id, { note: note.trim() || undefined })
          : await resumeAdminSpendTier(pauseTarget.tier.id, { note: note.trim() || undefined });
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
          <Select value={ownerFilter} onValueChange={(v) => setOwnerFilter(v as OwnerFilter)}>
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
      ) : tiers.length === 0 ? (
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
                <th className="px-4 py-3">{t('columns.steps')}</th>
                <th className="px-4 py-3">{tc('columns.spent')}</th>
                <th className="px-4 py-3">{tc('columns.status')}</th>
                <th className="px-4 py-3 text-right">{tc('columns.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {tiers.map((tier) => (
                <tr key={tier.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <div className="font-semibold">{tier.name}</div>
                    {tier.appliesToSaleItems && (
                      <div className="mt-1">
                        <StatusBadge tone="neutral">{tc('badges.saleItems')}</StatusBadge>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div>{tc(`ownerTypes.${tier.ownerType}`)}</div>
                    {tier.sellerName && (
                      <div className="text-xs text-muted-foreground">{tier.sellerName}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-medium">{formatSteps(tier)}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatMoney(tier.spentMinor, 'USD', locale)} /{' '}
                    {tier.budgetMinor !== null ? formatMoney(tier.budgetMinor, 'USD', locale) : '∞'}
                  </td>
                  <td className="px-4 py-3">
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
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {tier.ownerType === 'platform' && (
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
                      )}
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
                      {tier.status === 'paused' && (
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

      <SpendTierFormModal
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
              <label className="text-sm font-medium" htmlFor="spend-tier-pause-note">
                {tc('noteLabel')}
              </label>
              <Input
                id="spend-tier-pause-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={tc('notePlaceholder')}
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
