'use client';

import { useTranslations } from 'next-intl';
import { formatMoney, type CheckoutSessionView } from '@shopnetic/contracts';
import { MotionButton, CountdownRing, NumberRoll } from '@shopnetic/ui/motion';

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

  const totalUnits = session.lines.reduce((sum, line) => sum + line.qty, 0);

  return (
    <div className="rounded-card bg-surface p-5 sm:p-6 shadow-1 space-y-5 sticky top-20">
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

      {/* Totals Table */}
      <div className="space-y-2.5 text-body-sm">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{t('items', { count: totalUnits })}</span>
          <span className="font-medium text-foreground">
            {formatMoney(session.itemsSubtotalMinor, session.currency, locale)}
          </span>
        </div>

        <div className="flex items-center justify-between text-caption sm:text-body-sm">
          <span className="text-muted-foreground">{t('shipping')}</span>
          <span className="font-medium text-foreground">
            {session.shippingTotalMinor === 0
              ? t('free')
              : formatMoney(session.shippingTotalMinor, session.currency, locale)}
          </span>
        </div>

        <div className="flex items-center justify-between text-caption sm:text-body-sm">
          <span className="text-muted-foreground">{t('tax')}</span>
          <span className="font-medium text-foreground">
            {formatMoney(session.taxTotalMinor, session.currency, locale)}
          </span>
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
            disabled={isOffline}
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
