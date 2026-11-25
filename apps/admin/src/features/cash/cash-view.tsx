'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  formatMoney,
  type AdminCashHandin,
  type CashHandinRequest,
  type CashHolder,
  type CodBlock,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/crud/page-header';
import { LocalTime } from '@/features/deliveries/local-time';
import { useOnline } from '@/hooks/use-online';
import { clearBlock, fetchBlocks, fetchHandins, fetchHolders, receiveCash } from './api';
import { CASH_TABS, type CashTab } from './cash-tabs';
import { ClearDialog } from './clear-dialog';
import { cashErrorKey, type CashErrorKey } from './error-copy';
import { HandinDialog } from './handin-dialog';

type Loaded =
  | { tab: 'holders'; rows: CashHolder[] }
  | { tab: 'handins'; rows: AdminCashHandin[]; nextCursor: string | null }
  | { tab: 'blocked'; rows: CodBlock[] };

async function fetchTab(tab: CashTab): Promise<Loaded> {
  if (tab === 'holders') return { tab, rows: await fetchHolders() };
  if (tab === 'blocked') return { tab, rows: await fetchBlocks() };
  const page = await fetchHandins();
  return { tab, rows: page.data, nextCursor: page.nextCursor };
}

/** Cash office and blocked buyers (plan/42 section 8, OL-6). */
export function CashView({ locale, initialTab }: { locale: string; initialTab: CashTab }) {
  const t = useTranslations('cash');
  const online = useOnline();
  const [tab, setTab] = useState(initialTab);
  const [list, setList] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<CashErrorKey | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [holder, setHolder] = useState<CashHolder | null>(null);
  const [block, setBlock] = useState<CodBlock | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<CashErrorKey | null>(null);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);
  // State is too late for a second click in the same frame.
  const running = useRef(false);
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);

  const load = useCallback(async (next: CashTab, keep = false): Promise<void> => {
    const no = ++requestNo.current;
    setLoadError(null);
    setLoadingMore(false);
    if (!keep) setList(null);
    try {
      const result = await fetchTab(next);
      if (no === requestNo.current) setList(result);
    } catch (err: unknown) {
      if (no !== requestNo.current) return;
      setList(null);
      setLoadError(cashErrorKey(err));
    }
  }, []);

  useEffect(() => {
    window.history.replaceState(null, '', `?${new URLSearchParams({ view: tab })}`);
    void load(tab);
  }, [tab, load]);

  async function loadMore(cursor: string): Promise<void> {
    if (loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchHandins(cursor);
      if (no !== requestNo.current) return;
      setList((l) => {
        if (l?.tab !== 'handins') return l;
        const known = new Set(l.rows.map((r) => r.id));
        return {
          ...l,
          rows: [...l.rows, ...more.data.filter((r) => !known.has(r.id))],
          nextCursor: more.nextCursor,
        };
      });
    } catch (err: unknown) {
      if (no === requestNo.current) notify.error(t(`errors.${cashErrorKey(err)}`), 5000);
    } finally {
      if (no === requestNo.current) setLoadingMore(false);
    }
  }

  /** The dialog stays for errors that can be tried again; a changed state closes it and reloads. */
  async function run(work: () => Promise<void>, close: () => void): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      await work();
      close();
    } catch (err: unknown) {
      const key = cashErrorKey(err);
      if (key === 'changed') {
        close();
        notify.error(t('errors.changed'), 5000);
        await load(tab, true);
      } else {
        setDialogError(key);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const receive = (body: CashHandinRequest): Promise<void> =>
    run(
      async () => {
        const done = await receiveCash(body);
        setList((l) =>
          l && l.tab === 'holders'
            ? { ...l, rows: l.rows.filter((h) => h.staff.id !== body.staffAccountId) }
            : l,
        );
        notify.saved(
          t('toast.received', { amount: money(done.receivedMinor), name: done.staff.email }),
        );
        // A parcel paid in the meantime brings the row back.
        void load('holders', true);
      },
      () => setHolder(null),
    );

  const clear = (target: CodBlock, note: string): Promise<void> =>
    run(
      async () => {
        await clearBlock(target.account.id, { parcelIds: target.parcels.map((p) => p.id), note });
        setList((l) =>
          l && l.tab === 'blocked'
            ? { ...l, rows: l.rows.filter((b) => b.account.id !== target.account.id) }
            : l,
        );
        notify.saved(t('toast.cleared', { name: target.account.email }));
      },
      () => setBlock(null),
    );

  // A tab that was just left must not show its rows under the new heading.
  const shown = list?.tab === tab ? list : null;
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            variant="outline"
            onClick={() => void load(tab)}
            disabled={(!shown && !loadError) || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        }
      />
      <nav aria-label={t('viewsLabel')} className="mb-4 grid grid-cols-3 gap-2">
        {CASH_TABS.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={tab === name ? 'page' : undefined}
            onClick={() => setTab(name)}
            className={`min-h-12 rounded-lg px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              tab === name
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {t(`views.${name}`)}
          </button>
        ))}
      </nav>

      {!online ? (
        <p role="status" className="mb-4 rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          <Button variant="outline" onClick={() => void load(tab)} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : !shown ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : shown.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed py-16 text-center font-medium">
          {t(`empty.${tab}`)}
        </p>
      ) : (
        <ul className="space-y-3">
          {shown.tab === 'holders'
            ? shown.rows.map((h) => (
                <li
                  key={h.staff.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-sm"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="break-words font-medium">{h.staff.email}</p>
                    <p className="text-sm text-muted-foreground">
                      {t('parcels', { count: h.parcelCount })} · {t('since')}{' '}
                      <LocalTime iso={h.oldestAt} locale={locale} />
                    </p>
                    {h.own ? <p className="text-sm text-warning">{t('own')}</p> : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-lg font-semibold tabular-nums">
                      {money(h.totalMinor)}
                    </span>
                    {h.own ? null : (
                      <Button
                        onClick={() => {
                          setDialogError(null);
                          setHolder(h);
                        }}
                        disabled={busy || !online}
                        aria-label={t('receiveNamed', { name: h.staff.email })}
                        className="min-h-11"
                      >
                        {t('receive')}
                      </Button>
                    )}
                  </div>
                </li>
              ))
            : null}
          {shown.tab === 'handins'
            ? shown.rows.map((h) => (
                <li
                  key={h.id}
                  className="space-y-1 rounded-xl border bg-card p-4 text-sm shadow-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words font-medium">{h.staff.email}</span>
                    <StatusBadge tone={h.differenceMinor === 0 ? 'success' : 'warning'}>
                      {h.differenceMinor === 0
                        ? t('row.exact')
                        : t(h.differenceMinor < 0 ? 'row.short' : 'row.over', {
                            amount: money(Math.abs(h.differenceMinor)),
                          })}
                    </StatusBadge>
                  </div>
                  <p className="tabular-nums">
                    {t('row.expected', { amount: money(h.expectedMinor) })},{' '}
                    {t('row.received', { amount: money(h.receivedMinor) })}
                  </p>
                  <p className="break-words text-muted-foreground">
                    <LocalTime iso={h.createdAt} locale={locale} /> ·{' '}
                    {t('row.by', { name: h.confirmedBy.email })}
                  </p>
                  {h.note ? <p className="break-words">{t('row.note', { note: h.note })}</p> : null}
                </li>
              ))
            : null}
          {shown.tab === 'blocked'
            ? shown.rows.map((b) => (
                <li
                  key={b.account.id}
                  className="space-y-3 rounded-xl border bg-card p-4 text-sm shadow-sm"
                >
                  <p className="break-words font-medium">{b.account.email}</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {b.parcels.map((p) => (
                      <li key={p.id} className="break-words">
                        {t('block.parcel', {
                          number: p.orderNumber,
                          shop: p.shopName,
                          reason: t(`reasons.${p.reason}`),
                          amount: money(p.amountMinor),
                        })}{' '}
                        · <LocalTime iso={p.createdAt} locale={locale} />
                      </li>
                    ))}
                  </ul>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDialogError(null);
                      setBlock(b);
                    }}
                    disabled={busy || !online}
                    aria-label={t('block.clearNamed', { name: b.account.email })}
                    className="min-h-11"
                  >
                    {t('block.clear')}
                  </Button>
                </li>
              ))
            : null}
        </ul>
      )}

      {shown?.tab === 'handins' && shown.nextCursor ? (
        <div className="mt-4 text-center">
          <Button
            variant="outline"
            onClick={() => shown.nextCursor && void loadMore(shown.nextCursor)}
            loading={loadingMore}
            disabled={loadingMore || !online}
            className="min-h-11"
          >
            {t('loadMore')}
          </Button>
        </div>
      ) : null}

      <HandinDialog
        holder={holder}
        locale={locale}
        busy={busy}
        online={online}
        errorKey={dialogError}
        onReceive={(body) => void receive(body)}
        onClose={() => setHolder(null)}
      />
      <ClearDialog
        block={block}
        busy={busy}
        online={online}
        errorKey={dialogError}
        onClear={(note) => {
          if (block) void clear(block, note);
        }}
        onClose={() => setBlock(null)}
      />
    </section>
  );
}
