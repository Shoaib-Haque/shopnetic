'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type CheckoutSessionView } from '@shopnetic/contracts';
import { MotionButton, CountdownRing } from '@shopnetic/ui/motion';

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
}: CheckoutOrderSummaryProps) {
  const t = useTranslations('checkout.summary');
  const tReview = useTranslations('checkout.steps.review');
  const tPayment = useTranslations('checkout.steps.payment');
  const tErrors = useTranslations('checkout.errors');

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

  return (
    <div className="rounded-lg border border-border bg-card p-5 sm:p-6 shadow-xs space-y-5 sticky top-20">
      <h2 className="text-base font-bold text-foreground border-b border-border pb-3">
        {t('heading')}
      </h2>

      {/* Stock Hold Countdown Indicator (shown in last 5 minutes) */}
      {showCountdown && (
        <div className="flex items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-warning-foreground animate-pulse">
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
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs space-y-2">
          <p className="font-semibold text-destructive">{tReview('holdExpired')}</p>
          <MotionButton
            type="button"
            size="sm"
            variant="outline"
            loading={isHolding}
            onClick={onRehold}
            className="w-full text-xs h-11 min-h-[44px]"
          >
            {tReview('holdAgain')}
          </MotionButton>
        </div>
      )}

      {/* Hold Failed Warning (M3) */}
      {activeStep === 'review' && holdFailed && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs space-y-2">
          <p className="font-semibold text-destructive">{tErrors('hold')}</p>
          <MotionButton
            type="button"
            size="sm"
            variant="outline"
            loading={isHolding}
            onClick={onRehold}
            className="w-full text-xs h-11 min-h-[44px]"
          >
            Try again
          </MotionButton>
        </div>
      )}

      {/* Totals Table */}
      <div className="space-y-2.5 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">
            {t('items', { count: session.lines.length })}
          </span>
          <span className="font-medium text-foreground">
            {formatMoney(session.itemsSubtotalMinor, session.currency, locale)}
          </span>
        </div>

        <div className="flex items-center justify-between text-xs sm:text-sm">
          <span className="text-muted-foreground">{t('shipping')}</span>
          <span className="font-medium text-foreground">
            {session.shippingTotalMinor === 0
              ? t('free')
              : formatMoney(session.shippingTotalMinor, session.currency, locale)}
          </span>
        </div>

        <div className="flex items-center justify-between text-xs sm:text-sm">
          <span className="text-muted-foreground">{t('tax')}</span>
          <span className="font-medium text-foreground">
            {formatMoney(session.taxTotalMinor, session.currency, locale)}
          </span>
        </div>

        <div className="border-t border-border pt-3 flex items-center justify-between text-base font-bold">
          <span className="text-foreground">{t('total')}</span>
          <span className="text-primary text-xl font-extrabold tracking-tight">
            {formatMoney(session.grandTotalMinor, session.currency, locale)}
          </span>
        </div>
      </div>

      {/* Step Action CTA: advances current step, or places order if on Step 4 */}
      <div className="space-y-3 pt-2">
        {activeStep === 'shipping' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={!canContinueStep || isOffline}
            className="w-full h-12 min-h-[44px] rounded-full font-bold text-base shadow-sm"
          >
            Continue to delivery
          </MotionButton>
        )}

        {activeStep === 'delivery' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={isOffline}
            className="w-full h-12 min-h-[44px] rounded-full font-bold text-base shadow-sm"
          >
            Continue to payment
          </MotionButton>
        )}

        {activeStep === 'payment' && (
          <MotionButton
            type="button"
            onClick={onContinueStep}
            disabled={isOffline}
            className="w-full h-12 min-h-[44px] rounded-full font-bold text-base shadow-sm"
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
            className="w-full h-12 min-h-[44px] rounded-full font-bold text-base shadow-sm"
          >
            {isPlacing ? tReview('placing') : tReview('placeOrder')}
          </MotionButton>
        )}

        {isOffline && <p className="text-xs text-center text-destructive">{tErrors('offline')}</p>}

        <p className="text-caption text-center text-muted-foreground leading-tight">
          {tReview('termsNotice')}
        </p>
      </div>
    </div>
  );
}
