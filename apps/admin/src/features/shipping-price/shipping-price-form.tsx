'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  SHIPPING_FLAT_RATE_MAX_MINOR,
  SHIPPING_FREE_OVER_MAX_MINOR,
  type ShippingPriceView,
} from '@shopnetic/contracts';
import { Button, Field, Input, Skeleton, Spinner, Switch, notify } from '@shopnetic/ui';
import { PageHeader } from '@/components/crud/page-header';
import { AdminApiError } from '@/features/admin-api/client';
import { getShippingPrice, updateShippingPrice } from './api';

export interface ShippingPriceFormProps {
  locale?: string;
}

function minorToDollars(minor: number): string {
  return (minor / 100).toFixed(2);
}

function parseDollarsToMinor(str: string): number | null {
  const trimmed = str.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const num = parseFloat(trimmed);
  if (isNaN(num)) return null;
  return Math.round(num * 100);
}

export function ShippingPriceForm({ locale = 'en' }: ShippingPriceFormProps) {
  const t = useTranslations('admin');
  const tCommon = useTranslations('common');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  const [initialData, setInitialData] = useState<ShippingPriceView | null>(null);

  const [flatRateInput, setFlatRateInput] = useState('4.99');
  const [freeOverEnabled, setFreeOverEnabled] = useState(true);
  const [freeOverInput, setFreeOverInput] = useState('50.00');
  const [rememberedFreeOverInput, setRememberedFreeOverInput] = useState('50.00');

  const [flatRateTouched, setFlatRateTouched] = useState(false);
  const [freeOverTouched, setFreeOverTouched] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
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
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Validation
  const flatMinor = useMemo(() => parseDollarsToMinor(flatRateInput), [flatRateInput]);
  const isFlatRateValid =
    flatMinor !== null && flatMinor >= 0 && flatMinor <= SHIPPING_FLAT_RATE_MAX_MINOR;

  const freeMinor = useMemo(() => parseDollarsToMinor(freeOverInput), [freeOverInput]);
  const isFreeOverValid =
    !freeOverEnabled ||
    (freeMinor !== null && freeMinor >= 1 && freeMinor <= SHIPPING_FREE_OVER_MAX_MINOR);

  const flatRateError =
    flatRateTouched && !isFlatRateValid ? t('shippingPrice.errors.flatRateInvalid') : undefined;

  const freeOverError =
    freeOverTouched && freeOverEnabled && !isFreeOverValid
      ? t('shippingPrice.errors.freeOverInvalid')
      : undefined;

  // Dirty check
  const isDirty = useMemo(() => {
    if (!initialData) return false;
    if (flatMinor !== initialData.flatRateMinor) return true;
    if (freeOverEnabled !== (initialData.freeOverMinor !== null)) return true;
    if (freeOverEnabled && freeMinor !== initialData.freeOverMinor) return true;
    return false;
  }, [initialData, flatMinor, freeOverEnabled, freeMinor]);

  const canSave = isDirty && isFlatRateValid && isFreeOverValid && !saving;

  // Unsaved changes guard
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [isDirty]);

  const handleSwitchChange = (checked: boolean) => {
    setFreeOverEnabled(checked);
    if (checked) {
      // Restore typed amount
      setFreeOverInput(rememberedFreeOverInput || '50.00');
    }
  };

  const handleFreeOverChange = (val: string) => {
    setFreeOverInput(val);
    setRememberedFreeOverInput(val);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || !initialData || flatMinor === null) return;
    if (freeOverEnabled && freeMinor === null) return;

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
        notify.error(t('shippingPrice.conflict'));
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
        } catch {
          // ignore refetch error; user can reload
        }
      } else {
        notify.error(t('shippingPrice.errors.saveFailed'));
      }
    } finally {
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

  if (loadError || !initialData) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('shippingPrice.title')} description={t('shippingPrice.intro')} />
        <div className="max-w-2xl rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center space-y-4">
          <p className="text-sm text-destructive">{t('shippingPrice.errors.loadFailed')}</p>
          <Button variant="outline" size="sm" onClick={() => void loadData()}>
            {tCommon('retry')}
          </Button>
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
    const flatDisplay = flatMinor === 0 ? 'free' : `$${(flatMinor / 100).toFixed(2)}`;
    if (freeOverEnabled && isFreeOverValid && freeMinor !== null) {
      const underAmount = Math.max(0, freeMinor - 1);
      const underDisplay = `$${(underAmount / 100).toFixed(2)}`;
      const thresholdDisplay = `$${(freeMinor / 100).toFixed(2)}`;
      previewText = t('shippingPrice.previewWithFree', {
        under: underDisplay,
        flat: flatDisplay,
        threshold: thresholdDisplay,
      });
    } else {
      previewText = t('shippingPrice.previewNoFree', {
        sample: '$50.00',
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
          <div className="flex items-center justify-between border-b border-border pb-4">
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
    </div>
  );
}
