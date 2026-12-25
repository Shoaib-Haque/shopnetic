'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type CheckoutSessionView } from '@shopnetic/contracts';
import { Button, ResponsiveImage } from '@shopnetic/ui';
import { MotionButton, AnimatedCollapse, CountdownRing } from '@shopnetic/ui/motion';
import { DeliveryTime } from './delivery-time';
import { linePictureClass } from '@/features/redesign/aisle-palette';
import { LineDepartment } from '@/features/redesign/components/line-department';

export interface StepReviewPlaceProps {
  session: CheckoutSessionView;
  locale: string;
  isCod: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onPlaceOrder: () => void;
  isPlacing: boolean;
  holdRemainingSeconds: number | null;
  holdExpired: boolean;
  isHoldLive: boolean;
  canPlace: boolean;
  isOffline: boolean;
  onRehold: () => void;
  isHolding: boolean;
  holdFailed?: boolean;
  stockUnavailableMap?: Record<string, number>;
  isStockUnavailable?: boolean;
}

/**
 * The "Discount" row of one parcel: codes, tiers and deals. Campaign discounts are
 * already in the line prices above it (CM-T21) and points have their own row (LP7).
 */
export function parcelDiscountMinor(group: CheckoutSessionView['groups'][number]): number {
  const campaign = group.lines.reduce(
    (sum, l) => sum + l.campaignPlatformPartMinor + l.campaignSellerPartMinor,
    0,
  );
  return Math.max(0, group.discountMinor - group.pointsDiscountMinor - campaign);
}

export function StepReviewPlace({
  session,
  locale,
  isCod,
  isOpen,
  onOpen,
  onPlaceOrder,
  isPlacing,
  holdRemainingSeconds,
  holdExpired,
  isHoldLive,
  canPlace,
  isOffline,
  onRehold,
  isHolding,
  holdFailed = false,
  stockUnavailableMap,
  isStockUnavailable = false,
}: StepReviewPlaceProps) {
  const t = useTranslations('checkout.steps.review');
  // No delivery step when every item is digital (plan/51 DG-T35).
  const stepNumber = session.needsDelivery ? 4 : 3;
  const tSummary = useTranslations('checkout.summary');
  const tErrors = useTranslations('checkout.errors');

  const hasStockUnavailable = Boolean(
    isStockUnavailable || (stockUnavailableMap && Object.keys(stockUnavailableMap).length > 0),
  );

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const showCountdown =
    isHoldLive &&
    holdRemainingSeconds !== null &&
    holdRemainingSeconds > 0 &&
    holdRemainingSeconds <= 300;

  return (
    <section className="rounded-card bg-surface p-4 sm:p-6 shadow-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-caption font-bold ${
              isOpen ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
            }`}
          >
            {stepNumber}
          </span>
          <h2 className="text-h3 text-foreground">{t('title', { n: stepNumber })}</h2>
        </div>

        {!isOpen && canPlace && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpen}
            className="text-primary hover:text-primary/90 font-medium h-11 min-h-[44px] min-w-[44px] px-3"
          >
            Review
          </Button>
        )}
      </div>

      <AnimatedCollapse open={isOpen} className="mt-4 pl-0 sm:pl-10">
        <div className="space-y-6">
          {/* Stock Hold Countdown Indicator (shown in last 5 minutes) */}
          {showCountdown && (
            <div className="flex items-center gap-3 rounded-card border border-warning/40 bg-warning-muted p-3 text-caption text-warning-foreground">
              <CountdownRing remainingSeconds={holdRemainingSeconds} totalSeconds={300} size={28} />
              <div>
                <p className="font-semibold text-warning">
                  {t('holdCountdown', { time: formatCountdown(holdRemainingSeconds) })}
                </p>
              </div>
            </div>
          )}

          {/* Hold Expired Warning */}
          {!hasStockUnavailable && holdExpired && (
            <div className="rounded-card border border-destructive/40 bg-destructive-muted p-4 text-caption space-y-3">
              <p className="font-semibold text-destructive">{t('holdExpired')}</p>
              <MotionButton
                type="button"
                size="sm"
                variant="outline"
                loading={isHolding}
                onClick={onRehold}
                className="text-caption h-11 min-h-[44px] px-4"
              >
                {t('holdAgain')}
              </MotionButton>
            </div>
          )}

          {/* Hold Failed Warning (M3) */}
          {holdFailed && (
            <div className="rounded-card border border-destructive/40 bg-destructive-muted p-4 text-caption space-y-3">
              <p className="font-semibold text-destructive">{tErrors('hold')}</p>
              <MotionButton
                type="button"
                size="sm"
                variant="outline"
                loading={isHolding}
                onClick={onRehold}
                className="text-caption h-11 min-h-[44px] px-4"
              >
                Try again
              </MotionButton>
            </div>
          )}

          {/* Shipment groups */}
          <div className="space-y-4">
            {session.groups.map((group) => (
              <div
                key={`${group.sellerId}:${group.kind}`}
                className="rounded-card border border-border bg-background p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-border pb-2 text-caption">
                  <span className="font-bold text-foreground">{group.sellerName}</span>
                  <span className="text-muted-foreground">
                    <DeliveryTime group={group} locale={locale} isCod={isCod} />
                  </span>
                </div>

                <div className="divide-y divide-border/60">
                  {group.lines.map((line) => {
                    const title = line.title;
                    const unavailable = stockUnavailableMap?.[line.offerId];
                    return (
                      <div
                        key={line.id}
                        className="py-2.5 first:pt-0 last:pb-0 flex items-center gap-3"
                      >
                        <div
                          className={`${linePictureClass(line.department)} h-12 w-12 shrink-0 overflow-hidden rounded border border-border bg-surface-sunken`}
                        >
                          <ResponsiveImage
                            fileKey={line.mediaKey}
                            alt={title}
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <LineDepartment department={line.department} locale={locale} />
                          <p className="text-caption font-medium text-foreground line-clamp-1">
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
                                ) : null}
                              </>
                            ) : (
                              formatMoney(line.unitPriceMinor, session.currency, locale)
                            )}
                          </p>
                          {line.campaignEntryId && line.campaignName ? (
                            <p className="text-caption font-medium text-primary">
                              {line.campaignName}
                            </p>
                          ) : null}
                          {unavailable !== undefined && (
                            <p className="text-caption font-semibold text-destructive mt-0.5">
                              {t('stockUnavailableLine', { available: unavailable })}
                            </p>
                          )}
                        </div>
                        <div className="text-right text-caption font-semibold text-foreground shrink-0">
                          {formatMoney(
                            line.campaignEntryId && line.campaignPriceMinor !== null
                              ? line.campaignPriceMinor * line.qty
                              : line.lineTotalMinor,
                            session.currency,
                            locale,
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Campaign discounts are in the line prices; points have their own row. */}
                {parcelDiscountMinor(group) > 0 && (
                  <div className="flex items-center justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                    <span>{tSummary('parcelDiscount')}</span>
                    <span>
                      -{formatMoney(parcelDiscountMinor(group), session.currency, locale)}
                    </span>
                  </div>
                )}
                {group.pointsDiscountMinor > 0 && (
                  <div className="flex items-center justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                    <span>{tSummary('parcelPoints')}</span>
                    <span>-{formatMoney(group.pointsDiscountMinor, session.currency, locale)}</span>
                  </div>
                )}
                {group.shippingDiscountMinor > 0 && (
                  <div className="flex items-center justify-between border-t border-border/60 pt-2 text-caption font-medium text-success">
                    <span>{tSummary('parcelShippingDiscount')}</span>
                    <span>
                      -{formatMoney(group.shippingDiscountMinor, session.currency, locale)}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {isCod && (
            <p className="rounded-card border border-border bg-background p-3 text-caption text-foreground">
              <span className="font-semibold">{t('payLabel')}</span>{' '}
              {t('payCod', { count: session.groups.length })}
            </p>
          )}

          {/* Mobile-only Place Order CTA (desktop uses sidebar) */}
          <div className="block lg:hidden space-y-3 pt-2">
            <MotionButton
              type="button"
              onClick={onPlaceOrder}
              disabled={!canPlace || isPlacing || holdExpired || holdFailed || isOffline}
              loading={isPlacing}
              className="w-full h-12 font-semibold text-body shadow-1"
            >
              {isPlacing ? t('placing') : t('placeOrder')}
            </MotionButton>

            {isOffline && (
              <p className="text-caption text-center text-destructive">{tErrors('offline')}</p>
            )}

            <p className="text-caption text-center text-muted-foreground leading-tight">
              {t('termsNotice')}
            </p>
          </div>
        </div>
      </AnimatedCollapse>
    </section>
  );
}
