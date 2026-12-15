'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type AdminBuyerDetail, type BuyerAction } from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { LocalTime } from '@/features/deliveries/local-time';
import { toneOf } from '@/features/orders/orders-view';
import { useOnline } from '@/hooks/use-online';
import { actOnBuyer, anonymizeBuyer, fetchBuyer } from './api';
import { AnonymizeDialog, type AnonymizeValues } from './anonymize-dialog';
import { BuyerWalletCard } from './buyer-wallet-card';
import { BuyerActionDialog, type BuyerActionValues } from './buyer-action-dialog';
import { buyerTone } from './buyers-view';
import { buyerErrorKey, isStale, type BuyerErrorKey } from './error-copy';
import { TaxExemptCard } from './tax-exempt-card';
import { AccountRestrictionCard } from '@/features/messaging/account-restriction-card';

/** Open parcels shown before "Show all". */
const PARCELS_SHOWN = 10;

/** One buyer: profile, activity, orders, open parcels, status history and actions (plan/43 BM2). */
export function BuyerDetailView({
  locale,
  buyerId,
  buyersPath,
  ordersPath,
  pointsPath,
  cashoutsPath = null,
}: {
  locale: string;
  buyerId: string;
  buyersPath: string;
  /** Null when this staff member cannot open orders (Service Admin). */
  ordersPath: string | null;
  pointsPath: string | null;
  /** plan/47 RT4: Payments → Wallet cash-outs; null without `wallet:manage`. */
  cashoutsPath?: string | null;
}) {
  const t = useTranslations('buyers');
  const tOrders = useTranslations('orders');
  const online = useOnline();
  const [buyer, setBuyer] = useState<AdminBuyerDetail | null>(null);
  const [loadError, setLoadError] = useState<BuyerErrorKey | null>(null);
  const [action, setAction] = useState<BuyerAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<BuyerErrorKey | null>(null);
  const [allParcels, setAllParcels] = useState(false);
  const [anonymizing, setAnonymizing] = useState(false);
  const requestNo = useRef(0);
  // State is too late for a second click in the same frame.
  const running = useRef(false);
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);

  const load = useCallback(
    async (keep = false): Promise<void> => {
      const no = ++requestNo.current;
      setLoadError(null);
      if (!keep) setBuyer(null);
      try {
        const result = await fetchBuyer(buyerId);
        if (no === requestNo.current) setBuyer(result);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        setBuyer(null);
        setLoadError(buyerErrorKey(err));
      }
    },
    [buyerId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function act(values: BuyerActionValues): Promise<void> {
    if (!action || !buyer || running.current) return;
    running.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      const after = await actOnBuyer(buyer.id, {
        action,
        reason: values.reason,
        ...(values.noteToBuyer ? { noteToBuyer: values.noteToBuyer } : {}),
        cancelOpenParcels: values.cancelOpenParcels,
        expectedUpdatedAt: buyer.updatedAt,
      });
      setBuyer(after);
      setAction(null);
      notify.saved(t(`dialog.${action}.done`, { email: buyer.email }));
    } catch (err: unknown) {
      const key = buyerErrorKey(err);
      if (isStale(key)) {
        setAction(null);
        notify.error(t(`errors.${key}`), 5000);
        await load(true);
      } else {
        setDialogError(key);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function anonymize(values: AnonymizeValues): Promise<void> {
    if (!buyer || running.current) return;
    running.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      const after = await anonymizeBuyer(buyer.id, {
        reason: values.reason,
        confirmEmail: values.confirmEmail,
        expectedUpdatedAt: buyer.updatedAt,
      });
      setBuyer(after);
      setAnonymizing(false);
      notify.saved(t('anonymize.done'));
    } catch (err: unknown) {
      const key = buyerErrorKey(err);
      if (isStale(key)) {
        setAnonymizing(false);
        notify.error(t(`errors.${key}`), 5000);
        await load(true);
      } else {
        setDialogError(key);
        // The dialog then shows what blocks it now.
        if (key === 'anonymizeBlocked') await load(true);
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  /** Who did it: staff, the buyer (self-serve) or the nightly job (plan/43 BM3b). */
  function historyLine(h: AdminBuyerDetail['history'][number]): string {
    const action = t(`past.${h.action}`);
    if (h.action === 'deletion_requested' || h.action === 'deletion_cancelled') {
      return t('history.byBuyer', { action });
    }
    if (h.action === 'anonymize' && !h.staffEmail) return t('history.automatic', { action });
    return t('history.line', { action, staff: h.staffEmail ?? t('history.unknownStaff') });
  }

  return (
    <section className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href={buyersPath}
          className="inline-flex min-h-11 items-center gap-1 rounded text-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('back')}
        </Link>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={(!buyer && !loadError) || !online}
          aria-label={t('refresh')}
          title={t('refresh')}
          className="min-h-11 min-w-11 px-3"
        >
          <RefreshCw className="size-4" aria-hidden />
        </Button>
      </div>

      {!online ? (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm">
          {t('errors.offline')}
        </p>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="space-y-4 rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center"
        >
          <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
          {loadError !== 'notFound' ? (
            <Button variant="outline" onClick={() => void load()} className="min-h-11">
              {t('retry')}
            </Button>
          ) : null}
        </div>
      ) : !buyer ? (
        <div className="space-y-3" role="status" aria-label={t('loadingOne')}>
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <header className="space-y-2 rounded-xl border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-all text-xl font-semibold">{buyer.email}</h1>
              <StatusBadge tone={buyerTone(buyer.status)}>
                {t(`status.${buyer.status}`)}
              </StatusBadge>
            </div>
            <p className="text-sm">{buyer.name ?? t('noName')}</p>
            {buyer.sellerName ? (
              <p className="rounded-md bg-muted/50 p-2 text-sm">
                {t('sellerNote', { shop: buyer.sellerName })}
              </p>
            ) : null}
            {buyer.allowedActions.length > 0 || buyer.canAnonymize ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {buyer.allowedActions.map((a) => (
                  <Button
                    key={a}
                    variant={a === 'suspend' || a === 'ban' ? 'destructive' : 'outline'}
                    onClick={() => {
                      setDialogError(null);
                      setAction(a);
                    }}
                    disabled={!online}
                    className="min-h-11"
                  >
                    {t(`actions.${a}`)}
                  </Button>
                ))}
                {buyer.canAnonymize ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDialogError(null);
                      setAnonymizing(true);
                    }}
                    disabled={!online}
                    className="min-h-11 border-destructive/50 text-destructive hover:bg-destructive/10 sm:ms-auto"
                  >
                    {t('anonymize.action')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </header>

          <div className="grid gap-4 md:grid-cols-2">
            <Card title={t('profile.title')}>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <Row label={t('profile.email')}>
                  {buyer.emailVerified ? t('profile.verified') : t('profile.notVerified')}
                </Row>
                <Row label={t('profile.phone')}>{buyer.phone ?? t('profile.none')}</Row>
                <Row label={t('profile.joined')}>
                  <LocalTime iso={buyer.joinedAt} locale={locale} />
                </Row>
                <Row label={t('profile.lastSignIn')}>
                  {buyer.lastSignInAt ? (
                    <LocalTime iso={buyer.lastSignInAt} locale={locale} />
                  ) : (
                    t('profile.never')
                  )}
                </Row>
                <Row label={t('profile.sessions')}>
                  {t('profile.sessionsValue', { count: buyer.activeSessions })}
                </Row>
                <Row label={t('profile.timezone')}>{buyer.timezone ?? t('profile.none')}</Row>
                <Row label={t('profile.addresses')}>{buyer.addressCount}</Row>
                <Row label={t('profile.points')}>
                  <span className="tabular-nums">{buyer.points.toLocaleString(locale)}</span>
                  {pointsPath ? (
                    <>
                      {' · '}
                      <Link
                        href={pointsPath}
                        className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
                      >
                        {t('profile.pointsLink')}
                      </Link>
                    </>
                  ) : null}
                </Row>
                {buyer.deletionDueAt ? (
                  <Row label={t('profile.deletionDue')}>
                    <LocalTime iso={buyer.deletionDueAt} locale={locale} />
                    <span className="block text-xs text-muted-foreground">
                      {t('profile.deletionDueHint')}
                    </span>
                  </Row>
                ) : null}
                {buyer.statusChangedAt ? (
                  <Row label={t('profile.statusSince')}>
                    <LocalTime iso={buyer.statusChangedAt} locale={locale} />
                  </Row>
                ) : null}
              </dl>
            </Card>

            <Card title={t('activity.title')}>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {(['reviews', 'questions', 'reports', 'disputes'] as const).map((k) => (
                  <Row key={k} label={t(`activity.${k}`)}>
                    <span className="tabular-nums">{buyer.counts[k]}</span>
                  </Row>
                ))}
              </dl>
            </Card>
          </div>

          <TaxExemptCard
            buyer={buyer}
            locale={locale}
            online={online}
            onUpdated={setBuyer}
            onStale={() => void load(true)}
          />

          <AccountRestrictionCard accountId={buyer.id} locale={locale} />

          <Card title={t('orders.open')}>
            {buyer.openParcels.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('orders.openNone')}</p>
            ) : (
              <ul className="divide-y text-sm">
                {(allParcels ? buyer.openParcels : buyer.openParcels.slice(0, PARCELS_SHOWN)).map(
                  (p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-2 py-2">
                      <OrderLink path={ordersPath} id={p.orderId} number={p.orderNumber} />
                      <span className="break-words">{p.sellerName}</span>
                      <StatusBadge tone={p.canCancel ? 'neutral' : 'warning'}>
                        {p.canCancel ? t('orders.beforePickup') : t('orders.onTheWay')}
                      </StatusBadge>
                      <span className="ms-auto tabular-nums">{money(p.totalMinor)}</span>
                    </li>
                  ),
                )}
              </ul>
            )}
            {!allParcels && buyer.openParcels.length > PARCELS_SHOWN ? (
              <Button variant="outline" onClick={() => setAllParcels(true)} className="min-h-11">
                {t('orders.showAll', { count: buyer.openParcels.length })}
              </Button>
            ) : null}
          </Card>

          <Card title={t('orders.title')}>
            {buyer.recentOrders.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('orders.none')}</p>
            ) : (
              <ul className="divide-y text-sm">
                {buyer.recentOrders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-2 py-2">
                    <OrderLink path={ordersPath} id={o.id} number={o.orderNumber} />
                    <StatusBadge tone={toneOf(o.status)}>
                      {tOrders(`status.${o.status}`)}
                    </StatusBadge>
                    <span className="text-muted-foreground">
                      <LocalTime iso={o.placedAt} locale={locale} />
                    </span>
                    <span className="ms-auto tabular-nums">{money(o.grandTotalMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('history.title')}>
            {buyer.history.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('history.none')}</p>
            ) : (
              <ol className="space-y-3 text-sm">
                {buyer.history.map((h) => (
                  <li key={`${h.at}-${h.action}`} className="space-y-0.5">
                    <p>
                      <span className="font-medium">{historyLine(h)}</span>
                      {' · '}
                      <span className="text-muted-foreground">
                        <LocalTime iso={h.at} locale={locale} />
                      </span>
                    </p>
                    {h.reason ? (
                      <p className="break-words text-muted-foreground">
                        {t('history.reason', { reason: h.reason })}
                      </p>
                    ) : null}
                    {h.noteToBuyer ? (
                      <p className="break-words text-muted-foreground">
                        {t('history.note', { note: h.noteToBuyer })}
                      </p>
                    ) : null}
                    {h.cancelledParcels > 0 ? (
                      <p className="text-muted-foreground">
                        {t('history.cancelled', { count: h.cancelledParcels })}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <BuyerWalletCard buyerId={buyerId} locale={locale} cashoutsPath={cashoutsPath} />

          <BuyerActionDialog
            action={action}
            buyer={buyer}
            locale={locale}
            busy={busy}
            online={online}
            errorKey={dialogError}
            onSubmit={(v) => void act(v)}
            onClose={() => setAction(null)}
          />
          <AnonymizeDialog
            open={anonymizing}
            buyer={buyer}
            busy={busy}
            online={online}
            errorKey={dialogError}
            onSubmit={(v) => void anonymize(v)}
            onClose={() => setAnonymizing(false)}
          />
        </>
      )}
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

function OrderLink({ path, id, number }: { path: string | null; id: string; number: string }) {
  return path ? (
    <Link
      href={`${path}/${id}`}
      className="inline-flex min-h-11 items-center font-mono underline underline-offset-2"
    >
      {number}
    </Link>
  ) : (
    <span className="font-mono">{number}</span>
  );
}
