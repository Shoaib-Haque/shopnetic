'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  campaignEntryStatusSchema,
  formatMoney,
  type AdminCampaign,
  type CampaignDecideResult,
  type CampaignEntryDetail,
  type CampaignEntryStatus,
} from '@shopnetic/contracts';
import { Button, Checkbox, SearchInput, StatusBadge, notify, offerTitle } from '@shopnetic/ui';
import {
  ScrollLoadError,
  ScrollLoadFooter,
  ScrollLoadSkeleton,
} from '@/components/crud/scroll-load-states';
import { useScrollLoad } from '@/components/crud/use-scroll-load';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { decideEntries, listEntries, removeEntry } from './api';
import { campaignErrorKey, ENTRY_TONE } from './campaign-display';
import { ReasonModal } from './reason-modal';

type Tab = CampaignEntryStatus | 'all';
const TABS: Tab[] = ['all', ...campaignEntryStatusSchema.options];
/** The server takes at most this many decisions in one call. */
const MAX_SELECTED = 100;

/** The applications queue and everything else in the campaign. `onChanged` refreshes the counts. */
export function CampaignEntries({
  campaign,
  locale,
  reloadKey,
  onChanged,
}: {
  campaign: AdminCampaign;
  locale: string;
  /** Changes when the list must load again (invitations sent, campaign cancelled). */
  reloadKey: number;
  onChanged: () => void;
}) {
  const t = useTranslations('campaigns');
  const te = useTranslations('campaigns.entries');
  const [tab, setTab] = useState<Tab>(campaign.counts.pending > 0 ? 'pending' : 'all');
  const [search, setSearch] = useState('');
  const q = useDebouncedSearch(search);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [removing, setRemoving] = useState<CampaignEntryDetail | null>(null);
  const [skipped, setSkipped] = useState<CampaignDecideResult['skipped']>([]);
  const [offline, setOffline] = useState(false);
  const list = useScrollLoad(
    async (cursor) => {
      const status = tab === 'all' ? undefined : tab;
      const page = await listEntries(campaign.id, { status, q, cursor }).catch((err: unknown) => {
        setOffline(campaignErrorKey(err) === 'offline');
        throw err;
      });
      return { items: page.data, nextCursor: page.meta.nextCursor ?? undefined };
    },
    [campaign.id, tab, q],
  );
  // Invitations and a cancelled campaign change rows only the server knows: read them again
  // behind the rows on the screen, never with an empty list in between.
  const { refresh } = list;
  const seenKey = useRef(reloadKey);
  useEffect(() => {
    if (seenKey.current === reloadKey) return;
    seenKey.current = reloadKey;
    refresh();
  }, [reloadKey, refresh]);

  const beforeStart = campaign.status === 'open' || campaign.status === 'scheduled';
  const pending = beforeStart ? list.items.filter((e) => e.status === 'pending') : [];
  const chosen = pending.filter((e) => selected.has(e.id));
  const selectable = pending.slice(0, MAX_SELECTED);
  const allChosen = selectable.length > 0 && chosen.length >= selectable.length;

  const show = (next: Tab): void => {
    setTab(next);
    setSelected(new Set());
    setSkipped([]);
  };

  function settle(result: CampaignDecideResult, status: 'approved' | 'rejected', reason?: string) {
    const decided = new Set(result.decidedIds);
    list.setItems((prev) =>
      tab === 'pending'
        ? prev.filter((e) => !decided.has(e.id))
        : prev.map((e) => (decided.has(e.id) ? { ...e, status, rejectReason: reason ?? null } : e)),
    );
    setSelected(new Set());
    setSkipped(result.skipped);
    if (decided.size > 0) notify.saved(te(status, { count: decided.size }));
    // A line the seller changed meanwhile must show its new price before anyone decides again.
    if (result.skipped.some((s) => s.reason === 'changed')) list.refresh();
    onChanged();
  }
  const versions = () => chosen.map((e) => ({ id: e.id, expectedUpdatedAt: e.updatedAt }));

  async function approve(): Promise<void> {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    try {
      settle(
        await decideEntries(campaign.id, { decision: 'approve', entries: versions() }),
        'approved',
      );
    } catch (err) {
      notify.error(t(`errors.${campaignErrorKey(err)}`));
    } finally {
      setBusy(false);
    }
  }

  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const skipReasons = [...new Set(skipped.map((s) => s.reason))];

  return (
    <section className="space-y-4" aria-labelledby="campaign-offers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="campaign-offers" className="text-lg font-semibold">
          {te('title')}
        </h2>
        <SearchInput
          value={search}
          onValueChange={(v) => {
            setSearch(v);
            setSelected(new Set());
          }}
          aria-label={te('searchLabel')}
          placeholder={te('searchPlaceholder')}
          clearLabel={t('clearSearch')}
          className="w-full sm:w-64"
          inputClassName="h-11"
        />
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={te('title')}>
        {TABS.map((s) => (
          <Button
            key={s}
            role="tab"
            aria-selected={tab === s}
            variant={tab === s ? 'primary' : 'outline'}
            size="sm"
            className="min-h-11"
            onClick={() => show(s)}
          >
            {s === 'all' ? t('all') : t(`entryStatus.${s}`)}
          </Button>
        ))}
      </div>

      {skipped.length > 0 && (
        <p role="status" className="rounded-md border border-warning bg-warning-muted p-3 text-sm">
          {te('skipped', { count: skipped.length })}{' '}
          {skipReasons.map((r) => te(`skipReasons.${r}`)).join('; ')}.
        </p>
      )}

      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-2">
          <label className="flex min-h-11 items-center gap-2 px-2 text-sm">
            <Checkbox
              checked={allChosen ? true : chosen.length > 0 ? 'indeterminate' : false}
              disabled={busy}
              onCheckedChange={() =>
                setSelected(allChosen ? new Set() : new Set(selectable.map((e) => e.id)))
              }
            />
            {te('selectAll')}
          </label>
          <span className="text-sm text-muted-foreground">
            {te('selected', { count: chosen.length })}
          </span>
          <div className="ml-auto flex gap-2">
            <Button
              size="sm"
              className="min-h-11"
              loading={busy}
              disabled={busy || chosen.length === 0}
              onClick={() => void approve()}
            >
              {te('approve')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="min-h-11"
              disabled={busy || chosen.length === 0}
              onClick={() => setRejecting(true)}
            >
              {te('reject')}
            </Button>
          </div>
        </div>
      )}

      {list.loading ? (
        <ScrollLoadSkeleton />
      ) : list.loadError && list.items.length === 0 ? (
        <ScrollLoadError onRetry={list.retry} message={offline ? t('errors.offline') : undefined} />
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          {q ? te('emptyFiltered') : te('empty')}
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-xl border bg-card">
            {list.items.map((e) => {
              const title = offerTitle(e);
              const off = Math.round((1 - e.campaignPriceMinor / e.referencePriceMinor) * 100);
              const canRemove =
                (beforeStart || campaign.status === 'live') &&
                (e.status === 'approved' || e.status === 'invited' || e.status === 'sold_out');
              return (
                <li key={e.id} className="flex items-start gap-3 p-4">
                  {beforeStart && e.status === 'pending' && (
                    <Checkbox
                      className="mt-1"
                      aria-label={te('select', { title })}
                      checked={selected.has(e.id)}
                      disabled={busy || (!selected.has(e.id) && chosen.length >= MAX_SELECTED)}
                      onCheckedChange={(v) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (v === true) next.add(e.id);
                          else next.delete(e.id);
                          return next;
                        })
                      }
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="break-words font-medium">{title}</span>
                      <StatusBadge tone={ENTRY_TONE[e.status]}>
                        {t(`entryStatus.${e.status}`)}
                      </StatusBadge>
                      {e.priceState && (
                        <StatusBadge tone={e.priceState === 'on' ? 'success' : 'warning'}>
                          {te(`priceState.${e.priceState}`)}
                        </StatusBadge>
                      )}
                    </p>
                    {e.budgetShortfall && (
                      <p role="alert" className="text-xs font-medium text-warning">
                        {te('budgetShortfall', {
                          unitCost: money(e.budgetShortfall.unitPlatformPartMinor),
                          budgetLeft: money(e.budgetShortfall.budgetLeftMinor),
                        })}
                      </p>
                    )}
                    <p className="break-words text-xs text-muted-foreground">
                      {[e.shopName, e.sku].filter(Boolean).join(' · ')}
                    </p>
                    <p>
                      {te('price', {
                        price: money(e.campaignPriceMinor),
                        reference: money(e.referencePriceMinor),
                      })}{' '}
                      <span className="font-medium">{te('off', { percent: off })}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {[
                        e.dealQty !== null
                          ? te('qtySold', { sold: e.soldQty, count: e.dealQty })
                          : e.soldQty > 0
                            ? te('sold', { sold: e.soldQty })
                            : null,
                        e.perBuyerLimit !== null ? te('limit', { count: e.perBuyerLimit }) : null,
                        e.sellerContinue ? te('continues') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {e.rejectReason && (
                      <p className="break-words text-xs">
                        {te('reason', { reason: e.rejectReason })}
                      </p>
                    )}
                  </div>
                  {canRemove && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11 text-destructive"
                      onClick={() => setRemoving(e)}
                    >
                      {te('remove')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <ScrollLoadFooter
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            loadError={list.loadError}
            sentinelRef={list.sentinelRef}
            onRetry={list.loadMore}
          />
        </>
      )}

      {rejecting && (
        <ReasonModal
          title={te('rejectTitle', { count: chosen.length })}
          submitLabel={te('reject')}
          sellerSees
          onClose={() => setRejecting(false)}
          onSubmit={async (reason) => {
            const body = { decision: 'reject' as const, reason, entries: versions() };
            settle(await decideEntries(campaign.id, body), 'rejected', reason);
            setRejecting(false);
          }}
        />
      )}
      {removing && (
        <ReasonModal
          title={te('removeTitle', { title: offerTitle(removing) })}
          submitLabel={te('remove')}
          sellerSees
          onClose={() => setRemoving(null)}
          onSubmit={async (reason) => {
            await removeEntry(removing.id, reason);
            const gone = removing.id;
            list.setItems((prev) =>
              tab === 'all'
                ? prev.map((e) =>
                    e.id === gone ? { ...e, status: 'removed', rejectReason: reason } : e,
                  )
                : prev.filter((e) => e.id !== gone),
            );
            setRemoving(null);
            notify.saved(te('removed'));
            onChanged();
          }}
        />
      )}
    </section>
  );
}
