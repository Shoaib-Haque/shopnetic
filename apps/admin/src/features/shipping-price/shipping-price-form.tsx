'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  SHIPPING_FLAT_RATE_MAX_MINOR,
  SHIPPING_FREE_OVER_MAX_MINOR,
  formatMoney,
  type ShippingPriceView,
} from '@shopnetic/contracts';
import { Button, Field, Input, Skeleton, Spinner, Switch, notify } from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { PageHeader } from '@/components/crud/page-header';
import { AdminApiError } from '@/features/admin-api/client';
import { getShippingPrice, updateShippingPrice } from './api';

export interface ShippingPriceFormProps {
  locale?: string;
}

function minorToDollars(minor: number): string {
  const whole = Math.floor(minor / 100);
  const cents = (minor % 100).toString().padStart(2, '0');
  return `${whole}.${cents}`;
}

export type ParseResult =
  | { success: true; minor: number }
  | { success: false; error: 'required' | 'nan' | 'decimals' };

export function parseDollarsToMinor(str: string): ParseResult {
  const trimmed = str.trim();
  if (trimmed === '') {
    return { success: false, error: 'required' };
  }
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { success: false, error: 'nan' };
  }
  const parts = trimmed.split('.');
  const wholePart = parts[0]!;
  const fracPart = parts[1] ?? '';
  if (fracPart.length > 2) {
    return { success: false, error: 'decimals' };
  }
  const cents = fracPart.padEnd(2, '0');
  const minor = Number(BigInt(wholePart) * 100n + BigInt(cents));
  return { success: true, minor };
}

export function ShippingPriceForm({ locale = 'en' }: ShippingPriceFormProps) {
  const router = useRouter();
  const t = useTranslations('admin');
  const tCommon = useTranslations('common');
  const tCatalog = useTranslations('catalog');
  const tStaff = useTranslations('staff');

  const [loading, setLoading] = useState(true);
  const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  const [initialData, setInitialData] = useState<ShippingPriceView | null>(null);

  const [flatRateInput, setFlatRateInput] = useState('4.99');
  const [freeOverEnabled, setFreeOverEnabled] = useState(true);
  const [freeOverInput, setFreeOverInput] = useState('50.00');
  const [rememberedFreeOverInput, setRememberedFreeOverInput] = useState('50.00');

  const [flatRateTouched, setFlatRateTouched] = useState(false);
  const [freeOverTouched, setFreeOverTouched] = useState(false);

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [pendingNavigationHref, setPendingNavigationHref] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadErrorCode(null);
    try {
      const data = await getShippingPrice();
      setInitialData(data);
      setFlatRateInput(minorToDollars(data.flatRateMinor));
      const hasFreeOver = data.freeOverMinor !== null;
      setFreeOverEnabled(hasFreeOver);
      const freeStr = data.freeOverMinor !== null ? minorToDollars(data.freeOverMinor) : '50.00';
      setFreeOverInput(freeStr);
      setRememberedFreeOverInput(freeStr);
      setFlatRateTouched(false);
      setFreeOverTouched(false);
      setConfirmDiscardOpen(false);
      setPendingNavigationHref(null);
    } catch (err: unknown) {
      if (err instanceof AdminApiError) {
        setLoadErrorCode(err.code);
      } else {
        setLoadErrorCode('UNKNOWN');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Validation
  const flatResult = useMemo(() => parseDollarsToMinor(flatRateInput), [flatRateInput]);
  const freeResult = useMemo(() => parseDollarsToMinor(freeOverInput), [freeOverInput]);

  let flatRateErrorKey: string | undefined;
  if (!flatResult.success) {
    if (flatResult.error === 'required') flatRateErrorKey = 'flatRateRequired';
    else if (flatResult.error === 'nan') flatRateErrorKey = 'flatRateNan';
    else if (flatResult.error === 'decimals') flatRateErrorKey = 'flatRateDecimals';
  } else if (flatResult.minor < 0) {
    flatRateErrorKey = 'flatRateNan';
  } else if (flatResult.minor > SHIPPING_FLAT_RATE_MAX_MINOR) {
    flatRateErrorKey = 'flatRateMax';
  }

  const isFlatRateValid = flatRateErrorKey === undefined;
  const flatMinor = flatResult.success && isFlatRateValid ? flatResult.minor : null;

  let freeOverErrorKey: string | undefined;
  if (freeOverEnabled) {
    if (!freeResult.success) {
      if (freeResult.error === 'required') freeOverErrorKey = 'freeOverRequired';
      else if (freeResult.error === 'nan') freeOverErrorKey = 'freeOverNan';
      else if (freeResult.error === 'decimals') freeOverErrorKey = 'freeOverDecimals';
    } else if (freeResult.minor < 1) {
      freeOverErrorKey = 'freeOverMin';
    } else if (freeResult.minor > SHIPPING_FREE_OVER_MAX_MINOR) {
      freeOverErrorKey = 'freeOverMax';
    }
  }

  const isFreeOverValid = !freeOverEnabled || freeOverErrorKey === undefined;
  const freeMinor = freeResult.success ? freeResult.minor : null;

  const flatRateError =
    flatRateTouched && flatRateErrorKey ? t(`shippingPrice.errors.${flatRateErrorKey}`) : undefined;

  const freeOverError =
    freeOverTouched && freeOverEnabled && freeOverErrorKey
      ? t(`shippingPrice.errors.${freeOverErrorKey}`)
      : undefined;

  // Dirty check
  const isDirty = useMemo(() => {
    if (!initialData) return false;
    if (flatMinor === null || flatMinor !== initialData.flatRateMinor) {
      if (flatRateInput !== minorToDollars(initialData.flatRateMinor)) return true;
    }
    const initialHasFreeOver = initialData.freeOverMinor !== null;
    if (freeOverEnabled !== initialHasFreeOver) return true;
    if (freeOverEnabled) {
      const initialFreeMinor = initialData.freeOverMinor;
      if (freeMinor === null || freeMinor !== initialFreeMinor) {
        if (
          freeOverInput !==
          (initialFreeMinor !== null ? minorToDollars(initialFreeMinor) : rememberedFreeOverInput)
        ) {
          return true;
        }
      }
    }
    return false;
  }, [
    initialData,
    flatMinor,
    flatRateInput,
    freeOverEnabled,
    freeMinor,
    freeOverInput,
    rememberedFreeOverInput,
  ]);

  const canSave =
    isDirty &&
    isFlatRateValid &&
    flatMinor !== null &&
    isFreeOverValid &&
    (!freeOverEnabled || freeMinor !== null) &&
    !saving;

  const isFormActive = !loading && loadErrorCode === null && initialData !== null;
  const isGuarded = isFormActive && isDirty;

  // Browser beforeunload unsaved changes guard
  useEffect(() => {
    if (!isGuarded) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isGuarded]);

  // In-app internal link navigation guard
  useEffect(() => {
    if (!isGuarded) return;

    const handleClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a');
      if (!anchor) return;

      const href = anchor.getAttribute('href');
      if (
        !href ||
        href.startsWith('#') ||
        href.startsWith('javascript:') ||
        anchor.target === '_blank'
      ) {
        return;
      }

      try {
        const targetUrl = new URL(anchor.href, window.location.href);
        if (
          targetUrl.origin === window.location.origin &&
          (targetUrl.pathname !== window.location.pathname ||
            targetUrl.search !== window.location.search)
        ) {
          e.preventDefault();
          e.stopPropagation();
          setPendingNavigationHref(href);
          setConfirmDiscardOpen(true);
        }
      } catch {
        // ignore invalid url
      }
    };

    document.addEventListener('click', handleClick, { capture: true });
    return () => {
      document.removeEventListener('click', handleClick, { capture: true });
    };
  }, [isGuarded]);

  // Close discard dialog when form is not guarded (e.g. error, loading, or clean)
  useEffect(() => {
    if (!isGuarded) {
      setConfirmDiscardOpen(false);
      setPendingNavigationHref(null);
    }
  }, [isGuarded]);

  const handleSwitchChange = (checked: boolean) => {
    setFreeOverEnabled(checked);
    if (checked) {
      setFreeOverInput(rememberedFreeOverInput || '50.00');
    }
  };

  const handleFreeOverChange = (val: string) => {
    setFreeOverInput(val);
    setRememberedFreeOverInput(val);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || !canSave || !initialData || flatMinor === null) return;
    if (freeOverEnabled && freeMinor === null) return;

    submittingRef.current = true;
    setSaving(true);
    try {
      const updated = await updateShippingPrice({
        flatRateMinor: flatMinor,
        freeOverMinor: freeOverEnabled ? freeMinor : null,
        expectedUpdatedAt: initialData.updatedAt,
      });
      setInitialData(updated);
      setFlatRateInput(minorToDollars(updated.flatRateMinor));
      setFreeOverEnabled(updated.freeOverMinor !== null);
      const freeStr =
        updated.freeOverMinor !== null
          ? minorToDollars(updated.freeOverMinor)
          : rememberedFreeOverInput;
      setFreeOverInput(freeStr);
      setRememberedFreeOverInput(freeStr);
      setFlatRateTouched(false);
      setFreeOverTouched(false);
      notify.saved(t('shippingPrice.saved'));
    } catch (err: unknown) {
      if (err instanceof AdminApiError && (err.status === 409 || err.code === 'CONFLICT')) {
        try {
          const fresh = await getShippingPrice();
          setInitialData(fresh);
          setFlatRateInput(minorToDollars(fresh.flatRateMinor));
          setFreeOverEnabled(fresh.freeOverMinor !== null);
          const freshFreeStr =
            fresh.freeOverMinor !== null ? minorToDollars(fresh.freeOverMinor) : '50.00';
          setFreeOverInput(freshFreeStr);
          setRememberedFreeOverInput(freshFreeStr);
          setFlatRateTouched(false);
          setFreeOverTouched(false);
          notify.error(t('shippingPrice.conflict'));
        } catch (reloadErr: unknown) {
          if (reloadErr instanceof AdminApiError) {
            setLoadErrorCode(reloadErr.code);
          } else {
            setLoadErrorCode('UNKNOWN');
          }
          setConfirmDiscardOpen(false);
          setPendingNavigationHref(null);
        }
      } else if (err instanceof AdminApiError) {
        if (err.code === 'OFFLINE') {
          notify.error(tCatalog('errors.offline'));
        } else if (err.code === 'FORBIDDEN') {
          notify.error(tCatalog('errors.forbidden'));
        } else if (err.code === 'RATE_LIMITED') {
          notify.error(tStaff('errors.rateLimited'));
        } else if (err.code === 'VALIDATION_ERROR') {
          notify.error(t('shippingPrice.errors.checkAmounts'));
        } else {
          notify.error(t('shippingPrice.errors.saveFailed'));
        }
      } else {
        notify.error(t('shippingPrice.errors.saveFailed'));
      }
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('shippingPrice.title')} description={t('shippingPrice.intro')} />
        <div className="max-w-2xl rounded-xl border border-border bg-card p-6 shadow-sm space-y-6">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-11 w-32" />
        </div>
      </div>
    );
  }

  if (loadErrorCode !== null || !initialData) {
    const isForbidden = loadErrorCode === 'FORBIDDEN';
    const isOffline = loadErrorCode === 'OFFLINE';
    const isRateLimited = loadErrorCode === 'RATE_LIMITED';

    let errorMsg = t('shippingPrice.errors.loadFailed');
    if (isForbidden) {
      errorMsg = t('shippingPrice.errors.forbiddenLoad');
    } else if (isOffline) {
      errorMsg = tCatalog('errors.offline');
    } else if (isRateLimited) {
      errorMsg = tStaff('errors.rateLimited');
    }

    return (
      <div className="space-y-6">
        <PageHeader title={t('shippingPrice.title')} description={t('shippingPrice.intro')} />
        <div className="max-w-2xl rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center space-y-4">
          <p className="text-sm text-destructive">{errorMsg}</p>
          {!isForbidden && (
            <Button variant="outline" size="sm" onClick={() => void loadData()}>
              {tCommon('retry')}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // Last updated attribution string
  const formattedTime = new Date(initialData.updatedAt).toLocaleString(locale);
  const byString = initialData.updatedBy?.email
    ? t('shippingPrice.lastUpdatedBy', { email: initialData.updatedBy.email })
    : '';
  const lastUpdatedText = t('shippingPrice.lastUpdated', { time: formattedTime, by: byString });

  // Preview computation
  let previewText = '';
  if (isFlatRateValid && flatMinor !== null) {
    const flatDisplay =
      flatMinor === 0 ? t('shippingPrice.free') : formatMoney(flatMinor, 'USD', locale);
    if (freeOverEnabled && isFreeOverValid && freeMinor !== null) {
      const underAmount = Math.max(0, freeMinor - 1);
      const underDisplay = formatMoney(underAmount, 'USD', locale);
      const thresholdDisplay = formatMoney(freeMinor, 'USD', locale);
      previewText = t('shippingPrice.previewWithFree', {
        under: underDisplay,
        flat: flatDisplay,
        threshold: thresholdDisplay,
      });
    } else {
      previewText = t('shippingPrice.previewNoFree', {
        sample: formatMoney(5000, 'USD', locale),
        flat: flatDisplay,
      });
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('shippingPrice.title')} description={t('shippingPrice.intro')} />

      <div className="max-w-2xl">
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-border bg-card p-4 sm:p-6 shadow-sm space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4 border-b border-border pb-4">
            <h2 className="text-lg font-semibold">{t('shippingPrice.cardTitle')}</h2>
            <span className="text-xs text-muted-foreground">{lastUpdatedText}</span>
          </div>

          {/* Flat rate input */}
          <Field
            label={t('shippingPrice.flatRateLabel')}
            htmlFor="flat-rate"
            hint={t('shippingPrice.flatRateHelp')}
            error={flatRateError}
          >
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted-foreground text-sm font-medium">
                $
              </span>
              <Input
                id="flat-rate"
                name="flatRate"
                type="text"
                inputMode="decimal"
                value={flatRateInput}
                onChange={(e) => setFlatRateInput(e.target.value)}
                onBlur={() => setFlatRateTouched(true)}
                disabled={saving}
                className="h-11 min-h-[44px] pl-7 text-base sm:text-sm"
                placeholder="4.99"
                aria-invalid={flatRateError !== undefined}
              />
            </div>
          </Field>

          {/* Free over toggle switch */}
          <div className="space-y-4 rounded-lg border border-border/70 bg-muted/30 p-4">
            <label
              htmlFor="free-over-switch"
              className="flex items-start gap-3 cursor-pointer min-h-[44px] py-1 select-none"
            >
              <Switch
                id="free-over-switch"
                checked={freeOverEnabled}
                onCheckedChange={handleSwitchChange}
                disabled={saving}
                wrappedInLabel
                className="mt-0.5"
              />
              <div className="flex flex-col">
                <span className="text-sm font-medium leading-none">
                  {t('shippingPrice.freeOverSwitch')}
                </span>
                <span className="mt-1.5 text-xs text-muted-foreground">
                  {t('shippingPrice.freeOverSwitchHelp')}
                </span>
              </div>
            </label>

            {/* Free over threshold input (visible when enabled) */}
            {freeOverEnabled ? (
              <Field
                label={t('shippingPrice.freeOverAmountLabel')}
                htmlFor="free-over-amount"
                hint={t('shippingPrice.freeOverAmountHelp')}
                error={freeOverError}
                className="pt-2"
              >
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted-foreground text-sm font-medium">
                    $
                  </span>
                  <Input
                    id="free-over-amount"
                    name="freeOverAmount"
                    type="text"
                    inputMode="decimal"
                    value={freeOverInput}
                    onChange={(e) => handleFreeOverChange(e.target.value)}
                    onBlur={() => setFreeOverTouched(true)}
                    disabled={saving}
                    className="h-11 min-h-[44px] pl-7 text-base sm:text-sm"
                    placeholder="50.00"
                    aria-invalid={freeOverError !== undefined}
                  />
                </div>
              </Field>
            ) : null}
          </div>

          {/* Pricing Preview Box */}
          {previewText ? (
            <div className="rounded-lg border border-border/80 bg-muted/40 p-4 space-y-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t('shippingPrice.previewTitle')}
              </span>
              <p className="text-sm font-medium text-foreground">{previewText}</p>
            </div>
          ) : null}

          {/* Form Actions */}
          <div className="flex items-center justify-end pt-2">
            <Button
              type="submit"
              disabled={!canSave}
              className="h-11 min-h-[44px] px-6 text-sm font-medium"
            >
              {saving ? (
                <>
                  <Spinner className="mr-2 size-4" />
                  {t('shippingPrice.saving')}
                </>
              ) : (
                t('shippingPrice.save')
              )}
            </Button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title={t('form.discardTitle')}
        message={t('form.discardMessage')}
        confirmLabel={t('form.discardConfirm')}
        cancelLabel={t('actions.cancel')}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          if (pendingNavigationHref) {
            router.push(pendingNavigationHref);
          }
        }}
      />
    </div>
  );
}
