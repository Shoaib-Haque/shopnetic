'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type CampaignEntryDetail, type SellerCampaign } from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Skeleton,
  StatusBadge,
  notify,
  offerTitle,
} from '@shopnetic/ui';
import {
  acceptInvitation,
  campaignErrorKey,
  getCampaign,
  listEntries,
  SellerCampaignError,
  withdrawEntry,
} from './api';
import { CampaignApplyModal } from './campaign-apply-modal';
import { CAMPAIGN_TONE, ENTRY_TONE } from './campaign-display';
import { SellerCampaignResults } from './seller-campaign-results';
import { CampaignTerms } from './campaign-terms';

type Action =
  | { kind: 'apply'; entry: CampaignEntryDetail | null }
  | { kind: 'accept' | 'withdraw'; entry: CampaignEntryDetail };

/** One campaign for a shop: its rules, the shop's offers in it, and what can still be done. */
export function SellerCampaignDetail({
  campaignId,
  locale,
}: {
  campaignId: string;
  locale: string;
}) {
  const t = useTranslations('campaigns');
  const te = useTranslations('campaigns.entries');
  const [campaign, setCampaign] = useState<SellerCampaign | null>(null);
  const [entries, setEntries] = useState<CampaignEntryDetail[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [goesOn, setGoesOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const requestNo = useRef(0);
  const shown = useRef(0);
  shown.current = entries.length;

  const load = useCallback(
    async (background = false): Promise<void> => {
      const no = ++requestNo.current;
      if (!background) {
        setError(null);
        setCampaign(null);
      }
      try {
        const [c, first] = await Promise.all([getCampaign(campaignId), listEntries(campaignId)]);
        const rows = [...first.data];
        let next = first.meta.nextCursor;
        // After an action: as many rows as were on the screen, so nobody is thrown back to page 1.
        while (background && next && rows.length < shown.current) {
          const page = await listEntries(campaignId, next);
          rows.push(...page.data);
          next = page.meta.nextCursor;
        }
        if (no !== requestNo.current) return;
        setCampaign(c);
        setEntries(rows);
        setNextCursor(next);
      } catch (err) {
        if (no !== requestNo.current || background) return;
        const missing = err instanceof SellerCampaignError && err.code === 'NOT_FOUND';
        const offline = campaignErrorKey(err) === 'offline';
        setError(t(`errors.${missing ? 'notFound' : offline ? 'offline' : 'loadOne'}`));
      }
    },
    [campaignId, t],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function loadMore(): Promise<void> {
    if (!nextCursor || loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const page = await listEntries(campaignId, nextCursor);
      if (no !== requestNo.current) return;
      setEntries((prev) => [...prev, ...page.data]);
      setNextCursor(page.meta.nextCursor);
    } catch (err) {
      notify.error(t(`errors.${campaignErrorKey(err)}`));
    } finally {
      setLoadingMore(false);
    }
  }

  const start = (next: Action): void => {
    setActionError(null);
    setGoesOn(next.entry?.sellerContinue ?? false);
    setAction(next);
  };
  const done = (message: string): void => {
    setAction(null);
    notify.saved(message);
    void load(true);
  };

  async function confirm(): Promise<void> {
    if (!action || action.kind === 'apply' || busy) return;
    const { kind, entry } = action;
    setBusy(true);
    setActionError(null);
    try {
      if (kind === 'accept') {
        await acceptInvitation(entry.id, {
          expectedUpdatedAt: entry.updatedAt,
          sellerContinue: goesOn,
        });
        done(t('accepted'));
      } else {
        await withdrawEntry(entry);
        done(t(entry.status === 'invited' ? 'declined' : 'withdrawn'));
      }
    } catch (err) {
      const rule = err instanceof SellerCampaignError ? err.issues[0]?.rule : undefined;
      const key = `rules.${rule ?? ''}`;
      setActionError(t(t.has(key) ? key : `errors.${campaignErrorKey(err)}`));
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link href={`/${locale}/campaigns`} className="text-sm text-muted-foreground hover:underline">
      ← {t('back')}
    </Link>
  );
  const shell = 'mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6';
  if (error) {
    return (
      <div className={shell}>
        {back}
        <div role="alert" className="space-y-3 rounded-xl border p-6 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" className="min-h-11" onClick={() => void load()}>
            {t('retry')}
          </Button>
        </div>
      </div>
    );
  }
  if (!campaign) {
    return (
      <div className={shell} role="status" aria-label={t('loading')}>
        {back}
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const c = campaign;
  const now = Date.now();
  const canApply = c.status === 'open' && Date.parse(c.applicationsCloseAt) > now;
  const beforeStart =
    (c.status === 'open' || c.status === 'scheduled') && Date.parse(c.startsAt) > now;
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const asking = action && action.kind !== 'apply' ? action : null;
  const declining = asking?.kind === 'withdraw' && asking.entry.status === 'invited';

  return (
    <div className={shell}>
      {back}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h1 className="break-words text-2xl font-bold tracking-tight">{c.name.en}</h1>
          <p className="flex flex-wrap gap-2">
            <StatusBadge tone={CAMPAIGN_TONE[c.status]}>{t(`status.${c.status}`)}</StatusBadge>
            <StatusBadge>{t(`types.${c.type}`)}</StatusBadge>
          </p>
          {c.description?.en && (
            <p className="max-w-prose break-words text-sm text-muted-foreground">
              {c.description.en}
            </p>
          )}
        </div>
        {canApply && (
          <Button className="min-h-11" onClick={() => start({ kind: 'apply', entry: null })}>
            {t('apply')}
          </Button>
        )}
      </div>
      <div className="rounded-xl border bg-card p-4">
        <CampaignTerms campaign={c} locale={locale} />
      </div>
      {!canApply && beforeStart && (
        <p className="text-sm text-muted-foreground">{t('closedHint')}</p>
      )}

      <section className="space-y-3" aria-labelledby="own-offers">
        <h2 id="own-offers" className="text-lg font-semibold">
          {te('title')}
        </h2>
        {entries.length === 0 ? (
          <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
            {te('empty')}
          </p>
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{offerTitle(e)}</span>
                    <StatusBadge tone={ENTRY_TONE[e.status]}>
                      {t(`entryStatus.${e.status}`)}
                    </StatusBadge>
                    {e.priceState && (
                      <StatusBadge tone={e.priceState === 'on' ? 'success' : 'warning'}>
                        {te(`priceState.${e.priceState}`)}
                      </StatusBadge>
                    )}
                  </p>
                  <p>
                    {te('price', {
                      price: money(e.campaignPriceMinor),
                      reference: money(e.referencePriceMinor),
                    })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      e.sku,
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
                <div className="flex shrink-0 flex-wrap gap-2">
                  {beforeStart && e.status === 'invited' && (
                    <Button
                      size="sm"
                      className="min-h-11"
                      onClick={() => start({ kind: 'accept', entry: e })}
                    >
                      {te('accept')}
                    </Button>
                  )}
                  {canApply && ['pending', 'rejected', 'withdrawn'].includes(e.status) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => start({ kind: 'apply', entry: e })}
                    >
                      {te(e.status === 'pending' ? 'change' : 'again')}
                    </Button>
                  )}
                  {beforeStart && ['pending', 'approved', 'invited'].includes(e.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11 text-destructive"
                      onClick={() => start({ kind: 'withdraw', entry: e })}
                    >
                      {te(e.status === 'invited' ? 'decline' : 'withdraw')}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {nextCursor && (
          <div className="text-center">
            <Button
              variant="outline"
              className="min-h-11"
              loading={loadingMore}
              onClick={() => void loadMore()}
            >
              {t('loadMore')}
            </Button>
          </div>
        )}
      </section>

      {(c.status === 'live' || c.status === 'ended' || c.status === 'cancelled') && (
        <SellerCampaignResults campaign={c} locale={locale} />
      )}

      {action?.kind === 'apply' && (
        <CampaignApplyModal
          campaign={c}
          entry={action.entry}
          locale={locale}
          onClose={() => setAction(null)}
          onSent={(count) => done(t('applyForm.sent', { count }))}
        />
      )}
      <Modal
        open={asking !== null}
        onOpenChange={(open) => (open || busy ? undefined : setAction(null))}
      >
        <ModalContent size="sm" closeLabel={t('cancel')}>
          {asking && (
            <>
              <ModalHeader>
                <ModalTitle>
                  {asking.kind === 'accept'
                    ? t('acceptDialog.title')
                    : t(declining ? 'withdrawDialog.declineTitle' : 'withdrawDialog.title', {
                        title: offerTitle(asking.entry),
                      })}
                </ModalTitle>
                <ModalDescription>
                  {asking.kind === 'accept'
                    ? t('acceptDialog.message', {
                        title: offerTitle(asking.entry),
                        price: money(asking.entry.campaignPriceMinor),
                      })
                    : t(declining ? 'withdrawDialog.declineMessage' : 'withdrawDialog.message')}
                </ModalDescription>
              </ModalHeader>
              <ModalBody className="space-y-3">
                {asking.kind === 'accept' && c.allowSellerContinue && c.platformShareBps > 0 && (
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={goesOn}
                      disabled={busy}
                      onCheckedChange={(v) => setGoesOn(v === true)}
                    />
                    <span>{t('acceptDialog.continue')}</span>
                  </label>
                )}
                {actionError && (
                  <p role="alert" className="text-sm text-destructive">
                    {actionError}
                  </p>
                )}
              </ModalBody>
              <ModalFooter>
                <Button
                  variant="outline"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => setAction(null)}
                >
                  {t('cancel')}
                </Button>
                <Button
                  className="min-h-11"
                  variant={asking.kind === 'accept' ? 'primary' : 'destructive'}
                  loading={busy}
                  onClick={() => void confirm()}
                >
                  {te(asking.kind === 'accept' ? 'accept' : declining ? 'decline' : 'withdraw')}
                </Button>
              </ModalFooter>
            </>
          )}
        </ModalContent>
      </Modal>
    </div>
  );
}
