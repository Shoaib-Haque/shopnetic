'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatMoney, type SellerOrderDetail, type SellerOrderEvent } from '@shopnetic/contracts';
import { SellerProductMedia } from '@/components/product-media';
import { ArrowLeft, MessageSquare } from 'lucide-react';
import { Button, Spinner, notify } from '@shopnetic/ui';
import { startSellerOrderThread } from '@/features/messaging/messaging-api';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import { LocalTime } from './local-time';
import { OrderButtons } from './order-buttons';
import { useDealRewardText } from '@/features/bogo-deals/seller-bogo-deals-view';
import { CancelOrderDialog, ParcelCodeDialog, ReceivedBackDialog } from './order-dialogs';
import { ParcelDocuments } from './parcel-documents';
import { OrderBadges, ParcelCode, PaymentCheckHint, PaymentFailed, ReturnReason } from './status';
import { LABEL_POLL_MS, isBoxRefunded, isLabelInProgress, isToBePacked, tabOfOrder } from './boxes';
import { fetchOrder } from './api';
import { GetLabelDialog, VoidLabelDialog } from './carrier-label';
import { OrderBoxes, SingleBoxLabel } from './order-boxes';
import { SplitBoxDialog } from './split-box-dialog';
import { useOrderActions } from './use-order-actions';

export function OrderDetailView({
  initialOrder,
  locale,
}: {
  initialOrder: SellerOrderDetail;
  locale: string;
}) {
  const t = useTranslations('orders');
  const router = useRouter();
  const [order, setOrder] = useState(initialOrder);
  const [messagingBuyer, setMessagingBuyer] = useState(false);
  const actions = useOrderActions(
    (_before, after) => setOrder(after),
    () => router.push(`/${locale}/orders`),
  );
  // Nothing is sold when the order was cancelled or came back.
  const earns =
    order.status !== 'cancelled' && order.status !== 'returning' && order.status !== 'returned';
  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const can = useSellerCan();
  const dealRewardText = useDealRewardText(locale);

  // plan/50 SH-T40: while the bank or the carrier has not answered, the page asks again by itself.
  const inProgress = order.boxes.some(isLabelInProgress);
  useEffect(() => {
    if (!inProgress) return;
    let alive = true;
    const timer = window.setInterval(() => {
      fetchOrder(order.id)
        .then((fresh) => {
          if (alive) setOrder(fresh);
        })
        .catch(() => undefined); // the next tick tries again
    }, LABEL_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [inProgress, order.id]);

  return (
    <div className="space-y-6">
      <Link
        href={`/${locale}/orders?tab=${tabOfOrder(order)}`}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        {t('backToOrders')}
      </Link>

      <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="font-mono text-xl font-bold sm:text-2xl">{order.orderNumber}</h1>
          <OrderBadges order={order} />
          {order.replacementOfReturnNumber ? (
            <p className="text-sm text-muted-foreground">{t('replacementHint')}</p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {t('forBuyer', { name: order.buyerName, city: order.buyerCity })}
            {order.shipBy && isToBePacked(order) ? (
              <>
                {' · '}
                <span className={order.late ? 'font-medium text-destructive' : undefined}>
                  {t('shipBy')} <LocalTime iso={order.shipBy} locale={locale} />
                </span>
              </>
            ) : null}
          </p>
          <ParcelCode order={order} locale={locale} />
          <PaymentFailed order={order} />
          <PaymentCheckHint order={order} />
          <ReturnReason order={order} />
          <SingleBoxLabel order={order} actions={actions} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can('seller:messages:reply') ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={messagingBuyer}
              onClick={() => {
                if (messagingBuyer) return;
                setMessagingBuyer(true);
                void startSellerOrderThread(order.id)
                  .then((thread) => {
                    router.push(`/${locale}/messages?threadId=${encodeURIComponent(thread.id)}`);
                  })
                  .catch(() => {
                    notify.error(t('messageBuyerError'));
                    setMessagingBuyer(false);
                  });
              }}
            >
              {messagingBuyer ? (
                <Spinner className="mr-1.5 h-4 w-4" />
              ) : (
                <MessageSquare className="mr-1.5 h-4 w-4" aria-hidden />
              )}
              {t('messageBuyer')}
            </Button>
          ) : null}
          <OrderButtons order={order} actions={actions} boxesBelow />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2" aria-label={t('itemsTitle')}>
          <h2 className="text-lg font-semibold">{t('itemsTitle')}</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {order.lines.map((line) => (
              <li key={line.id} className="flex items-center gap-4 p-4">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md bg-muted">
                  {line.mediaKey ? (
                    <SellerProductMedia
                      fileKey={line.mediaKey}
                      alt={line.title}
                      sizes="56px"
                      className="h-14 w-14 object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{line.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('lineQty', { qty: line.qty, price: money(line.unitPriceMinor) })}
                  </p>
                  {line.volumeBps > 0 ? (
                    <p className="text-xs text-success">
                      {t('lineVolumePrice', { percent: Number((line.volumeBps / 100).toFixed(2)) })}
                    </p>
                  ) : null}
                  {line.dealDiscountMinor > 0 ? (
                    <p className="text-xs text-success">
                      {t('lineDealSaving', { amount: money(line.dealDiscountMinor) })}
                    </p>
                  ) : null}
                  {line.campaignEntryId && line.campaignName ? (
                    <p className="text-xs text-primary">
                      {t('lineCampaign', {
                        name: line.campaignName,
                        platform: money(line.campaignPlatformDiscountMinor),
                        seller: money(line.campaignSellerDiscountMinor),
                      })}
                    </p>
                  ) : null}
                </div>
                <span className="text-sm font-medium tabular-nums">
                  {money(line.lineTotalMinor)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="space-y-1 rounded-xl border bg-card p-4 text-sm">
            <Amount label={t('itemsTotal')} value={money(order.itemsSubtotalMinor)} />
            {order.sellerDiscountMinor > 0 ? (
              <>
                <Amount label={t('sellerDiscount')} value={money(-order.sellerDiscountMinor)} />
                {order.deals
                  .filter((d) => d.ownerType === 'seller')
                  .map((d) => (
                    <div
                      key={d.dealId}
                      className="flex items-baseline justify-between gap-4 pl-4 text-xs text-muted-foreground"
                    >
                      <dt>{t('sellerDeal', { name: d.name, reward: dealRewardText(d) })}</dt>
                      <dd className="tabular-nums">{money(-d.discountMinor)}</dd>
                    </div>
                  ))}
                {order.spendTiers
                  .filter((st) => st.ownerType === 'seller')
                  .map((st) => (
                    <div
                      key={st.tierId}
                      className="flex items-baseline justify-between gap-4 pl-4 text-xs text-muted-foreground"
                    >
                      <dt>{t('sellerSpendTier', { name: st.name })}</dt>
                      <dd className="tabular-nums">{money(-st.discountMinor)}</dd>
                    </div>
                  ))}
              </>
            ) : null}
            {order.sellerShippingDiscountMinor > 0 ? (
              <Amount
                label={t('sellerShippingDiscount')}
                value={money(-order.sellerShippingDiscountMinor)}
              />
            ) : null}
            {order.commissionMinor !== null && earns ? (
              <>
                <Amount label={t('commission')} value={money(-order.commissionMinor)} />
                <Amount
                  label={t('youEarn')}
                  value={money(
                    order.itemsSubtotalMinor -
                      order.sellerDiscountMinor -
                      order.sellerShippingDiscountMinor -
                      order.commissionMinor,
                  )}
                  strong
                />
              </>
            ) : null}
          </dl>
          {earns && order.boxes.some((b) => isBoxRefunded(order, b)) ? (
            <p className="text-xs text-muted-foreground">{t('boxes.earnHint')}</p>
          ) : null}
          {order.platformDiscountMinor > 0
            ? (() => {
                const platformTiers = order.spendTiers.filter((st) => st.ownerType === 'platform');
                // Platform deals are paid by Shopnetic too: named in the same note (BG13).
                const platformDeals = order.deals.filter((d) => d.ownerType === 'platform');
                if (platformTiers.length > 0 || platformDeals.length > 0) {
                  const tiersText = [
                    ...platformDeals.map(
                      (d) => `${money(d.discountMinor)} ${d.name} (${dealRewardText(d)})`,
                    ),
                    ...platformTiers.map((st) => `${money(st.discountMinor)} ${st.name}`),
                  ].join(', ');
                  return (
                    <p className="text-xs text-muted-foreground">
                      {t('platformDiscountWithTiersNote', {
                        amount: money(order.platformDiscountMinor),
                        tiers: tiersText,
                      })}
                    </p>
                  );
                }
                return (
                  <p className="text-xs text-muted-foreground">
                    {t('platformDiscountNote', { amount: money(order.platformDiscountMinor) })}
                  </p>
                );
              })()
            : null}
          {order.platformShippingDiscountMinor > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t('platformShippingDiscountNote', {
                amount: money(order.platformShippingDiscountMinor),
              })}
            </p>
          ) : null}

          <OrderBoxes order={order} actions={actions} locale={locale} />
          <ParcelDocuments order={order} locale={locale} />
        </section>

        {(order.returns?.length ?? 0) > 0 ? (
          <section className="space-y-3" aria-label={t('returnsTitle')}>
            <h2 className="text-lg font-semibold">{t('returnsTitle')}</h2>
            <div className="space-y-3">
              {order.returns!.map((ret) => (
                <div key={ret.id} className="rounded-xl border bg-card p-4 space-y-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{ret.returnNumber}</span>
                    <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium">
                      {ret.status}
                    </span>
                  </div>
                  <ul className="space-y-1 text-xs text-muted-foreground">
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
          </section>
        ) : null}

        <section className="space-y-3" aria-label={t('timelineTitle')}>
          <h2 className="text-lg font-semibold">{t('timelineTitle')}</h2>
          <ol className="space-y-3 rounded-xl border bg-card p-4">
            {order.events.map((event) => (
              <TimelineRow key={event.id} event={event} locale={locale} />
            ))}
          </ol>
          {order.cancelReason ? (
            <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm">
              <p className="font-medium">{t(`reason.${order.cancelReason}`)}</p>
              {order.cancelNote ? (
                <p className="mt-1 break-words text-muted-foreground">{order.cancelNote}</p>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <ReceivedBackDialog
        target={actions.receiving}
        busy={actions.busyId !== null}
        onClose={() => actions.askReceived(null)}
        onReceived={actions.receive}
      />
      <CancelOrderDialog
        target={actions.cancelling}
        busy={actions.busyId !== null}
        onClose={() => actions.askCancel(null)}
        onCancelOrder={actions.cancel}
      />
      <SplitBoxDialog
        target={actions.splitting}
        busy={actions.busyId !== null}
        onClose={() => actions.askSplit(null)}
        onSplit={actions.split}
      />
      <ParcelCodeDialog packed={actions.packed} locale={locale} onClose={actions.closePacked} />
      <GetLabelDialog
        target={actions.labelling}
        busy={actions.busyId !== null}
        error={actions.labelError}
        locale={locale}
        onClose={() => actions.askLabel(null)}
        onSubmit={actions.getLabel}
      />
      <VoidLabelDialog
        target={actions.voiding}
        busy={actions.busyId !== null}
        onClose={() => actions.askVoid(null)}
        onVoid={actions.voidLabel}
      />
    </div>
  );
}

function Amount({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'font-semibold' : ''}`}>
      <dt className={strong ? undefined : 'text-muted-foreground'}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function TimelineRow({ event, locale }: { event: SellerOrderEvent; locale: string }) {
  const t = useTranslations('orders');
  return (
    <li className="flex items-baseline justify-between gap-3 text-sm">
      <span>
        {t(`timeline.${event.type}`)}
        {event.boxNo === null ? null : ` · ${t('boxes.short', { no: event.boxNo })}`}
        {event.actorType && event.type !== 'placed' ? (
          <span className="text-muted-foreground"> · {t(`actor.${event.actorType}`)}</span>
        ) : null}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        <LocalTime iso={event.createdAt} locale={locale} />
      </span>
    </li>
  );
}
