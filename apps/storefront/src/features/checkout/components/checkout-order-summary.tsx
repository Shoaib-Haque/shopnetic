'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { formatMoney, type CheckoutSessionView } from '@shopnetic/contracts';
import { Button, Input } from '@shopnetic/ui';
import { MotionButton, CountdownRing, NumberRoll } from '@shopnetic/ui/motion';
import { SpendTierBannerList } from '@/features/cart/components/spend-tier-nudge';
import { DealBannerList, useDealRewardText } from '@/features/cart/components/deal-banner';
import { CheckoutPoints } from './checkout-points';
import { CheckoutWallet } from './checkout-wallet';
import { isServed } from './delivery-time';

export type CheckoutStep = 'shipping' | 'delivery' | 'payment' | 'review';

export interface CheckoutOrderSummaryProps {
  session: CheckoutSessionView;
  locale: string;
  activeStep?: CheckoutStep;
  canContinueStep?: boolean;
  onContinueStep?: () => void;
  isPlacing: boolean;
  holdRemainingSeconds: number | null;
  holdExpired: boolean;
  isHoldLive: boolean;
  canPlace: boolean;
  isOffline: boolean;
  onPlaceOrder: () => void;
  onRehold: () => void;
  isHolding: boolean;
  holdFailed?: boolean;
  isStockUnavailable?: boolean;
  onApplyCoupon?: (code: string) => Promise<boolean>;
  onRemoveCoupon?: (code: string) => Promise<void>;
  couponBusy?: boolean;
  couponError?: string | null;
  onSetPoints?: (points: number) => Promise<boolean>;
  pointsBusy?: boolean;
  pointsError?: string | null;
  /** plan/47 RT4: "Use wallet balance". */
  onSetWallet?: (use: boolean) => Promise<void>;
  walletBusy?: boolean;
  walletError?: string | null;
  /** plan/33 TX-T10: asks for the session again after a failed tax calculation. */
  onRetryTax?: () => void;
  isRetryingTax?: boolean;
}

export function CheckoutOrderSummary({
  session,
  locale,
  activeStep = 'review',
  canContinueStep = true,
  onContinueStep,
  isPlacing,
  holdRemainingSeconds,
  holdExpired,
  isHoldLive,
  canPlace,
  isOffline,
  onPlaceOrder,
  onRehold,
  isHolding,
  holdFailed = false,
  isStockUnavailable = false,
  onApplyCoupon,
  onRemoveCoupon,
  couponBusy = false,
  couponError = null,
  onSetPoints,
  pointsBusy = false,
  pointsError = null,
  onSetWallet,
  walletBusy = false,
  walletError = null,
  onRetryTax,
  isRetryingTax = false,
}: CheckoutOrderSummaryProps) {
  const t = useTranslations('checkout.summary');
  const dealRewardText = useDealRewardText(locale);
  const tReview = useTranslations('checkout.steps.review');
  const tPayment = useTranslations('checkout.steps.payment');
  const tErrors = useTranslations('checkout.errors');
  const campaignTotal = session.lines.reduce(
    (sum, l) => sum + l.campaignPlatformPartMinor + l.campaignSellerPartMinor,
    0,
  );
  const [promoCode, setPromoCode] = useState('');

  const handlePromoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = promoCode.trim();
    if (!trimmed || !onApplyCoupon || couponBusy || isOffline) return;
    const ok = await onApplyCoupon(trimmed);
    if (ok) setPromoCode('');
  };

  // Format remaining seconds mm:ss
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

  const totalUnits = session.lines.reduce((sum, line) => sum + line.qty, 0);

  return (
    <div className="aisle-bill rounded-card bg-surface p-5 sm:p-6 shadow-1 space-y-5 sticky top-20">
      <h2 className="text-h3 text-foreground border-b border-border pb-3">{t('heading')}</h2>

      {/* Stock Hold Countdown Indicator (shown in last 5 minutes) */}
      {showCountdown && (
        <div className="flex items-center gap-3 rounded-card border border-warning/40 bg-warning-muted p-3 text-caption text-warning-foreground animate-pulse">
          <CountdownRing remainingSeconds={holdRemainingSeconds} totalSeconds={300} size={28} />
          <div>
            <p className="font-semibold text-warning">
              {tReview('holdCountdown', { time: formatCountdown(holdRemainingSeconds) })}
            </p>
          </div>
        </div>
      )}

      {/* Hold Expired Warning (only on review step when a hold was previously active) */}
      {activeStep === 'review' && !isStockUnavailable && holdExpired && (
        <div className="rounded-card border border-destructive/40 bg-destructive-muted p-3 text-caption space-y-2">
          <p className="font-semibold text-destructive">{tReview('holdExpired')}</p>
          <MotionButton
            type="button"
            size="sm"
            variant="outline"
            loading={isHolding}
            onClick={onRehold}
            className="w-full text-caption h-11 min-h-[44px]"
          >
            {tReview('holdAgain')}
          </MotionButton>
        </div>
      )}

      {/* Hold Failed Warning (M3) */}
      {activeStep === 'review' && holdFailed && (
        <div className="rounded-card border border-destructive/40 bg-destructive-muted p-3 text-caption space-y-2">
          <p className="font-semibold text-destructive">{tErrors('hold')}</p>
          <MotionButton
            type="button"
            size="sm"
            variant="outline"
            loading={isHolding}
            onClick={onRehold}
            className="w-full text-caption h-11 min-h-[44px]"
          >
            Try again
          </MotionButton>
        </div>
      )}

      {/* Promo Code Input & Applied Chips */}
      {onApplyCoupon && (
        <div className="space-y-2 border-b border-border pb-4">
          <form onSubmit={(e) => void handlePromoSubmit(e)} className="flex gap-2">
            <label htmlFor="checkout-promo-input" className="sr-only">
              {t('promoLabel')}
            </label>
            <Input
              id="checkout-promo-input"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder={t('promoPlaceholder')}
              disabled={couponBusy || isOffline}
              className="h-11 min-h-[44px] flex-1 uppercase"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={couponBusy || isOffline || !promoCode.trim()}
              loading={couponBusy}
              className="h-11 min-h-[44px] shrink-0 px-4"
            >
              {couponBusy ? t('promoApplying') : t('promoApply')}
            </Button>
          </form>

          {couponError && (
            <p role="alert" className="text-caption font-medium text-destructive">
              {couponError}
            </p>
          )}

          {session.appliedCoupons.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {session.appliedCoupons.map((c) => (
                <span
                  key={c.couponId}
                  className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success-muted px-3 py-1 text-caption font-semibold text-success"
                >
                  <span>
                    {c.discountMinor > 0
                      ? `${c.code} -${formatMoney(c.discountMinor, session.currency, locale)}`
                      : c.kind === 'free_shipping'
                        ? `${c.code} (${t('free')})`
                        : c.code}
                  </span>
                  {onRemoveCoupon && (
                    <button
                      type="button"
                      disabled={couponBusy || isOffline}
                      aria-label={t('promoRemove', { code: c.code })}
                      onClick={() => void onRemoveCoupon(c.code)}
                      className="-my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full hover:bg-success/20 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Use points (plan/34 LP4), under the promo code */}
      {onSetPoints && session.points && (
        <CheckoutPoints
          points={session.points}
          currency={session.currency}
          locale={locale}
          busy={pointsBusy}
          isOffline={isOffline}
          error={pointsError}
          onSetPoints={onSetPoints}
        />
      )}

      {/* Use wallet balance (plan/47 RT4), after points */}
      {onSetWallet && session.wallet && (
        <CheckoutWallet
          wallet={session.wallet}
          currency={session.currency}
          locale={locale}
          busy={walletBusy}
          isOffline={isOffline}
          error={walletError}
          onSetWallet={onSetWallet}
        />
      )}

      {/* Totals Table */}
      <div className="space-y-2.5 text-body-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t('items', { count: totalUnits })}</span>
          <span className="font-medium text-foreground">
            {formatMoney(session.itemsSubtotalMinor, session.currency, locale)}
          </span>
        </div>

        {/* One row per applied deal, above the tier rows (BG13). */}
        {session.appliedDeals.map((deal) => (
          <div
            key={deal.dealId}
            className="flex items-center justify-between gap-2 text-caption sm:text-body-sm"
          >
            <span className="text-muted-foreground">{dealRewardText(deal)}</span>
            <span className="font-medium text-success">
              -{formatMoney(deal.discountMinor, session.currency, locale)}
            </span>
          </div>
        ))}

        {campaignTotal > 0 && (
          <div className="flex items-center justify-between text-caption sm:text-body-sm">
            <span className="text-muted-foreground">{t('campaignDiscount')}</span>
            <span className="font-medium text-success">
              -{formatMoney(campaignTotal, session.currency, locale)}
            </span>
          </div>
        )}

        {session.appliedSpendTiers.map((tier) => (
          <div
            key={tier.tierId}
            className="flex items-center justify-between text-caption sm:text-body-sm"
          >
            <span className="text-muted-foreground">
              {t('spendTierLine', {
                threshold: formatMoney(tier.thresholdMinor, session.currency, locale),
                save: formatMoney(tier.saveMinor, session.currency, locale),
              })}
            </span>
            <span className="font-medium text-success">
              -{formatMoney(tier.discountMinor, session.currency, locale)}
            </span>
          </div>
        ))}

        {(() => {
          const tierTotal = session.appliedSpendTiers.reduce((s, x) => s + x.discountMinor, 0);
          const dealTotal = session.appliedDeals.reduce((s, x) => s + x.discountMinor, 0);
          // "Discounts" is code only: the others have their own rows (C3 M2, BG13, CM-T21).
          const codeDiscountMinor = Math.max(
            0,
            session.discountTotalMinor -
              campaignTotal -
              tierTotal -
              dealTotal -
              session.pointsDiscountMinor,
          );
          return codeDiscountMinor > 0 ? (
            <div className="flex items-center justify-between text-caption sm:text-body-sm">
              <span className="text-muted-foreground">{t('discounts')}</span>
              <span className="font-medium text-success">
                -{formatMoney(codeDiscountMinor, session.currency, locale)}
              </span>
            </div>
          ) : null;
        })()}

        {session.pointsDiscountMinor > 0 && (
          <div className="flex items-center justify-between text-caption sm:text-body-sm">
            <span className="text-muted-foreground">{t('points')}</span>
            <span className="font-medium text-success">
              -{formatMoney(session.pointsDiscountMinor, session.currency, locale)}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-caption sm:text-body-sm">
          <span className="text-muted-foreground">{t('shipping')}</span>
          <span className="text-right font-medium text-foreground">
            {!session.needsDelivery
              ? t('noShipping')
              : session.taxStatus === 'no_address'
                ? t('shippingAfterAddress')
                : !isServed(session)
                  ? t('shippingNotServed')
                  : session.shippingTotalMinor === 0
                    ? t('free')
                    : formatMoney(session.shippingTotalMinor, session.currency, locale)}
          </span>
        </div>

        {session.shippingDiscountTotalMinor > 0 && (
          <div className="flex items-center justify-between text-caption sm:text-body-sm">
            <span className="text-muted-foreground">{t('shippingDiscount')}</span>
            <span className="font-medium text-success">
              -{formatMoney(session.shippingDiscountTotalMinor, session.currency, locale)}
            </span>
          </div>
        )}

        <div
          className="flex items-start justify-between gap-3 text-caption sm:text-body-sm"
          data-testid="checkout-tax-line"
        >
          <span className="shrink-0 text-muted-foreground">{t('tax')}</span>
          {session.taxStatus === 'ok' ? (
            <span className="text-right">
              <span className="font-medium text-foreground">
                {formatMoney(session.taxTotalMinor, session.currency, locale)}
              </span>
              {session.taxExempt && (
                <span className="block text-caption text-muted-foreground" data-testid="tax-exempt">
                  {session.taxExempt.until
                    ? t('taxExemptUntil', {
                        date: new Intl.DateTimeFormat(locale, {
                          dateStyle: 'medium',
                          timeZone: 'UTC',
                        }).format(new Date(`${session.taxExempt.until}T00:00:00Z`)),
                      })
                    : t('taxExempt')}
                </span>
              )}
            </span>
          ) : session.taxStatus === 'no_address' ? (
            <span className="text-right text-muted-foreground">{t('taxAfterAddress')}</span>
          ) : (
            <span className="text-right" role="alert">
              <span className="block text-destructive">
                {session.taxStatus === 'address_invalid'
                  ? t('taxAddressInvalid')
                  : t('taxUnavailable')}
              </span>
              {session.taxStatus === 'unavailable' && onRetryTax && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-1"
                  onClick={onRetryTax}
                  disabled={isRetryingTax}
                  loading={isRetryingTax}
                >
                  {isRetryingTax ? t('taxRetrying') : t('taxRetry')}
                </Button>
              )}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border pt-3">
          <span className="text-body font-semibold text-foreground">{t('total')}</span>
          {/* Rolls when shipping/tax change the total (plan/40 sections 4.5, 5.6). */}
          <NumberRoll
            value={session.grandTotalMinor}
            format={(n) => formatMoney(n, session.currency, locale)}
            className="text-h3 text-foreground"
          />
        </div>

        {session.wallet && session.wallet.appliedMinor > 0 && (
          <>
            <div
              className="flex items-center justify-between text-caption sm:text-body-sm"
              data-testid="checkout-wallet-line"
            >
              <span className="text-muted-foreground">{t('walletPaid')}</span>
              <span className="font-medium text-success">
                -{formatMoney(session.wallet.appliedMinor, session.currency, locale)}
              </span>
            </div>
            <div className="flex items-center justify-between text-body-sm font-semibold">
              <span>{t('toPay')}</span>
              <span data-testid="checkout-to-pay">
                {formatMoney(
                  Math.max(0, session.grandTotalMinor - session.wallet.appliedMinor),
                  session.currency,
                  locale,
                )}
              </span>
            </div>
          </>
        )}

        {session.dealNudges.length > 0 && (
          <div className="pt-2">
            <DealBannerList
              applied={[]}
              nudges={session.dealNudges}
              locale={locale}
              currency={session.currency}
            />
          </div>
        )}

        {session.spendTierNudges.length > 0 && (
          <div className="pt-2">
            <SpendTierBannerList
              applied={[]}
              nudges={session.spendTierNudges}
              locale={locale}
              currency={session.currency}
              totalSubtotalMinor={session.itemsSubtotalMinor}
              subtotalBySeller={session.groups.reduce(
                // A seller's physical and digital parts count together (plan/51 DG-T2).
                (m, g) => m.set(g.sellerId, (m.get(g.sellerId) ?? 0) + g.itemsSubtotalMinor),
                new Map<string, number>(),
              )}
              reachedTierIds={session.appliedSpendTiers.map((t) => t.tierId)}
            />
          </div>
        )}
      </div>

      {/* Step Action CTA: advances current step, or places order if on Step 4 */}
      <div className="space-y-3 pt-2">
        {activeStep === 'shipping' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={!canContinueStep || isOffline}
            className="w-full h-12 min-h-[44px] font-semibold text-body shadow-1"
          >
            Continue to delivery
          </MotionButton>
        )}

        {activeStep === 'delivery' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={!isServed(session) || isOffline}
            className="w-full h-12 min-h-[44px] font-semibold text-body shadow-1"
          >
            Continue to payment
          </MotionButton>
        )}

        {activeStep === 'payment' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={isOffline}
            className="w-full h-12 min-h-[44px] font-semibold text-body shadow-1"
          >
            {tPayment('continueToReview')}
          </MotionButton>
        )}

        {activeStep === 'review' && (
          <MotionButton
            type="button"
            onClick={onPlaceOrder}
            disabled={!canPlace || isPlacing || holdExpired || holdFailed || isOffline}
            loading={isPlacing}
            className="w-full h-12 min-h-[44px] font-semibold text-body shadow-1"
          >
            {isPlacing ? tReview('placing') : tReview('placeOrder')}
          </MotionButton>
        )}

        {isOffline && (
          <p className="text-caption text-center text-destructive">{tErrors('offline')}</p>
        )}

        <p className="text-caption text-center text-muted-foreground leading-tight">
          {tReview('termsNotice')}
        </p>
      </div>
    </div>
  );
}
