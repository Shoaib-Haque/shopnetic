'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  sellerPayoutLinkResponseSchema,
  sellerStripePayoutsSchema,
  type SellerStripePayouts,
  type StripePayoutStatus,
} from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';

const KNOWN_DUE_KEYS = new Set([
  'business_profile_mcc',
  'business_profile_url',
  'business_type',
  'company_address_city',
  'company_address_line1',
  'company_address_postal_code',
  'company_directors_provided',
  'company_owners_provided',
  'company_phone',
  'company_tax_id',
  'external_account',
  'individual_address_city',
  'individual_address_line1',
  'individual_address_postal_code',
  'individual_dob_day',
  'individual_dob_month',
  'individual_dob_year',
  'individual_email',
  'individual_first_name',
  'individual_id_number',
  'individual_last_name',
  'individual_phone',
  'individual_ssn_last_4',
  'individual_verification_document',
  'representative_verification_document',
  'tos_acceptance_date',
  'tos_acceptance_ip',
]);

const KNOWN_DISABLED_REASONS = new Set([
  'requirements_past_due',
  'requirements_pending_verification',
  'rejected_fraud',
  'rejected_terms_of_service',
  'rejected_listed',
  'rejected_other',
  'under_review',
  'other',
]);

function badgeToneFor(status: StripePayoutStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'ready':
      return 'success';
    case 'setup_not_finished':
      return 'warning';
    case 'restricted':
      return 'danger';
    case 'not_set_up':
      return 'neutral';
  }
}

function actionKeyFor(
  status: StripePayoutStatus,
): 'setUp' | 'finishSetup' | 'openDashboard' | 'updateDetails' {
  switch (status) {
    case 'not_set_up':
      return 'setUp';
    case 'setup_not_finished':
      return 'finishSetup';
    case 'ready':
      return 'openDashboard';
    case 'restricted':
      return 'updateDetails';
  }
}

interface ParsedApiError {
  code?: string;
  detail?: string;
  message?: string;
}

function extractErrorInfo(body: unknown): { code?: string; detail?: string } {
  if (typeof body !== 'object' || body === null) return {};
  const rec = body as Record<string, unknown>;
  const errObj = rec['error'];
  if (typeof errObj === 'object' && errObj !== null) {
    const parsed = errObj as ParsedApiError;
    return {
      ...(typeof parsed.code === 'string' ? { code: parsed.code } : {}),
      ...(typeof parsed.detail === 'string'
        ? { detail: parsed.detail }
        : typeof parsed.message === 'string'
          ? { detail: parsed.message }
          : {}),
    };
  }
  return {};
}

export function StripePayoutsCard({
  initialPayouts = null,
  onNavigate = (url: string) => {
    window.location.assign(url);
  },
}: {
  initialPayouts?: SellerStripePayouts | null;
  onNavigate?: (url: string) => void;
}) {
  const t = useTranslations('balance');
  const [payouts, setPayouts] = useState<SellerStripePayouts | null>(initialPayouts);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fakeMode, setFakeMode] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const handledQueryRef = useRef(false);

  const fetchStatus = useCallback(
    async (refresh: boolean, quiet = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!quiet) setErrorMsg(t('payouts.errors.offline'));
        return;
      }
      if (!quiet) setRefreshing(true);
      setErrorMsg(null);
      try {
        const url = refresh ? '/api/seller/payouts/stripe?refresh=1' : '/api/seller/payouts/stripe';
        const res = await fetch(url, { cache: 'no-store' });
        const body: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          const { code } = extractErrorInfo(body);
          if (res.status === 409 && code === 'STRIPE_NOT_ENABLED') {
            setFakeMode(true);
            return;
          }
          if (!quiet) {
            if (res.status === 403) {
              setErrorMsg(t('payouts.errors.notApproved'));
            } else {
              setErrorMsg(t('payouts.errors.provider'));
            }
          }
          return;
        }
        const parsed = sellerStripePayoutsSchema.safeParse(
          typeof body === 'object' && body !== null && 'data' in body
            ? (body as { data: unknown }).data
            : body,
        );
        if (parsed.success) {
          setPayouts(parsed.data);
        } else if (!quiet) {
          setErrorMsg(t('payouts.errors.provider'));
        }
      } catch {
        if (!quiet) {
          setErrorMsg(
            typeof navigator !== 'undefined' && !navigator.onLine
              ? t('payouts.errors.offline')
              : t('payouts.errors.provider'),
          );
        }
      } finally {
        if (!quiet) setRefreshing(false);
      }
    },
    [t],
  );

  const handleAction = useCallback(async () => {
    if (submitting) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg(t('payouts.errors.offline'));
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/seller/payouts/stripe/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const { code, detail } = extractErrorInfo(body);
        if (res.status === 409 && code === 'STRIPE_NOT_ENABLED') {
          setFakeMode(true);
          return;
        }
        if (res.status === 422 && code === 'STRIPE_COUNTRY_UNSUPPORTED') {
          setErrorMsg(detail ?? t('payouts.errors.countryUnsupported'));
          return;
        }
        if (res.status === 403) {
          setErrorMsg(t('payouts.errors.notApproved'));
          return;
        }
        setErrorMsg(t('payouts.errors.provider'));
        return;
      }
      const parsed = sellerPayoutLinkResponseSchema.safeParse(
        typeof body === 'object' && body !== null && 'data' in body
          ? (body as { data: unknown }).data
          : body,
      );
      if (!parsed.success) {
        setErrorMsg(t('payouts.errors.provider'));
        return;
      }
      onNavigate(parsed.data.url);
    } catch {
      setErrorMsg(
        typeof navigator !== 'undefined' && !navigator.onLine
          ? t('payouts.errors.offline')
          : t('payouts.errors.provider'),
      );
    } finally {
      setSubmitting(false);
    }
  }, [onNavigate, submitting, t]);

  useEffect(() => {
    if (handledQueryRef.current) return;
    handledQueryRef.current = true;

    const stripeParam =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('stripe')
        : null;

    if (stripeParam === 'return') {
      void fetchStatus(true);
      return;
    }
    if (stripeParam === 'refresh') {
      void handleAction();
      return;
    }
    void fetchStatus(false, Boolean(initialPayouts));
  }, [fetchStatus, handleAction, initialPayouts]);

  const status: StripePayoutStatus = payouts?.status ?? 'not_set_up';
  const normalizedReason = payouts?.disabledReason
    ? payouts.disabledReason.replaceAll('.', '_')
    : null;
  const disabledReasonText = normalizedReason
    ? KNOWN_DISABLED_REASONS.has(normalizedReason)
      ? t(`payouts.disabledReasons.${normalizedReason}`)
      : t('payouts.disabledReasons.other')
    : null;
  const dueLabels = Array.from(
    new Set(
      (payouts?.requirementsDue ?? []).map((key) => {
        const normalized = key.replaceAll('.', '_');
        return KNOWN_DUE_KEYS.has(normalized)
          ? t(`payouts.dueLabels.${normalized}`)
          : t('payouts.dueFallback');
      }),
    ),
  );

  return (
    <section
      aria-label={t('payouts.title')}
      data-testid="stripe-payouts-card"
      className="rounded-lg border bg-card p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{t('payouts.title')}</h2>
            {!fakeMode ? (
              <StatusBadge tone={badgeToneFor(status)}>{t(`payouts.states.${status}`)}</StatusBadge>
            ) : null}
          </div>
          {fakeMode ? (
            <p className="text-sm text-muted-foreground">{t('payouts.fakeMode')}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{t(`payouts.descriptions.${status}`)}</p>
          )}
        </div>

        {!fakeMode ? (
          <Button
            type="button"
            variant={status === 'ready' ? 'outline' : 'primary'}
            loading={submitting}
            disabled={submitting || refreshing}
            onClick={() => void handleAction()}
          >
            {submitting
              ? t('payouts.actions.opening')
              : t(`payouts.actions.${actionKeyFor(status)}`)}
          </Button>
        ) : null}
      </div>

      {refreshing ? (
        <p className="text-xs text-muted-foreground" role="status">
          {t('payouts.actions.refreshing')}
        </p>
      ) : null}

      {!fakeMode && disabledReasonText ? (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{t('payouts.disabledReasonHeading')}</span>{' '}
          {disabledReasonText}
        </p>
      ) : null}

      {!fakeMode && dueLabels.length > 0 ? (
        <div className="rounded-md bg-muted/60 px-3 py-2 text-xs">
          <p className="font-medium text-foreground">{t('payouts.dueHeading')}</p>
          <ul className="mt-1 list-disc pl-4 space-y-0.5 text-muted-foreground">
            {dueLabels.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMsg}
        </p>
      ) : null}
    </section>
  );
}
