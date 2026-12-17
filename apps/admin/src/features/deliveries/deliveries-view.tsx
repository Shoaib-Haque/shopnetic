'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  DELIVERY_VIEWS,
  formatMoney,
  type DeliverRequest,
  type DeliveryAttemptReason,
  type DeliveryPage,
  type DeliveryParcel,
  type DeliveryView,
} from '@shopnetic/contracts';
import { Button, Skeleton, notify } from '@shopnetic/ui';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/crud/page-header';
import { useOnline } from '@/hooks/use-online';
import {
  deliverParcel,
  fetchParcel,
  fetchParcels,
  pickUpParcel,
  recordFailedAttempt,
  releaseParcel,
  takeParcel,
} from './api';
import { CashPanel } from './cash-panel';
import { DeliverDialog } from './deliver-dialog';
import { deliveryErrorKey, errorCode, isGone, type DeliveryErrorKey } from './error-copy';
import { FailedDialog } from './failed-dialog';
import { ParcelCard } from './parcel-card';
import { useParcelName } from './parcel-name';
import { PickupDialog, type PickupStage } from './pickup-dialog';
import { ReturnPickupsPanel } from './return-pickups-panel';

/** While the bank has not answered (the settle job runs every minute). */
const CHECK_EVERY_MS = 3000;

const TABS = [...DELIVERY_VIEWS, 'cash'] as const;
export type DeliveryTab = (typeof TABS)[number];

export function DeliveriesView({
  locale,
  initialView,
}: {
  locale: string;
  initialView: DeliveryTab;
}) {
  const t = useTranslations('deliveries');
  const parcelName = useParcelName();
  const online = useOnline();
  const [tab, setTab] = useState(initialView);
  // Behind the cash tab the own parcels stay loaded: they bring the counts.
  const view: DeliveryView = tab === 'cash' ? 'mine' : tab;
  const [cashNo, setCashNo] = useState(0);
  const [page, setPage] = useState<DeliveryPage | null>(null);
  const [counts, setCounts] = useState<DeliveryPage['counts'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<DeliveryErrorKey | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ parcel: DeliveryParcel; stage: PickupStage } | null>(null);
  const [atDoor, setAtDoor] = useState<{
    parcel: DeliveryParcel;
    what: 'deliver' | 'failed';
  } | null>(null);
  const [doorError, setDoorError] = useState<DeliveryErrorKey | null>(null);
  const [codeError, setCodeError] = useState<DeliveryErrorKey | null>(null);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);
  const dialogId = useRef<string | null>(null);
  dialogId.current = dialog?.parcel.id ?? null;
  // State is too late for a second tap in the same frame.
  const running = useRef(false);

  const load = useCallback(async (next: DeliveryView): Promise<void> => {
    const no = ++requestNo.current;
    setLoading(true);
    setLoadingMore(false);
    setLoadError(null);
    setPage(null);
    try {
      const result = await fetchParcels(next);
      if (no !== requestNo.current) return;
      setPage(result);
      setCounts(result.counts);
    } catch (err: unknown) {
      if (no === requestNo.current) setLoadError(deliveryErrorKey(err));
    } finally {
      if (no === requestNo.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    window.history.replaceState(null, '', `?${new URLSearchParams({ view: tab })}`);
  }, [tab]);
  useEffect(() => {
    void load(view);
  }, [view, load]);

  async function loadMore(): Promise<void> {
    if (!page?.nextCursor || loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchParcels(view, page.nextCursor);
      if (no !== requestNo.current) return;
      setPage((p) => {
        if (!p) return p;
        const known = new Set(p.data.map((x) => x.id));
        return { ...more, data: [...p.data, ...more.data.filter((x) => !known.has(x.id))] };
      });
      setCounts(more.counts);
    } catch (err: unknown) {
      if (no === requestNo.current) notify.error(t(`errors.${deliveryErrorKey(err)}`), 5000);
    } finally {
      if (no === requestNo.current) setLoadingMore(false);
    }
  }

  const replace = useCallback((after: DeliveryParcel): void => {
    setPage((p) => p && { ...p, data: p.data.map((x) => (x.id === after.id ? after : x)) });
  }, []);
  const remove = useCallback((id: string, from: DeliveryView, to?: DeliveryView): void => {
    setPage((p) => p && { ...p, data: p.data.filter((x) => x.id !== id) });
    setCounts((c) => {
      if (!c) return c;
      const next = { ...c, [from]: Math.max(0, c[from] - 1) };
      return to ? { ...next, [to]: next[to] + 1 } : next;
    });
  }, []);

  const setCash = useCallback((cashMinor: number): void => {
    setCounts((c) => c && { ...c, cashMinor });
  }, []);

  // The last visible card left but there are more.
  const emptied = page !== null && page.data.length === 0 && page.nextCursor !== null;
  useEffect(() => {
    if (emptied) void load(view);
  }, [emptied, load, view]);

  /** The newest state of a parcel of mine; null when it is no longer mine. */
  const refresh = useCallback(
    async (id: string): Promise<DeliveryParcel | null> => {
      try {
        const after = await fetchParcel(id);
        // Not mine any more: it went back to the shared list.
        if (!after.mine) {
          remove(id, 'mine', 'pickup');
          return null;
        }
        replace(after);
        return after;
      } catch (err: unknown) {
        if (!isGone(err)) throw err;
        remove(id, 'mine');
        return null;
      }
    },
    [remove, replace],
  );

  // The settle job finishes it; nobody has to press anything.
  const checkingIds = (page?.data ?? [])
    .filter((p) => p.mine && p.payment === 'checking')
    .map((p) => p.id)
    .join(',');
  useEffect(() => {
    if (!checkingIds || !online) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (): Promise<void> => {
      for (const id of checkingIds.split(',')) {
        try {
          const after = await refresh(id);
          if (stopped) return;
          if (after?.payment === 'checking') continue;
          if (dialogId.current === id) {
            const stage = stageOf(after);
            setDialog((d) => d && { parcel: after ?? d.parcel, stage });
          } else if (!after) {
            notify.error(t('outcome.gone.body'), 20_000);
          }
        } catch {
          // Asked again in a moment.
        }
      }
      if (!stopped) timer = setTimeout(() => void check(), CHECK_EVERY_MS);
    };
    timer = setTimeout(() => void check(), CHECK_EVERY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [checkingIds, online, refresh, t]);

  async function run(id: string, work: () => Promise<void>): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusyId(id);
    try {
      await work();
    } finally {
      running.current = false;
      setBusyId(null);
    }
  }

  function take(parcel: DeliveryParcel): Promise<void> {
    return run(parcel.id, async () => {
      try {
        await takeParcel(parcel.id);
        remove(parcel.id, 'pickup', 'mine');
        notify.saved(t('toast.taken', { number: parcelName(parcel) }));
      } catch (err: unknown) {
        notify.error(t(`errors.${deliveryErrorKey(err)}`), 5000);
        if (isGone(err)) remove(parcel.id, 'pickup');
      }
    });
  }

  function release(parcel: DeliveryParcel): Promise<void> {
    return run(parcel.id, async () => {
      try {
        await releaseParcel(parcel.id);
        remove(parcel.id, 'mine', 'pickup');
        notify.saved(t('toast.released', { number: parcelName(parcel) }));
      } catch (err: unknown) {
        notify.error(t(`errors.${deliveryErrorKey(err)}`), 5000);
        if (isGone(err) || errorCode(err) === 'PAYMENT_PENDING') await refreshQuietly(parcel.id);
      }
    });
  }

  function pickUp(parcel: DeliveryParcel, code: string): Promise<void> {
    return run(parcel.id, async () => {
      setCodeError(null);
      try {
        const after = await pickUpParcel(parcel.id, code);
        replace(after);
        setDialog({ parcel: after, stage: stageOf(after) });
      } catch (err: unknown) {
        const code402 = errorCode(err) === 'CAPTURE_FAILED';
        if (!code402 && !isGone(err) && errorCode(err) !== 'PAYMENT_PENDING') {
          setCodeError(deliveryErrorKey(err));
          return;
        }
        try {
          const after = await refresh(parcel.id);
          // The third refusal takes the parcel away; anything else that vanished is just gone.
          const stage = after ? stageOf(after) : code402 ? 'blocked' : 'gone';
          setDialog({ parcel: after ?? parcel, stage: stage === 'code' ? 'declined' : stage });
        } catch {
          setDialog({ parcel, stage: code402 ? 'declined' : 'gone' });
        }
      }
    });
  }

  function deliver(parcel: DeliveryParcel, body: DeliverRequest): Promise<void> {
    return run(parcel.id, async () => {
      setDoorError(null);
      try {
        await deliverParcel(parcel.id, body);
        setAtDoor(null);
        remove(parcel.id, 'mine');
        if ('cashMinor' in body) {
          const { cashMinor } = body;
          setCounts((c) => c && { ...c, cashMinor: c.cashMinor + cashMinor });
          notify.saved(
            t('toast.deliveredCash', {
              number: parcelName(parcel),
              amount: formatMoney(cashMinor, 'USD', locale),
            }),
            5000,
          );
        } else {
          notify.saved(t('toast.delivered', { number: parcelName(parcel) }));
        }
      } catch (err: unknown) {
        await doorFailed(parcel, err);
      }
    });
  }

  function failed(
    parcel: DeliveryParcel,
    reason: DeliveryAttemptReason,
    note: string,
  ): Promise<void> {
    return run(parcel.id, async () => {
      setDoorError(null);
      try {
        const after = await recordFailedAttempt(parcel.id, {
          attemptNo: parcel.attempts + 1,
          reason,
          ...(note ? { note } : {}),
        });
        setAtDoor(null);
        replace(after);
        const back = after.status === 'returning';
        notify.saved(
          t(back ? 'toast.goesBack' : 'toast.attempt', { number: parcelName(parcel) }),
          back ? 5000 : undefined,
        );
      } catch (err: unknown) {
        await doorFailed(parcel, err);
      }
    });
  }

  async function doorFailed(parcel: DeliveryParcel, err: unknown): Promise<void> {
    if (!isGone(err)) {
      const code = errorCode(err);
      const key = deliveryErrorKey(err);
      setDoorError(
        code === 'CODE_INVALID'
          ? 'wrongDeliveryCode'
          : code === 'VALIDATION_ERROR'
            ? 'generic'
            : key,
      );
      return;
    }
    setAtDoor(null);
    notify.error(t('errors.changed'), 5000);
    await refreshQuietly(parcel.id);
  }

  function openDoor(parcel: DeliveryParcel, what: 'deliver' | 'failed'): void {
    setDoorError(null);
    setAtDoor({ parcel, what });
  }

  async function refreshQuietly(id: string): Promise<void> {
    try {
      await refresh(id);
    } catch {
      // The message above already says what happened.
    }
  }

  function openPickup(parcel: DeliveryParcel): void {
    setCodeError(null);
    setDialog({ parcel, stage: parcel.payment === 'checking' ? 'checking' : 'code' });
  }

  const blocked = busyId !== null || !online;
  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader
        title={t('title')}
        description={t('intro')}
        actions={
          <Button
            variant="outline"
            onClick={() => {
              void load(view);
              setCashNo((n) => n + 1);
            }}
            disabled={loading || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        }
      />
      <nav aria-label={t('viewsLabel')} className="mb-4 grid grid-cols-3 gap-2">
        {TABS.map((name) => (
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
            {t(`views.${name}`)}{' '}
            <span className="tabular-nums">
              {counts === null
                ? ''
                : name === 'cash'
                  ? formatMoney(counts.cashMinor, 'USD', locale)
                  : counts[name]}
            </span>
          </button>
        ))}
      </nav>

      {!online ? (
        <p role="status" className="mb-4 rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {tab === 'cash' ? (
        <CashPanel key={cashNo} locale={locale} onTotal={setCash} />
      ) : loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          <Button variant="outline" onClick={() => void load(view)} className="min-h-11">
            {t('retry')}
          </Button>
        </div>
      ) : page && page.data.length === 0 ? (
        <p className="rounded-xl border border-dashed py-16 text-center font-medium">
          {t(`empty.${view}`)}
        </p>
      ) : (
        <ul className="space-y-3">
          {page?.data.map((parcel) => (
            <ParcelCard
              key={parcel.id}
              parcel={parcel}
              locale={locale}
              busy={busyId === parcel.id && dialog === null && atDoor === null}
              disabled={blocked}
              onTake={() => void take(parcel)}
              onPickUp={() => openPickup(parcel)}
              onRelease={() => void release(parcel)}
              onDeliver={() => openDoor(parcel, 'deliver')}
              onFailed={() => openDoor(parcel, 'failed')}
            />
          ))}
        </ul>
      )}

      {page?.nextCursor && !loading && tab !== 'cash' ? (
        <div className="mt-4 text-center">
          <Button
            variant="outline"
            onClick={() => void loadMore()}
            loading={loadingMore}
            disabled={loadingMore || !online}
            className="min-h-11"
          >
            {t('loadMore')}
          </Button>
        </div>
      ) : null}

      <PickupDialog
        parcel={dialog?.parcel ?? null}
        stage={dialog?.stage ?? 'code'}
        busy={busyId !== null}
        online={online}
        errorKey={codeError}
        onPickUp={(code) => {
          if (dialog) void pickUp(dialog.parcel, code);
        }}
        onRetry={() => {
          setCodeError(null);
          setDialog((d) => d && { ...d, stage: 'code' });
        }}
        onClose={() => setDialog(null)}
      />
      <DeliverDialog
        parcel={atDoor?.what === 'deliver' ? atDoor.parcel : null}
        locale={locale}
        busy={busyId !== null}
        online={online}
        errorKey={doorError}
        locked={doorError === 'codeLocked'}
        onDeliver={(body) => {
          if (atDoor) void deliver(atDoor.parcel, body);
        }}
        onClose={() => setAtDoor(null)}
      />
      <FailedDialog
        parcel={atDoor?.what === 'failed' ? atDoor.parcel : null}
        busy={busyId !== null}
        online={online}
        errorKey={doorError}
        onFailed={(reason, note) => {
          if (atDoor) void failed(atDoor.parcel, reason, note);
        }}
        onClose={() => setAtDoor(null)}
      />

      {tab !== 'cash' ? (
        <ReturnPickupsPanel view={tab === 'mine' ? 'mine' : 'pool'} online={online} />
      ) : null}
    </section>
  );
}

/** null: it is no longer mine, so the payment can no longer work or the order was cancelled. */
function stageOf(parcel: DeliveryParcel | null): PickupStage {
  if (!parcel) return 'gone';
  if (parcel.status !== 'packed') return 'taken';
  return parcel.payment === 'ok' ? 'code' : parcel.payment;
}
