'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  boxNoOf,
  formatMoney,
  sendBackReasonSchema,
  staffCancelReasonSchema,
  type AdminOrderBox,
  type AdminOrderDetail,
  type AdminOrderEvent,
  type AdminOrderParcel,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, notify } from '@shopnetic/ui';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { retryRefund } from '@/features/deliveries/admin-api';
import { LocalTime } from '@/features/deliveries/local-time';
import { useOnline } from '@/hooks/use-online';
import { cancelParcel, fetchOrder, sendBackParcel } from './api';
import { isStale, orderErrorKey, type OrderErrorKey } from './error-copy';
import { toneOf } from './orders-view';
import { useDealRewardText } from '@/features/bogo-deals/bogo-deals-view';
import {
  ParcelActionDialog,
  type ParcelAction,
  type ParcelActionTarget,
} from './parcel-action-dialog';
import { CarrierBox } from './carrier-box';
import { BoxFacts, FlagBadge, ParcelBoxes } from './parcel-boxes';
import { ParcelDocuments } from './parcel-documents';
import { ParcelTaxBlock } from './parcel-tax-block';

const PARCEL_TONE: Record<
  AdminOrderParcel['status'],
  'success' | 'warning' | 'danger' | 'neutral'
> = {
  pending: 'neutral',
  confirmed: 'neutral',
  packed: 'warning',
  picked_up: 'warning',
  delivered: 'success',
  returning: 'danger',
  returned: 'danger',
  cancelled: 'danger',
};

/** One order with the buyer's details, its parcels and what happened (plan/42 section 8, OL-7a). */
export function OrderDetailView({
  locale,
  orderId,
  ordersPath,
  canManageShipping = false,
}: {
  locale: string;
  orderId: string;
  ordersPath: string;
  /** `shipping:manage`: may switch a carrier box to own staff (SH-T53). */
  canManageShipping?: boolean;
}) {
  const t = useTranslations('orders');
  const online = useOnline();
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [loadError, setLoadError] = useState<OrderErrorKey | null>(null);
  const [acting, setActing] = useState<ParcelActionTarget | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<OrderErrorKey | null>(null);
  const requestNo = useRef(0);
  // State is too late for a second click in the same frame.
  const running = useRef(false);
  const money = (minor: number): string => formatMoney(minor, 'USD', locale);
  const dealRewardText = useDealRewardText(locale);

  const load = useCallback(
    async (keep = false): Promise<void> => {
      const no = ++requestNo.current;
      setLoadError(null);
      if (!keep) setOrder(null);
      try {
        const result = await fetchOrder(orderId);
        if (no === requestNo.current) setOrder(result);
      } catch (err: unknown) {
        if (no !== requestNo.current) return;
        setOrder(null);
        setLoadError(orderErrorKey(err));
      }
    },
    [orderId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  async function act(reason: string, note: string): Promise<void> {
    if (!acting || running.current) return;
    running.current = true;
    setBusy(true);
    setDialogError(null);
    const { action, parcel, box } = acting;
    const ofBox = box ? { boxId: box.id } : {};
    try {
      const after =
        action === 'cancel'
          ? await cancelParcel(parcel.id, {
              expectedUpdatedAt: parcel.updatedAt,
              reason: staffCancelReasonSchema.parse(reason),
              note,
              ...ofBox,
            })
          : await sendBackParcel(parcel.id, {
              expectedUpdatedAt: parcel.updatedAt,
              reason: sendBackReasonSchema.parse(reason),
              note,
              ...ofBox,
            });
      setOrder(after);
      setActing(null);
      notify.saved(
        box
          ? t(`${action}.doneBox`, { no: box.boxNo, shop: parcel.sellerName })
          : t(`${action}.done`, { shop: parcel.sellerName }),
      );
    } catch (err: unknown) {
      const key = orderErrorKey(err);
      if (isStale(key)) {
        setActing(null);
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

  /** The bank declined the refund of this box: ask once more and show what it says. */
  async function refundAgain(box: AdminOrderBox): Promise<void> {
    if (running.current) return;
    running.current = true;
    setRetryingId(box.id);
    try {
      const { refund } = await retryRefund(box.id);
      if (refund?.status === 'failed') notify.error(t('boxes.refundDeclined'), 5000);
      else notify.saved(t('boxes.refundAsked'));
      await load(true);
    } catch (err: unknown) {
      const key = orderErrorKey(err);
      notify.error(t(`errors.${key}`), 5000);
      if (isStale(key)) await load(true);
    } finally {
      running.current = false;
      setRetryingId(null);
    }
  }

  const open = (target: ParcelActionTarget): void => {
    setDialogError(null);
    setActing(target);
  };

  return (
    <section className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href={ordersPath}
          className="inline-flex min-h-11 items-center gap-1 rounded text-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('back')}
        </Link>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={(!order && !loadError) || !online}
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
          {loadError === 'notFound' ? null : (
            <Button variant="outline" onClick={() => void load()} className="min-h-11">
              {t('retry')}
            </Button>
          )}
        </div>
      ) : !order ? (
        <div className="space-y-3" role="status" aria-label={t('loading')}>
          <Skeleton className="h-10 w-1/2 rounded-lg" />
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : (
        <>
          <header className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="break-all font-mono text-xl font-semibold">{order.orderNumber}</h1>
              <StatusBadge tone={toneOf(order.status)}>{t(`status.${order.status}`)}</StatusBadge>
              {order.isBeingChecked ? (
                <StatusBadge tone="warning">{t('beingChecked')}</StatusBadge>
              ) : null}
              {order.paymentMethodType === 'cod' ? (
                <StatusBadge tone="warning">{t('cod')}</StatusBadge>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">
              {t('placed')} <LocalTime iso={order.placedAt} locale={locale} />
            </p>
          </header>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1 rounded-xl border bg-card p-4 text-sm shadow-sm">
              <h2 className="font-semibold">{t('buyer')}</h2>
              {order.shippingAddress ? (
                <>
                  <p className="break-words">{order.shippingAddress.fullName}</p>
                  <p className="break-words">
                    {order.shippingAddress.line1}
                    {order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ''}
                  </p>
                  <p className="break-words">
                    {order.shippingAddress.city}, {order.shippingAddress.state}{' '}
                    {order.shippingAddress.postalCode}
                  </p>
                  {order.shippingAddress.phone ? (
                    <p>
                      <a
                        href={`tel:${order.shippingAddress.phone}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {order.shippingAddress.phone}
                      </a>
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground">{t('noAddress')}</p>
              )}
              <p className="break-words">
                {order.buyer.email ? (
                  <a
                    href={`mailto:${order.buyer.email}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {order.buyer.email}
                  </a>
                ) : (
                  t('accountGone')
                )}
              </p>
            </div>
            <dl className="space-y-1 rounded-xl border bg-card p-4 text-sm shadow-sm">
              <h2 className="font-semibold">{t('payment')}</h2>
              <Amount label={t('items')} value={money(order.itemsSubtotalMinor)} />
              {/* C4 deal rows sit above the tier rows (plan/34 BG13). */}
              {order.deals.map((deal) => (
                <Amount
                  key={deal.dealId}
                  label={`${deal.name} (${dealRewardText(deal)})`}
                  value={`-${money(deal.discountMinor)}`}
                />
              ))}
              {order.spendTiers.map((tier) => (
                <Amount
                  key={tier.tierId}
                  label={tier.name}
                  value={`-${money(tier.discountMinor)}`}
                />
              ))}
              {(() => {
                const tierTotal = order.spendTiers.reduce((s, t) => s + t.discountMinor, 0);
                const dealTotal = order.deals.reduce((s, d) => s + d.discountMinor, 0);
                // "Discount" stays code only (BG13).
                const codeDiscountMinor = Math.max(
                  0,
                  order.discountTotalMinor - tierTotal - dealTotal,
                );
                return codeDiscountMinor > 0 ? (
                  <Amount label={t('discount')} value={`-${money(codeDiscountMinor)}`} />
                ) : null;
              })()}
              <Amount label={t('shipping')} value={money(order.shippingTotalMinor)} />
              {order.shippingDiscountTotalMinor > 0 ? (
                <Amount
                  label={t('shippingDiscount')}
                  value={`-${money(order.shippingDiscountTotalMinor)}`}
                />
              ) : null}
              <Amount label={t('tax')} value={money(order.taxTotalMinor)} />
              <Amount label={t('total')} value={money(order.grandTotalMinor)} strong />
              <p className="pt-1 text-muted-foreground">
                {t(order.paymentMethodType === 'cod' ? 'paidCod' : 'paidCard')}
              </p>
            </dl>
          </div>

          <h2 className="pt-2 text-lg font-semibold">
            {t('parcels', { count: order.parcels.length })}
          </h2>
          <ul className="space-y-3">
            {order.parcels.map((p) => (
              <ParcelCard
                key={p.id}
                orderId={order.id}
                parcel={p}
                locale={locale}
                money={money}
                disabled={busy || retryingId !== null || !online}
                retryingId={retryingId}
                onAction={(action, box) => open({ action, parcel: p, box })}
                onRetryRefund={(box) => void refundAgain(box)}
                canManageShipping={canManageShipping}
                onReload={() => void load(true)}
              />
            ))}
          </ul>

          <h2 className="pt-2 text-lg font-semibold">{t('history')}</h2>
          <ol className="space-y-2 rounded-xl border bg-card p-4 text-sm shadow-sm">
            {order.events.map((e) => (
              <EventRow key={e.id} event={e} order={order} locale={locale} />
            ))}
          </ol>
        </>
      )}

      <ParcelActionDialog
        target={acting}
        isCard={order?.paymentMethodType === 'card'}
        busy={busy}
        online={online}
        errorKey={dialogError}
        onSubmit={(reason, note) => void act(reason, note)}
        onClose={() => setActing(null)}
      />
    </section>
  );
}

function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${strong ? 'font-semibold' : ''}`}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** The bank only asks; Stripe has taken nothing (plan/44). */
function isBankInquiry(p: AdminOrderParcel): boolean {
  return p.chargeback?.status.startsWith('warning_') ?? false;
}

function ParcelCard({
  orderId,
  parcel: p,
  locale,
  money,
  disabled,
  retryingId,
  onAction,
  onRetryRefund,
  canManageShipping,
  onReload,
}: {
  orderId: string;
  parcel: AdminOrderParcel;
  locale: string;
  money: (minor: number) => string;
  disabled: boolean;
  retryingId: string | null;
  onAction: (action: ParcelAction, box: AdminOrderBox | null) => void;
  onRetryRefund: (box: AdminOrderBox) => void;
  canManageShipping: boolean;
  onReload: () => void;
}) {
  const t = useTranslations('orders');
  const reasonText = (r: string): string =>
    t.has(`cancel.reasons.${r}`) ? t(`cancel.reasons.${r}`) : t('otherReason');
  const several = p.boxes.length > 1;
  // With several boxes each one is sent back by itself.
  const canSendBack = p.canSendBack && !several;
  const CHARGEBACK_REASONS = new Set([
    'fraudulent',
    'product_not_received',
    'duplicate',
    'subscription_canceled',
    'product_unacceptable',
    'credit_not_processed',
    'unrecognized',
    'general',
  ]);

  const chargebackReasonText = (reason: string) =>
    t(`chargeback.reasons.${CHARGEBACK_REASONS.has(reason) ? reason : 'other'}`);

  return (
    <li className="space-y-3 rounded-xl border bg-card p-4 text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words font-semibold">{p.sellerName}</span>
        <StatusBadge tone={PARCEL_TONE[p.status]}>{t(`parcelStatus.${p.status}`)}</StatusBadge>
        {p.replacementOfReturnNumber ? (
          <StatusBadge tone="neutral">
            {t('replacementOf', { returnNumber: p.replacementOfReturnNumber })}
          </StatusBadge>
        ) : null}
        {p.late ? <StatusBadge tone="danger">{t('late')}</StatusBadge> : null}
        {p.payment !== 'ok' &&
        (p.status === 'packed' || p.boxes.some((b) => b.status === 'packed')) ? (
          <StatusBadge tone={p.payment === 'checking' ? 'warning' : 'danger'}>
            {t(`payment_${p.payment}`)}
          </StatusBadge>
        ) : null}
        {several ? null : <FlagBadge box={p} />}
        <span className="ms-auto font-semibold tabular-nums">{money(p.totalMinor)}</span>
      </div>
      {p.chargeback ? (
        <div
          role="status"
          className={
            p.chargeback.closedAt
              ? 'rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground'
              : 'rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive'
          }
        >
          {p.chargeback.closedAt ? (
            t(p.chargeback.outcome === null ? 'chargeback.inquiryClosed' : 'chargeback.closed', {
              reason: chargebackReasonText(p.chargeback.reason),
              amount: money(p.chargeback.amountMinor),
              outcome:
                p.chargeback.outcome === 'won'
                  ? t('chargeback.outcomeWon')
                  : t('chargeback.outcomeLost'),
            })
          ) : p.chargeback.evidenceDueBy ? (
            <span>
              {t(isBankInquiry(p) ? 'chargeback.inquiryWithDue' : 'chargeback.openWithDue', {
                reason: chargebackReasonText(p.chargeback.reason),
                amount: money(p.chargeback.amountMinor),
                date: new Date(p.chargeback.evidenceDueBy).toLocaleDateString(locale),
              })}
            </span>
          ) : (
            t(isBankInquiry(p) ? 'chargeback.inquiryNoDue' : 'chargeback.openNoDue', {
              reason: chargebackReasonText(p.chargeback.reason),
              amount: money(p.chargeback.amountMinor),
            })
          )}
        </div>
      ) : null}
      <ul className="space-y-1">
        {p.lines.map((l) => (
          <li key={l.id} className="flex justify-between gap-2">
            <span className="break-words">
              {l.qty} × {l.title}
              {l.volumeBps > 0 ? (
                <span className="ms-2 text-xs text-success">
                  {t('volumePrice', { percent: Number((l.volumeBps / 100).toFixed(2)) })}
                </span>
              ) : null}
              {l.campaignEntryId && l.campaignName ? (
                <span className="block text-xs text-primary">
                  {t('campaignSplit', {
                    name: l.campaignName,
                    platform: money(l.campaignPlatformDiscountMinor),
                    seller: money(l.campaignSellerDiscountMinor),
                  })}
                </span>
              ) : null}
            </span>
            <span className="tabular-nums">{money(l.lineTotalMinor)}</span>
          </li>
        ))}
      </ul>
      <ParcelTaxBlock parcel={p} money={money} />
      <div className="space-y-1 text-muted-foreground">
        {p.shipBy ? (
          <p>
            {t('shipBy')} <LocalTime iso={p.shipBy} locale={locale} />
          </p>
        ) : null}
        {several ? null : <BoxFacts box={p} />}
        {!several && p.boxes[0] ? (
          <CarrierBox
            box={p.boxes[0]}
            shop={p.sellerName}
            canManage={canManageShipping}
            disabled={disabled}
            onSwitched={onReload}
          />
        ) : null}
        {p.commissionMinor !== null ? (
          <p>{t('commission', { amount: money(p.commissionMinor) })}</p>
        ) : null}
        {p.platformDiscountMinor + p.sellerDiscountMinor > 0 ? (
          <p>
            {t('parcelDiscount', {
              amount: money(p.platformDiscountMinor + p.sellerDiscountMinor),
            })}
          </p>
        ) : null}
        {p.platformShippingDiscountMinor + p.sellerShippingDiscountMinor > 0 ? (
          <p>
            {t('parcelShippingDiscount', {
              amount: money(p.platformShippingDiscountMinor + p.sellerShippingDiscountMinor),
            })}
          </p>
        ) : null}
        {p.cancelReason ? (
          <p className="break-words">
            {t('cancelledBy', {
              by: t(`actors.${p.cancelledBy ?? 'system'}`),
              reason: reasonText(p.cancelReason),
            })}
            {p.cancelNote ? ` · ${p.cancelNote}` : ''}
          </p>
        ) : null}
        {p.refund ? (
          <p>{t(`refund.${p.refund.status}`, { amount: money(p.refund.amountMinor) })}</p>
        ) : null}
      </div>
      {several ? (
        <ParcelBoxes
          boxes={p.boxes}
          shop={p.sellerName}
          locale={locale}
          money={money}
          disabled={disabled}
          retryingId={retryingId}
          onAction={onAction}
          onRetryRefund={onRetryRefund}
          canManageShipping={canManageShipping}
          onReload={onReload}
        />
      ) : null}
      <ParcelDocuments orderId={orderId} parcel={p} locale={locale} />
      {(p.returns?.length ?? 0) > 0 ? (
        <div className="rounded-lg border bg-muted/30 p-3 space-y-2 text-xs">
          <p className="font-semibold text-foreground">{t('returns.parcelTitle')}</p>
          {p.returns!.map((ret) => (
            <div
              key={ret.id}
              className="space-y-1 border-t border-border/60 pt-2 first:border-t-0 first:pt-0"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">{ret.returnNumber}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{ret.status}</span>
              </div>
              <ul className="space-y-0.5 text-muted-foreground">
                {ret.lines.map((l) => (
                  <li key={l.id}>
                    {l.title} × {l.qty} · {l.reason}
                    {l.photos.length > 0 ? ` (${l.photos.length} photos)` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
      {p.canCancel || canSendBack ? (
        <div className="flex flex-wrap gap-2">
          {p.canCancel ? (
            <Button
              variant="outline"
              onClick={() => onAction('cancel', null)}
              disabled={disabled}
              aria-label={t('cancel.named', { shop: p.sellerName })}
              className="min-h-11"
            >
              {t('cancel.open')}
            </Button>
          ) : null}
          {canSendBack ? (
            <Button
              variant="outline"
              onClick={() => onAction('sendBack', null)}
              disabled={disabled}
              aria-label={t('sendBack.named', { shop: p.sellerName })}
              className="min-h-11"
            >
              {t('sendBack.open')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function EventRow({
  event: e,
  order,
  locale,
}: {
  event: AdminOrderEvent;
  order: AdminOrderDetail;
  locale: string;
}) {
  const t = useTranslations('orders');
  const shop = order.parcels.find((p) => p.id === e.subOrderId)?.sellerName;
  const note = typeof e.payload['note'] === 'string' ? e.payload['note'] : null;
  const boxNo = boxNoOf(e.payload);

  return (
    <li className="break-words">
      <LocalTime iso={e.createdAt} locale={locale} /> ·{' '}
      <span className="font-medium">
        {t.has(`events.${e.type}`) ? t(`events.${e.type}`) : e.type}
      </span>
      {shop ? ` · ${shop}` : ''}
      {boxNo === null ? '' : ` · ${t('boxes.short', { no: boxNo })}`}
      {e.actorEmail ? ` · ${e.actorEmail}` : e.actorType ? ` · ${t(`actors.${e.actorType}`)}` : ''}
      {note ? (
        <span className="block text-muted-foreground">{t('eventNote', { note })}</span>
      ) : null}
    </li>
  );
}
