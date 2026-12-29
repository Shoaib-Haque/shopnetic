'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, Banknote, Check, CreditCard, ShieldAlert } from 'lucide-react';
import {
  formatMoney,
  SAVED_CARD_LIMIT,
  type CodStatus,
  type SavedCardView,
  type SellerCheckoutGroup,
} from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';
import { AnimatedCollapse } from '@shopnetic/ui/motion';
import { StripeCardForm, type StripeCardHandle } from './stripe-card-form';

export type PaymentMethodRef =
  | 'pm_card_visa'
  | 'pm_card_chargeDeclined'
  | 'pm_card_insufficientFunds'
  | 'stripe_card'
  | 'cod';

export interface StepPaymentProps {
  /** 2 when the order has no delivery step (plan/51 DG-T35), else 3. */
  stepNumber?: number;
  selectedMethod: PaymentMethodRef;
  paymentProvider?: 'fake' | 'stripe';
  amountMinor?: number;
  billingCountry?: string | null;
  stripeCardRef?: RefObject<StripeCardHandle | null>;
  stripeReady?: boolean;
  onStripeReadyChange?: (ready: boolean) => void;
  savedCards?: SavedCardView[];
  savedCardLimit?: number;
  selectedSavedCardId?: string | null;
  onSelectSavedCard?: (cardId: string | null) => void;
  saveCard?: boolean;
  onSaveCardChange?: (save: boolean) => void;
  isOpen: boolean;
  isCompleted: boolean;
  onOpen: () => void;
  onSelectMethod: (method: PaymentMethodRef) => void;
  onContinue: () => void;
  errorMessage?: string | null;
  cod: CodStatus;
  /** One parcel per seller; each is paid on its own in cash. */
  groups: SellerCheckoutGroup[];
  currency: string;
  locale: string;
  /** plan/47 RT4: the wallet pays the whole order, so no card is needed (card choice only). */
  walletCoversAll?: boolean;
}

export function StepPayment({
  stepNumber = 3,
  selectedMethod,
  paymentProvider = 'fake',
  amountMinor = 0,
  billingCountry = null,
  stripeCardRef,
  stripeReady = false,
  onStripeReadyChange,
  savedCards = [],
  savedCardLimit = SAVED_CARD_LIMIT,
  selectedSavedCardId = null,
  onSelectSavedCard,
  saveCard = false,
  onSaveCardChange,
  isOpen,
  isCompleted,
  onOpen,
  onSelectMethod,
  onContinue,
  errorMessage,
  cod,
  groups,
  currency,
  locale,
  walletCoversAll = false,
}: StepPaymentProps) {
  const t = useTranslations('checkout.steps.payment');
  const errorRef = useRef<HTMLDivElement>(null);
  const noopReady = useRef(() => {}).current;
  const [everOpened, setEverOpened] = useState(isOpen);

  useEffect(() => {
    if (isOpen) setEverOpened(true);
  }, [isOpen]);

  useEffect(() => {
    if (errorMessage && isOpen) {
      errorRef.current?.focus();
    }
  }, [errorMessage, isOpen]);

  const selectedSavedCard = selectedSavedCardId
    ? (savedCards.find((c) => c.id === selectedSavedCardId) ?? null)
    : null;

  const getMethodSummary = (method: PaymentMethodRef) => {
    switch (method) {
      case 'pm_card_visa':
        return t('visaSuccess');
      case 'pm_card_chargeDeclined':
        return t('chargeDeclined');
      case 'pm_card_insufficientFunds':
        return t('insufficientFunds');
      case 'stripe_card':
        return selectedSavedCard
          ? `${selectedSavedCard.brand.toUpperCase()} •••• ${selectedSavedCard.last4}`
          : t('stripeCardLabel');
      case 'cod':
        return t('cod');
    }
  };

  const isStripe = paymentProvider === 'stripe';
  const usingNewStripeCard = selectedMethod !== 'cod' && selectedSavedCardId === null;
  const walletOnly = walletCoversAll && selectedMethod !== 'cod';
  const continueDisabled = isStripe && usingNewStripeCard && !stripeReady && !walletOnly;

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
            {isCompleted ? <Check className="h-4 w-4" /> : stepNumber}
          </span>
          <div className="flex items-center gap-2">
            <h2 className="text-h3 text-foreground">{t('title', { n: stepNumber })}</h2>
            <StatusBadge tone="neutral">{t('testModeBadge')}</StatusBadge>
          </div>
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
          {selectedMethod === 'cod' ? (
            <Banknote className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          ) : (
            <CreditCard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          )}
          <span className="font-medium text-foreground">
            {walletOnly ? t('walletOnly') : getMethodSummary(selectedMethod)}
          </span>
        </div>
      )}

      {/* Open step content */}
      {isStripe ? (
        <div
          aria-hidden={!isOpen}
          className={
            isOpen ? 'mt-4 pl-0 sm:pl-10' : 'h-0 overflow-hidden opacity-0 pointer-events-none'
          }
        >
          <div className="space-y-4">
            {walletOnly && (
              <p
                className="rounded-card border border-success/30 bg-success-muted p-3.5 text-body-sm font-medium text-success"
                data-testid="wallet-covers-all"
              >
                {t('walletCoversAll')}
              </p>
            )}
            {errorMessage && (
              <div
                ref={errorRef}
                role="alert"
                tabIndex={-1}
                className="rounded-card border border-destructive/30 bg-destructive-muted p-3.5 flex items-start gap-2.5 text-body-sm font-medium text-destructive outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5 text-destructive"
                  aria-hidden="true"
                />
                <p>{errorMessage}</p>
              </div>
            )}

            {/* plan/47 RT4: no card is used when the wallet pays everything, so the cards are hidden.
                The Stripe field stays mounted so it works again if the wallet amount changes. */}
            <div className={walletOnly ? 'hidden' : 'space-y-4'} data-testid="card-options">
              {savedCards.map((card) => {
                const isSelected = selectedMethod !== 'cod' && selectedSavedCardId === card.id;
                const expMonthStr = String(card.expMonth).padStart(2, '0');
                const expYearStr = String(card.expYear).slice(-2);
                return (
                  <label
                    key={card.id}
                    className={`flex items-start gap-3 rounded-card border p-3.5 transition-all ${
                      card.expired
                        ? 'cursor-not-allowed border-border bg-muted opacity-70'
                        : isSelected
                          ? 'cursor-pointer border-primary bg-primary/5 ring-1 ring-primary'
                          : 'cursor-pointer border-border hover:border-primary/50 bg-background'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentMethod"
                      value={card.id}
                      checked={isSelected}
                      disabled={card.expired}
                      onChange={() => {
                        onSelectMethod('stripe_card');
                        onSelectSavedCard?.(card.id);
                      }}
                      className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                    />
                    <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                      <div>
                        <span className="block text-body-sm font-semibold text-foreground">
                          {card.brand.toUpperCase()} •••• {card.last4}
                        </span>
                        <span className="block text-caption text-muted-foreground">
                          {t('savedCardExpires', { month: expMonthStr, year: expYearStr })}
                        </span>
                      </div>
                      {card.expired && (
                        <StatusBadge tone="neutral">{t('savedCardExpired')}</StatusBadge>
                      )}
                    </div>
                  </label>
                );
              })}

              <label
                className={`flex items-start gap-3 rounded-card border p-3.5 cursor-pointer transition-all ${
                  usingNewStripeCard
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border hover:border-primary/50 bg-background'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="stripe_card"
                  checked={usingNewStripeCard}
                  onChange={() => {
                    onSelectMethod('stripe_card');
                    onSelectSavedCard?.(null);
                  }}
                  className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                />
                <div className="min-w-0 flex-1 space-y-3">
                  <span className="block text-body-sm font-semibold text-foreground">
                    {savedCards.length > 0 ? t('useNewCard') : t('stripeCardLabel')}
                  </span>
                  <div className={usingNewStripeCard ? '' : 'h-0 overflow-hidden opacity-0'}>
                    {everOpened && usingNewStripeCard && (
                      <StripeCardForm
                        ref={stripeCardRef}
                        amountMinor={amountMinor}
                        billingCountry={billingCountry}
                        onReadyChange={onStripeReadyChange ?? noopReady}
                      />
                    )}
                    {savedCards.length >= savedCardLimit ? (
                      <p className="mt-3 text-caption text-muted-foreground">
                        {t('saveCardLimitReached')}
                      </p>
                    ) : (
                      <label className="mt-3 flex min-h-11 items-center gap-2 text-body-sm text-foreground cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveCard}
                          onChange={(e) => onSaveCardChange?.(e.target.checked)}
                          className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                        />
                        <span>{t('saveCardLabel')}</span>
                      </label>
                    )}
                    {/* plan/51 DG3: a digital part is charged at once, a parcel when it leaves. */}
                    {groups.some((g) => g.kind === 'digital') ? (
                      <p className="mt-2.5 text-caption text-muted-foreground">
                        {t(
                          groups.every((g) => g.kind === 'digital')
                            ? 'digitalChargeNote'
                            : 'mixedChargeNote',
                        )}
                      </p>
                    ) : groups.length > 1 ? (
                      <p className="mt-2.5 text-caption text-muted-foreground">
                        {t('multiSellerHoldNote')}
                      </p>
                    ) : null}
                  </div>
                </div>
              </label>
            </div>

            {cod !== 'blocked' && (
              <label
                className={`flex items-start gap-3 rounded-card border p-3.5 transition-all ${
                  cod !== 'available'
                    ? 'cursor-not-allowed border-border bg-muted'
                    : selectedMethod === 'cod'
                      ? 'cursor-pointer border-primary bg-primary/5 ring-1 ring-primary'
                      : 'cursor-pointer border-border hover:border-primary/50 bg-background'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="cod"
                  checked={selectedMethod === 'cod'}
                  disabled={cod !== 'available'}
                  onChange={() => onSelectMethod('cod')}
                  className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                />
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block text-body-sm font-semibold text-foreground">
                    {t('cod')}
                  </span>
                  <span className="block text-caption text-muted-foreground">
                    {t(cod === 'available' ? 'codDesc' : `codUnavailable.${cod}`)}
                  </span>
                  {selectedMethod === 'cod' && cod === 'available' ? (
                    <span className="block space-y-1 pt-2 text-caption text-foreground">
                      {groups.length > 1 ? (
                        <>
                          <span className="block">{t('codSplit')}</span>
                          {groups.map((g) => (
                            <span
                              key={`${g.sellerId}:${g.kind}`}
                              className="flex justify-between gap-3"
                            >
                              <span className="min-w-0 break-words">{g.sellerName}</span>
                              <span className="shrink-0 font-semibold tabular-nums">
                                {formatMoney(g.totalMinor, currency, locale)}
                              </span>
                            </span>
                          ))}
                        </>
                      ) : null}
                      <span className="block">{t('codExact')}</span>
                    </span>
                  ) : null}
                </span>
              </label>
            )}

            <div className="pt-2">
              <Button
                type="button"
                disabled={continueDisabled}
                onClick={onContinue}
                className="h-11 min-h-[44px] px-6 font-semibold"
              >
                {t('continueToReview')}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <AnimatedCollapse open={isOpen} className="mt-4 pl-0 sm:pl-10">
          <div className="space-y-4">
            {walletOnly && (
              <p
                className="rounded-card border border-success/30 bg-success-muted p-3.5 text-body-sm font-medium text-success"
                data-testid="wallet-covers-all"
              >
                {t('walletCoversAll')}
              </p>
            )}
            {errorMessage && (
              <div
                ref={errorRef}
                role="alert"
                tabIndex={-1}
                className="rounded-card border border-destructive/30 bg-destructive-muted p-3.5 flex items-start gap-2.5 text-body-sm font-medium text-destructive outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <AlertCircle
                  className="h-4 w-4 shrink-0 mt-0.5 text-destructive"
                  aria-hidden="true"
                />
                <p>{errorMessage}</p>
              </div>
            )}

            <div className="rounded-card border border-warning/40 bg-warning/5 p-3 flex items-start gap-2.5 text-caption text-muted-foreground">
              <ShieldAlert className="h-4 w-4 text-warning shrink-0 mt-0.5" />
              <p>{t('sandboxNote')}</p>
            </div>

            <div className="space-y-3">
              <h3 className="text-body-sm font-semibold text-foreground">
                {t('testCardsHeading')}
              </h3>

              <div className="space-y-2">
                {/* Option 1: Visa Success */}
                <label
                  className={`flex items-start gap-3 rounded-card border p-3.5 cursor-pointer transition-all ${
                    selectedMethod === 'pm_card_visa'
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'border-border hover:border-primary/50 bg-background'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="pm_card_visa"
                    checked={selectedMethod === 'pm_card_visa'}
                    onChange={() => onSelectMethod('pm_card_visa')}
                    className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                  />
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {t('visaSuccess')}
                      </span>
                      <span className="text-caption font-medium text-success bg-success-muted px-1.5 py-0.5 rounded">
                        Approved (Test)
                      </span>
                    </div>
                    <p className="text-caption text-muted-foreground">{t('visaSuccessDesc')}</p>
                  </div>
                </label>

                {/* Option 2: Declined */}
                <label
                  className={`flex items-start gap-3 rounded-card border p-3.5 cursor-pointer transition-all ${
                    selectedMethod === 'pm_card_chargeDeclined'
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'border-border hover:border-primary/50 bg-background'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="pm_card_chargeDeclined"
                    checked={selectedMethod === 'pm_card_chargeDeclined'}
                    onChange={() => onSelectMethod('pm_card_chargeDeclined')}
                    className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                  />
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {t('chargeDeclined')}
                      </span>
                      <span className="text-caption font-medium text-destructive bg-destructive-muted px-1.5 py-0.5 rounded">
                        Card Declined (Test)
                      </span>
                    </div>
                    <p className="text-caption text-muted-foreground">{t('chargeDeclinedDesc')}</p>
                  </div>
                </label>

                {/* Option 3: Insufficient Funds */}
                <label
                  className={`flex items-start gap-3 rounded-card border p-3.5 cursor-pointer transition-all ${
                    selectedMethod === 'pm_card_insufficientFunds'
                      ? 'border-primary bg-primary/5 ring-1 ring-primary'
                      : 'border-border hover:border-primary/50 bg-background'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="pm_card_insufficientFunds"
                    checked={selectedMethod === 'pm_card_insufficientFunds'}
                    onChange={() => onSelectMethod('pm_card_insufficientFunds')}
                    className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                  />
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {t('insufficientFunds')}
                      </span>
                      <span className="text-caption font-medium text-destructive bg-destructive-muted px-1.5 py-0.5 rounded">
                        Insufficient Funds (Test)
                      </span>
                    </div>
                    <p className="text-caption text-muted-foreground">
                      {t('insufficientFundsDesc')}
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* A blocked buyer does not see it at all (plan/42 OL-D24). */}
            {cod !== 'blocked' && (
              <label
                className={`flex items-start gap-3 rounded-card border p-3.5 transition-all ${
                  cod !== 'available'
                    ? 'cursor-not-allowed border-border bg-muted'
                    : selectedMethod === 'cod'
                      ? 'cursor-pointer border-primary bg-primary/5 ring-1 ring-primary'
                      : 'cursor-pointer border-border hover:border-primary/50 bg-background'
                }`}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value="cod"
                  checked={selectedMethod === 'cod'}
                  disabled={cod !== 'available'}
                  onChange={() => onSelectMethod('cod')}
                  className="mt-1 h-4 w-4 text-primary border-input focus:ring-primary"
                />
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="block text-body-sm font-semibold text-foreground">
                    {t('cod')}
                  </span>
                  <span className="block text-caption text-muted-foreground">
                    {t(cod === 'available' ? 'codDesc' : `codUnavailable.${cod}`)}
                  </span>
                  {selectedMethod === 'cod' && cod === 'available' ? (
                    <span className="block space-y-1 pt-2 text-caption text-foreground">
                      {groups.length > 1 ? (
                        <>
                          <span className="block">{t('codSplit')}</span>
                          {groups.map((g) => (
                            <span
                              key={`${g.sellerId}:${g.kind}`}
                              className="flex justify-between gap-3"
                            >
                              <span className="min-w-0 break-words">{g.sellerName}</span>
                              <span className="shrink-0 font-semibold tabular-nums">
                                {formatMoney(g.totalMinor, currency, locale)}
                              </span>
                            </span>
                          ))}
                        </>
                      ) : null}
                      <span className="block">{t('codExact')}</span>
                    </span>
                  ) : null}
                </span>
              </label>
            )}

            <div className="pt-2">
              <Button
                type="button"
                onClick={onContinue}
                className="h-11 min-h-[44px] px-6 font-semibold"
              >
                {t('continueToReview')}
              </Button>
            </div>
          </div>
        </AnimatedCollapse>
      )}
    </section>
  );
}
