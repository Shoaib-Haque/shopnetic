'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  ADMIN_PARCEL_VIEWS,
  DELIVERY_OVERDUE_DAYS,
  HOLD_EXPIRY_URGENT_HOURS,
  formatMoney,
  type AdminParcel,
  type AdminParcelPage,
  type AdminParcelView,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/crud/page-header';
import { useOnline } from '@/hooks/use-online';
import {
  checkFlag,
  fetchAdminParcel,
  fetchAllParcels,
  reassignParcel,
  retryRefund,
} from './admin-api';
import { deliveryErrorKey, isGone, type DeliveryErrorKey } from './error-copy';
import { LocalTime } from './local-time';
import { useParcelName } from './parcel-name';
import { ReassignDialog } from './reassign-dialog';

/** Every parcel, for staff with `order:manage` (plan/42 section 8, OL-4b). */
export function AllParcelsView({
  locale,
  ordersPath,
  initialView = 'active',
}: {
  locale: string;
  ordersPath: string;
  initialView?: AdminParcelView;
}) {
  const t = useTranslations('deliveries');
  const parcelName = useParcelName();
  const online = useOnline();
  const [view, setView] = useState<AdminParcelView>(initialView);
  const [page, setPage] = useState<AdminParcelPage | null>(null);
  const [counts, setCounts] = useState<AdminParcelPage['counts'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<DeliveryErrorKey | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [moving, setMoving] = useState<AdminParcel | null>(null);
  // Only the newest request may write; older answers are dropped.
  const requestNo = useRef(0);
  // State is too late for a second click in the same frame.
  const running = useRef(false);

  const load = useCallback(async (next: AdminParcelView): Promise<void> => {
    const no = ++requestNo.current;
    setLoading(true);
    setLoadingMore(false);
    setLoadError(null);
    setPage(null);
    try {
      const result = await fetchAllParcels(next);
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
    void load(view);
  }, [view, load]);

  async function loadMore(): Promise<void> {
    if (!page?.nextCursor || loadingMore) return;
    const no = requestNo.current;
    setLoadingMore(true);
    try {
      const more = await fetchAllParcels(view, page.nextCursor);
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

  const replace = (after: AdminParcel): void =>
    setPage((p) => p && { ...p, data: p.data.map((x) => (x.id === after.id ? after : x)) });

  async function run(
    parcel: AdminParcel,
    call: () => Promise<AdminParcel>,
    done: (after: AdminParcel) => void,
  ): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusyId(parcel.id);
    try {
      const after = await call();
      replace(after);
      setMoving(null);
      done(after);
    } catch (err: unknown) {
      const key = deliveryErrorKey(err);
      notify.error(t(`errors.${key === 'gone' ? 'changed' : key}`), 5000);
      if (isGone(err)) {
        setMoving(null);
        try {
          replace(await fetchAdminParcel(parcel.id));
        } catch {
          // The message above already says what happened.
        }
      }
    } finally {
      running.current = false;
      setBusyId(null);
    }
  }

  const reassign = (parcel: AdminParcel, staffAccountId: string | null): Promise<void> =>
    run(
      parcel,
      () =>
        reassignParcel(parcel.id, {
          staffAccountId,
          expectedAssignedTo: parcel.assignedTo?.id ?? null,
        }),
      (after) =>
        notify.saved(
          after.assignedTo
            ? t('all.toast.moved', { number: parcelName(after), name: after.assignedTo.email })
            : t('toast.released', { number: parcelName(after) }),
        ),
    );

  const refund = (parcel: AdminParcel): Promise<void> =>
    run(
      parcel,
      () => retryRefund(parcel.id),
      (after) => {
        if (after.refund?.status === 'failed') notify.error(t('all.toast.refundFailed'), 5000);
        else notify.saved(t(`all.toast.refund_${after.refund?.status ?? 'pending'}`));
      },
    );

  const check = (parcel: AdminParcel): Promise<void> =>
    run(
      parcel,
      () => checkFlag(parcel.id),
      (after) => {
        notify.saved(t('all.toast.checked', { number: parcelName(after) }));
        // A declined refund still needs attention.
        if (view !== 'attention' || after.refund?.status === 'failed') return;
        setPage((p) => p && { ...p, data: p.data.filter((x) => x.id !== after.id) });
        setCounts((c) => c && { ...c, attention: Math.max(0, c.attention - 1) });
      },
    );

  const blocked = busyId !== null || !online;
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={t('all.title')}
        description={t('all.intro')}
        actions={
          <Button
            variant="outline"
            onClick={() => void load(view)}
            disabled={loading || !online}
            aria-label={t('refresh')}
            title={t('refresh')}
            className="min-h-11 min-w-11 px-3"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        }
      />
      <nav aria-label={t('viewsLabel')} className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ADMIN_PARCEL_VIEWS.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={view === name ? 'page' : undefined}
            onClick={() => {
              setView(name);
              const url = new URL(window.location.href);
              url.searchParams.set('view', name);
              window.history.replaceState(null, '', url.toString());
            }}
            className={`min-h-12 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              view === name
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {t(`all.views.${name}`)}{' '}
            <span className="tabular-nums">{counts ? counts[name] : ''}</span>
          </button>
        ))}
      </nav>

      {!online ? (
        <p role="status" className="mb-4 rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {loading ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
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
          {t(`all.empty.${view}`)}
        </p>
      ) : (
        <ul className="space-y-3">
          {page?.data.map((parcel) => (
            <ParcelRow
              key={parcel.id}
              parcel={parcel}
              locale={locale}
              orderHref={`${ordersPath}/${parcel.orderId}`}
              busy={busyId === parcel.id && moving === null}
              disabled={blocked}
              onReassign={() => setMoving(parcel)}
              onRefund={() => void refund(parcel)}
              onCheck={() => void check(parcel)}
            />
          ))}
        </ul>
      )}

      {page?.nextCursor && !loading ? (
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

      <ReassignDialog
        parcel={moving}
        busy={busyId !== null}
        online={online}
        onReassign={(to) => {
          if (moving) void reassign(moving, to);
        }}
        onClose={() => setMoving(null)}
      />
    </section>
  );
}

function ParcelRow({
  parcel,
  locale,
  orderHref,
  busy,
  disabled,
  onReassign,
  onRefund,
  onCheck,
}: {
  parcel: AdminParcel;
  locale: string;
  orderHref: string;
  busy: boolean;
  disabled: boolean;
  onReassign: () => void;
  onRefund: () => void;
  onCheck: () => void;
}) {
  const t = useTranslations('deliveries');
  const name = useParcelName()(parcel);
  const { status, payment, refund } = parcel;
  const open = status === 'packed' || status === 'picked_up' || status === 'returning';
  const waiting = status === 'packed';
  const dead = waiting && payment === 'blocked';
  const since = waiting ? parcel.packedAt : (parcel.deliveredAt ?? parcel.pickedUpAt);
  const unchecked = parcel.flaggedAt !== null && parcel.flagCheckedAt === null;
  const nowMs = Date.now();
  const holdUrgent =
    waiting &&
    parcel.authExpiresAt !== null &&
    new Date(parcel.authExpiresAt).getTime() - nowMs <= HOLD_EXPIRY_URGENT_HOURS * 3_600_000;
  const overdue =
    status === 'picked_up' &&
    parcel.pickedUpAt !== null &&
    nowMs - new Date(parcel.pickedUpAt).getTime() >= DELIVERY_OVERDUE_DAYS * 86_400_000;

  return (
    <li className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={orderHref}
          aria-label={t('all.openOrder', { number: name })}
          className="rounded font-mono text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {parcel.orderNumber}
        </Link>
        {parcel.boxCount > 1 ? (
          <StatusBadge tone="neutral">
            {t('badge.box', { no: parcel.boxNo, count: parcel.boxCount })}
          </StatusBadge>
        ) : null}
        {parcel.replacementOfReturnNumber ? (
          <StatusBadge tone="neutral">{t('badge.replacement')}</StatusBadge>
        ) : null}
        <StatusBadge tone={status === 'delivered' ? 'success' : 'neutral'}>
          {t(`all.status.${status}`)}
        </StatusBadge>
        {waiting && payment !== 'ok' ? (
          <StatusBadge tone={payment === 'checking' ? 'warning' : 'danger'}>
            {t(payment === 'checking' ? 'badge.checking' : 'badge.declined')}
          </StatusBadge>
        ) : null}
        {parcel.paymentMethodType === 'cod' &&
        !parcel.replacementOfReturnNumber &&
        parcel.walletPaidAll !== true ? (
          <StatusBadge tone="warning">{t('badge.cod')}</StatusBadge>
        ) : null}
        {parcel.withoutCodeReason ? (
          <StatusBadge tone={unchecked ? 'danger' : 'neutral'}>
            {t(unchecked ? 'all.withoutCode' : 'all.checked')}
          </StatusBadge>
        ) : null}
        {holdUrgent ? <StatusBadge tone="danger">{t('all.holdUrgent')}</StatusBadge> : null}
        {overdue ? <StatusBadge tone="danger">{t('all.overdue')}</StatusBadge> : null}
        {refund ? (
          <StatusBadge
            tone={
              refund.status === 'failed'
                ? 'danger'
                : refund.status === 'pending'
                  ? 'warning'
                  : 'success'
            }
          >
            {t(`all.refund.${refund.status}`, {
              amount: formatMoney(refund.amountMinor, 'USD', locale),
            })}
          </StatusBadge>
        ) : null}
      </div>
      <div className="space-y-1 text-sm">
        <p className="break-words">
          {t('all.route', { shop: parcel.shopName, city: parcel.toCity, state: parcel.toState })}
        </p>
        <p className="break-words text-muted-foreground">
          {parcel.assignedTo
            ? t(open ? 'all.with' : 'all.by', { name: parcel.assignedTo.email })
            : t('all.withNobody')}
          {since ? (
            <>
              {' · '}
              {t(
                waiting ? 'waitingSince' : parcel.deliveredAt ? 'all.delivered' : 'all.pickedUp',
              )}{' '}
              <LocalTime iso={since} locale={locale} />
            </>
          ) : null}
          {waiting && parcel.authExpiresAt ? (
            <>
              {' · '}
              {t('all.holdExpires')} <LocalTime iso={parcel.authExpiresAt} locale={locale} />
            </>
          ) : null}
        </p>
        {parcel.receivedBy ? (
          <p className="break-words">{t('all.receivedBy', { name: parcel.receivedBy })}</p>
        ) : null}
        {parcel.withoutCodeReason ? (
          <p className="break-words">{t('all.why', { reason: parcel.withoutCodeReason })}</p>
        ) : null}
        {parcel.attempts.map((a) => (
          <p key={a.attemptNo} className="break-words text-muted-foreground">
            {t('all.attempt', { no: a.attemptNo, reason: t(`reasons.${a.reason}`) })}
            {a.note ? `: ${a.note}` : ''}
            {' · '}
            {a.staffEmail ? `${a.staffEmail} · ` : ''}
            <LocalTime iso={a.createdAt} locale={locale} />
          </p>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {open && !dead ? (
          <Button
            variant="outline"
            onClick={onReassign}
            disabled={disabled || payment === 'checking'}
            aria-label={t('all.reassignNamed', { number: name })}
            className="min-h-11"
          >
            {t('all.reassign')}
          </Button>
        ) : null}
        {unchecked ? (
          <Button
            variant="outline"
            onClick={onCheck}
            loading={busy}
            disabled={disabled}
            aria-label={t('all.markCheckedNamed', { number: name })}
            className="min-h-11"
          >
            {t('all.markChecked')}
          </Button>
        ) : null}
        {refund?.status === 'failed' ? (
          <Button
            onClick={onRefund}
            loading={busy}
            disabled={disabled}
            aria-label={t('all.refundAgainNamed', { number: name })}
            className="min-h-11"
          >
            {t('all.refundAgain')}
          </Button>
        ) : null}
      </div>
    </li>
  );
}
