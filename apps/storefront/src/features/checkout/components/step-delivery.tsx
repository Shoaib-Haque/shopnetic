'use client';

import { useTranslations } from 'next-intl';
import { Check, Truck } from 'lucide-react';
import { formatMoney, type CheckoutSessionView } from '@shopnetic/contracts';
import { Button, ResponsiveImage } from '@shopnetic/ui';
import { AnimatedCollapse } from '@shopnetic/ui/motion';
import { DealBannerList, DealLineNote } from '@/features/cart/components/deal-banner';
import { VolumePriceNote } from '@/features/cart/components/volume-price-note';
import { DeliveryTime, isServed } from './delivery-time';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';

export interface StepDeliveryProps {
  session: CheckoutSessionView;
  locale: string;
  isOpen: boolean;
  isCompleted: boolean;
  onOpen: () => void;
  onContinue: () => void;
  isOffline?: boolean;
  /** Opens the address step, when Shopnetic does not deliver to the chosen one. */
  onChangeAddress: () => void;
}

export function StepDelivery({
  session,
  locale,
  isOpen,
  isCompleted,
  onOpen,
  onContinue,
  isOffline = false,
  onChangeAddress,
}: StepDeliveryProps) {
  const t = useTranslations('checkout.steps.delivery');
  const served = isServed(session);

  return (
    <section className="rounded-card bg-surface p-4 sm:p-6 shadow-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-caption font-bold ${
              isCompleted
                ? 'bg-success text-success-foreground'
                : isOpen
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground'
            }`}
          >
            {isCompleted ? <Check className="h-4 w-4" /> : '2'}
          </span>
          <h2 className="text-h3 text-foreground">{t('title')}</h2>
        </div>

        {isCompleted && !isOpen && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpen}
            className="text-primary hover:text-primary/90 font-medium h-11 min-h-[44px] min-w-[44px] px-3"
          >
            {t('change')}
          </Button>
        )}
      </div>

      {/* Completed summary line */}
      {!isOpen && isCompleted && (
        <div className="mt-2 text-body-sm text-muted-foreground pl-10 flex items-center gap-2">
          <Truck className="h-4 w-4 text-muted-foreground" />
          <span>
            {session.groups.length} {session.groups.length === 1 ? 'shipment' : 'shipments'} • Total
            shipping:{' '}
            {session.shippingTotalMinor === 0
              ? t('freeShipping')
              : formatMoney(session.shippingTotalMinor, session.currency, locale)}
          </span>
        </div>
      )}

      {/* Open step content */}
      <AnimatedCollapse open={isOpen} className="mt-4 pl-0 sm:pl-10">
        <div className="space-y-6">
          {!served && (
            <div
              role="alert"
              className="space-y-3 rounded-card border border-destructive/40 bg-destructive-muted p-4"
            >
              <p className="text-body-sm font-semibold text-destructive">{t('notServed')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onChangeAddress}
                className="h-11 min-h-[44px] px-4"
              >
                {t('changeAddress')}
              </Button>
            </div>
          )}
          {session.groups.map((group) => {
            const shipDisc = group.shippingDiscountMinor ?? 0;
            const netShipping = Math.max(0, group.shippingMinor - shipDisc);
            const isFree = netShipping === 0;
            const shipCouponCode =
              shipDisc > 0
                ? (session.appliedCoupons.find(
                    (c) =>
                      c.kind === 'free_shipping' &&
                      (c.ownerType === 'seller' ? c.sellerId === group.sellerId : true),
                  )?.code ?? null)
                : null;
            // plan/51 DG-T1: a seller can have a physical and a digital part. Deals show once per
            // seller, on the physical part when there is one.
            const digital = group.kind === 'digital';
            const showDeals =
              !digital ||
              !session.groups.some((g) => g.sellerId === group.sellerId && g.kind === 'physical');
            return (
              <div
                key={`${group.sellerId}:${group.kind}`}
                className="rounded-card border border-border bg-background p-4 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-border pb-3 gap-1">
                  <div>
                    <h3 className="text-body-sm font-bold text-foreground">
                      {t(digital ? 'digitalHeading' : 'sellerHeading', {
                        sellerName: group.sellerName,
                      })}
                    </h3>
                    <p className="text-caption text-muted-foreground">
                      <DeliveryTime group={group} locale={locale} />
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    {group.spendTierDiscountMinor > 0 && (
                      <div className="text-caption font-medium text-success">
                        -{formatMoney(group.spendTierDiscountMinor, session.currency, locale)}
                      </div>
                    )}
                    {/* Before the zone's "free from $X" and any free-shipping code (plan/50 SH-T9). */}
                    {group.fullShippingMinor > netShipping && (
                      <span className="mr-1.5 text-caption text-muted-foreground line-through">
                        {formatMoney(group.fullShippingMinor, session.currency, locale)}
                      </span>
                    )}
                    {digital ? (
                      <span className="text-body-sm font-semibold text-muted-foreground">
                        {t('noShipping')}
                      </span>
                    ) : group.delivers ? (
                      <span
                        className={`text-body-sm font-semibold ${isFree ? 'text-success' : 'text-foreground'}`}
                      >
                        {isFree
                          ? shipCouponCode
                            ? t('freeShippingWithCode', { code: shipCouponCode })
                            : t('freeShipping')
                          : t('shippingCost', {
                              cost: formatMoney(netShipping, session.currency, locale),
                            })}
                      </span>
                    ) : (
                      <span className="text-body-sm font-semibold text-destructive">
                        {t('notServedGroup')}
                      </span>
                    )}
                  </div>
                </div>

                {/* C4 deals on this parcel, then what is missing for the next set (BG13). */}
                {showDeals && (
                  <DealBannerList
                    applied={session.appliedDeals.filter((d) => d.sellerId === group.sellerId)}
                    nudges={session.dealNudges.filter((n) => n.sellerId === group.sellerId)}
                    locale={locale}
                    currency={session.currency}
                  />
                )}

                {/* Items in this shipment */}
                <div className="divide-y divide-border/60">
                  {group.lines.map((line) => {
                    const title = line.title;
                    return (
                      <div
                        key={line.id}
                        className="py-3 first:pt-0 last:pb-0 flex items-center gap-3"
                      >
                        <div
                          className={`${linePictureClass(line.department)} h-14 w-14 shrink-0 overflow-hidden rounded-control border border-border bg-surface-sunken`}
                        >
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={title}
                            className="h-full w-full object-contain"
                          />
                        </div>

                        <div className="flex-1 min-w-0">
                          <LineDepartment department={line.department} locale={locale} />
                          <p className="text-body-sm font-medium text-foreground line-clamp-1">
                            {title}
                          </p>
                          <p className="text-caption text-muted-foreground">
                            {t('qtyLabel', { qty: line.qty })} •{' '}
                            {line.campaignEntryId && line.campaignPriceMinor !== null ? (
                              <>
                                <span className="font-semibold text-foreground">
                                  {formatMoney(line.campaignPriceMinor, session.currency, locale)}
                                </span>
                                {line.unitPriceMinor > line.campaignPriceMinor ? (
                                  <span className="ml-1 line-through">
                                    {formatMoney(line.unitPriceMinor, session.currency, locale)}
                                  </span>
                                ) : null}{' '}
                                each
                              </>
                            ) : (
                              <>{formatMoney(line.unitPriceMinor, session.currency, locale)} each</>
                            )}
                          </p>
                          {line.campaignEntryId && line.campaignName ? (
                            <p className="text-caption font-medium text-primary">
                              {line.campaignName}
                            </p>
                          ) : null}
                          <VolumePriceNote
                            volumeBps={line.volumeBps}
                            listUnitPriceMinor={line.listUnitPriceMinor}
                            locale={locale}
                            currency={session.currency}
                          />
                        </div>

                        <div className="flex shrink-0 flex-col items-end text-right text-body-sm font-semibold text-foreground">
                          {formatMoney(
                            Math.max(
                              0,
                              (line.campaignEntryId && line.campaignPriceMinor !== null
                                ? line.campaignPriceMinor * line.qty
                                : line.lineTotalMinor) - line.dealDiscountMinor,
                            ),
                            session.currency,
                            locale,
                          )}
                          <DealLineNote
                            dealDiscountMinor={line.dealDiscountMinor}
                            lineTotalMinor={
                              line.campaignEntryId && line.campaignPriceMinor !== null
                                ? line.campaignPriceMinor * line.qty
                                : line.lineTotalMinor
                            }
                            locale={locale}
                            currency={session.currency}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="pt-2">
            <Button
              type="button"
              onClick={onContinue}
              disabled={isOffline || !served}
              className="h-11 min-h-[44px] px-6 font-semibold"
            >
              Continue to payment
            </Button>
          </div>
        </div>
      </AnimatedCollapse>
    </section>
  );
}
