'use client';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle } from 'lucide-react';
import { loadStripe, type Appearance, type Stripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Button } from '@shopnetic/ui';

export interface StripeCardHandle {
  submit(): Promise<{ ok: true } | { ok: false; message?: string }>;
  /** `connection`: Stripe was not reached, also not on a second try; nothing is wrong with the card. */
  createPaymentMethod(): Promise<
    { paymentMethodRef: string } | { error: string; connection?: boolean }
  >;
  handleNextAction(clientSecret: string): Promise<{ ok: true } | { ok: false; message: string }>;
}

export interface StripeCardFormProps {
  amountMinor: number;
  /** Default billing country (ISO 2-letter code, e.g. from the selected shipping address, RV-126). */
  billingCountry?: string | null;
  onReadyChange: (ready: boolean) => void;
}

/** Built from packages/ui/src/tokens.css so labels & inputs meet contrast on light and dark cards (L1). */
export function buildStripeAppearance(isDark: boolean): Appearance {
  if (isDark) {
    return {
      theme: 'night',
      variables: {
        colorPrimary: 'hsl(210, 40%, 98%)',
        colorBackground: 'hsl(222, 47%, 11%)',
        colorText: 'hsl(210, 40%, 98%)',
        colorTextSecondary: 'hsl(215, 20%, 65%)',
        colorDanger: 'hsl(0, 63%, 45%)',
        borderRadius: '10px',
      },
      rules: {
        '.Input': {
          borderColor: 'hsl(217, 33%, 22%)',
          backgroundColor: 'hsl(222, 40%, 11%)',
        },
        '.Label': {
          color: 'hsl(210, 40%, 98%)',
        },
      },
    };
  }
  return {
    theme: 'stripe',
    variables: {
      colorPrimary: 'hsl(199, 62%, 34%)',
      colorBackground: 'hsl(0, 0%, 100%)',
      colorText: 'hsl(222, 47%, 11%)',
      colorTextSecondary: 'hsl(215, 16%, 47%)',
      colorDanger: 'hsl(0, 72%, 51%)',
      borderRadius: '10px',
    },
    rules: {
      '.Input': {
        borderColor: 'hsl(214, 32%, 91%)',
      },
      '.Label': {
        color: 'hsl(222, 47%, 11%)',
      },
    },
  };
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

export async function runStripeNextAction(
  clientSecret: string,
  fallbackErrorMessage: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const promise = getStripePromise(process.env['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY']);
  const stripe = promise ? await promise : null;
  if (!stripe) {
    return { ok: false, message: fallbackErrorMessage };
  }
  const result = await stripe.handleNextAction({ clientSecret });
  if (result.error) {
    return { ok: false, message: result.error.message ?? fallbackErrorMessage };
  }
  return { ok: true };
}

interface InnerStripeCardProps {
  amountMinor: number;
  billingCountry?: string | null;
  onReadyChange: (ready: boolean) => void;
  onLoadFailed: () => void;
}

const InnerStripeCard = forwardRef<StripeCardHandle, InnerStripeCardProps>(function InnerStripeCard(
  { amountMinor, billingCountry, onReadyChange, onLoadFailed },
  ref,
) {
  const tErrors = useTranslations('checkout.errors');
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onReadyChange(ready && stripe !== null && elements !== null);
  }, [ready, stripe, elements, onReadyChange]);

  // Update Elements amount only after PaymentElement is ready (M5).
  useEffect(() => {
    if (ready && elements) {
      elements.update({ amount: Math.max(amountMinor, 50) });
    }
  }, [ready, elements, amountMinor]);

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
        let created = await stripe.createPaymentMethod({ elements });
        if (created.error?.type === 'api_connection_error') {
          await new Promise((r) => setTimeout(r, 1000));
          created = await stripe.createPaymentMethod({ elements });
        }
        if (created.error || !created.paymentMethod) {
          return {
            error: created.error?.message ?? tErrors('paymentDeclined'),
            connection: created.error?.type === 'api_connection_error',
          };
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

  const normalizedCountry = billingCountry?.trim().toUpperCase() || null;
  const paymentElementOptions = useMemo(
    () => ({
      layout: 'tabs' as const,
      wallets: {
        applePay: 'never' as const,
        googlePay: 'never' as const,
        link: 'never' as const,
      },
      ...(normalizedCountry
        ? {
            defaultValues: {
              billingDetails: {
                address: { country: normalizedCountry },
              },
            },
          }
        : {}),
    }),
    [normalizedCountry],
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
          options={paymentElementOptions}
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
  function StripeCardForm({ amountMinor, billingCountry, onReadyChange }, ref) {
    const t = useTranslations('checkout.steps.payment');
    const [retryCount, setRetryCount] = useState(0);
    const [loadFailed, setLoadFailed] = useState(false);
    const [isDark, setIsDark] = useState(() =>
      typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false,
    );
    // Keep initial amount stable across mount so Elements is never re-created mid-mount (M5).
    const initialAmountRef = useRef(Math.max(amountMinor, 50));

    useEffect(() => {
      if (typeof document === 'undefined') return;
      const root = document.documentElement;
      const sync = () => setIsDark(root.classList.contains('dark'));
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(root, { attributes: true, attributeFilter: ['class'] });
      return () => observer.disconnect();
    }, []);

    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    const pmcId = process.env.NEXT_PUBLIC_STRIPE_PAYMENT_METHOD_CONFIGURATION;
    const stripePromise = useMemo(
      () => getStripePromise(publishableKey),
      [publishableKey, retryCount],
    );

    const elementsOptions = useMemo(
      () => ({
        mode: 'payment' as const,
        amount: initialAmountRef.current,
        currency: 'usd',
        captureMethod: 'manual' as const,
        paymentMethodCreation: 'manual' as const,
        allowedPaymentMethodTypes: ['card'],
        ...(pmcId ? { paymentMethodConfiguration: pmcId } : {}),
        appearance: buildStripeAppearance(isDark),
      }),
      [isDark, pmcId],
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
              initialAmountRef.current = Math.max(amountMinor, 50);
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
      <Elements key={retryCount} stripe={stripePromise} options={elementsOptions}>
        <InnerStripeCard
          ref={ref}
          amountMinor={amountMinor}
          billingCountry={billingCountry ?? null}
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
