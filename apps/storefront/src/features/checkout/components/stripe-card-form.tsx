'use client';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle } from 'lucide-react';
import { loadStripe, type Stripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Button } from '@shopnetic/ui';

export interface StripeCardHandle {
  submit(): Promise<{ ok: true } | { ok: false; message?: string }>;
  createPaymentMethod(): Promise<{ paymentMethodRef: string } | { error: string }>;
  handleNextAction(clientSecret: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

export interface StripeCardFormProps {
  amountMinor: number;
  onReadyChange: (ready: boolean) => void;
}

let cachedPublishableKey: string | null = null;
let cachedStripePromise: Promise<Stripe | null> | null = null;

function getStripePromise(publishableKey: string | undefined): Promise<Stripe | null> | null {
  if (!publishableKey || !publishableKey.startsWith('pk_test_')) {
    return null;
  }
  if (cachedStripePromise && cachedPublishableKey === publishableKey) {
    return cachedStripePromise;
  }
  cachedPublishableKey = publishableKey;
  cachedStripePromise = loadStripe(publishableKey)
    .then((s) => {
      if (!s) cachedStripePromise = null;
      return s;
    })
    .catch(() => {
      cachedStripePromise = null;
      return null;
    });
  return cachedStripePromise;
}

interface InnerStripeCardProps {
  onReadyChange: (ready: boolean) => void;
  onLoadFailed: () => void;
}

const InnerStripeCard = forwardRef<StripeCardHandle, InnerStripeCardProps>(function InnerStripeCard(
  { onReadyChange, onLoadFailed },
  ref,
) {
  const tErrors = useTranslations('checkout.errors');
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onReadyChange(ready && stripe !== null && elements !== null);
  }, [ready, stripe, elements, onReadyChange]);

  useImperativeHandle(
    ref,
    () => ({
      async submit() {
        if (!elements) {
          return { ok: false, message: tErrors('place') };
        }
        const result = await elements.submit();
        if (result.error) {
          return { ok: false, ...(result.error.message ? { message: result.error.message } : {}) };
        }
        return { ok: true };
      },
      async createPaymentMethod() {
        if (!stripe || !elements) {
          return { error: tErrors('place') };
        }
        const submitRes = await elements.submit();
        if (submitRes.error) {
          return { error: submitRes.error.message ?? tErrors('paymentDeclined') };
        }
        const created = await stripe.createPaymentMethod({ elements });
        if (created.error || !created.paymentMethod) {
          return { error: created.error?.message ?? tErrors('paymentDeclined') };
        }
        return { paymentMethodRef: created.paymentMethod.id };
      },
      async handleNextAction(clientSecret: string) {
        if (!stripe) {
          return { ok: false, message: tErrors('threeDsFailed') };
        }
        const res = await stripe.handleNextAction({ clientSecret });
        if (res.error) {
          return { ok: false, message: tErrors('threeDsFailed') };
        }
        return { ok: true };
      },
    }),
    [elements, stripe, tErrors],
  );

  return (
    <div className="space-y-3">
      {!ready && (
        <div
          data-testid="stripe-element-skeleton"
          className="space-y-2.5 rounded-card border border-border bg-background p-3.5 animate-pulse"
        >
          <div className="h-4 w-1/3 rounded bg-muted" />
          <div className="h-10 w-full rounded bg-muted" />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-10 rounded bg-muted" />
            <div className="h-10 rounded bg-muted" />
          </div>
        </div>
      )}
      <div className={ready ? '' : 'sr-only'}>
        <PaymentElement
          options={{
            layout: 'tabs',
            wallets: { applePay: 'never', googlePay: 'never' },
          }}
          onReady={() => setReady(true)}
          onLoadError={() => {
            setReady(false);
            onLoadFailed();
          }}
        />
      </div>
    </div>
  );
});

export const StripeCardForm = forwardRef<StripeCardHandle, StripeCardFormProps>(
  function StripeCardForm({ amountMinor, onReadyChange }, ref) {
    const t = useTranslations('checkout.steps.payment');
    const [retryCount, setRetryCount] = useState(0);
    const [loadFailed, setLoadFailed] = useState(false);

    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    const stripePromise = useMemo(
      () => getStripePromise(publishableKey),
      [publishableKey, retryCount],
    );

    useEffect(() => {
      if (!stripePromise) {
        setLoadFailed(true);
        onReadyChange(false);
        return;
      }
      let active = true;
      void stripePromise.then((instance) => {
        if (!active) return;
        if (!instance) {
          setLoadFailed(true);
          onReadyChange(false);
        }
      });
      return () => {
        active = false;
      };
    }, [stripePromise, onReadyChange]);

    if (loadFailed || !stripePromise) {
      return (
        <div
          role="alert"
          className="rounded-card border border-destructive/30 bg-destructive-muted p-3.5 space-y-2.5 text-body-sm text-destructive"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{t('paymentElementLoadError')}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px]"
            onClick={() => {
              cachedStripePromise = null;
              setLoadFailed(false);
              onReadyChange(false);
              setRetryCount((c) => c + 1);
            }}
          >
            {t('stripeRetryLoad')}
          </Button>
        </div>
      );
    }

    return (
      <Elements
        key={retryCount}
        stripe={stripePromise}
        options={{
          mode: 'payment',
          amount: Math.max(amountMinor, 50),
          currency: 'usd',
          captureMethod: 'manual',
          paymentMethodCreation: 'manual',
          allowedPaymentMethodTypes: ['card'],
        }}
      >
        <InnerStripeCard
          ref={ref}
          onReadyChange={onReadyChange}
          onLoadFailed={() => {
            setLoadFailed(true);
            onReadyChange(false);
          }}
        />
      </Elements>
    );
  },
);
