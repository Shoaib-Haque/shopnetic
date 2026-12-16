'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { SHIPPING_FLAT_RATE_MAX_MINOR, type ShippingSettingsView } from '@shopnetic/contracts';
import { Button, Field, Input, notify } from '@shopnetic/ui';
import { minorToDollars } from '@/lib/dollars';
import { updateShippingSettings } from './api';
import { gramsToKg, parseAmount, parseKg, shippingError } from './zone-form';

/** What is not per zone. Mounted again (by key) when the saved values change. */
export function ShippingSettingsForm({
  settings,
  locale,
  onSaved,
  onStale,
}: {
  settings: ShippingSettingsView;
  locale: string;
  onSaved: (settings: ShippingSettingsView) => void;
  onStale: () => void;
}) {
  const t = useTranslations('shipping');
  const [pickup, setPickup] = useState(minorToDollars(settings.returnPickupMinor));
  const [weight, setWeight] = useState(gramsToKg(settings.defaultWeightG));
  const [saving, setSaving] = useState(false);
  const working = useRef(false);

  const returnPickupMinor = parseAmount(pickup, SHIPPING_FLAT_RATE_MAX_MINOR);
  const defaultWeightG = parseKg(weight);
  const changed =
    returnPickupMinor !== settings.returnPickupMinor || defaultWeightG !== settings.defaultWeightG;
  const valid = typeof returnPickupMinor === 'number' && defaultWeightG !== null;

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!valid || !changed || working.current) return;
    working.current = true;
    setSaving(true);
    try {
      onSaved(
        await updateShippingSettings({
          returnPickupMinor,
          defaultWeightG,
          expectedUpdatedAt: settings.updatedAt,
        }),
      );
      notify.saved(t('settings.saved'));
    } catch (err) {
      const { key, taken } = shippingError(err);
      notify.error(t(`errors.${key}`, { taken }));
      if (key === 'stale') onStale();
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6"
    >
      <div>
        <h2 className="text-lg font-semibold">{t('settings.title')}</h2>
        <p className="text-xs text-muted-foreground">
          {t(settings.updatedBy?.email ? 'settings.changedBy' : 'settings.changed', {
            time: new Date(settings.updatedAt).toLocaleString(locale),
            email: settings.updatedBy?.email ?? '',
          })}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('settings.returnPickup')}
          htmlFor="return-pickup"
          hint={t('settings.returnPickupHint')}
          error={
            typeof returnPickupMinor === 'string' ? t(`errors.${returnPickupMinor}`) : undefined
          }
        >
          <Input
            id="return-pickup"
            className="h-11"
            inputMode="decimal"
            value={pickup}
            disabled={saving}
            onChange={(e) => setPickup(e.target.value)}
          />
        </Field>
        <Field
          label={t('settings.defaultWeight')}
          htmlFor="default-weight"
          hint={t('settings.defaultWeightHint')}
          error={defaultWeightG === null ? t('errors.weightInvalid') : undefined}
        >
          <Input
            id="default-weight"
            className="h-11"
            inputMode="decimal"
            value={weight}
            disabled={saving}
            onChange={(e) => setWeight(e.target.value)}
          />
        </Field>
      </div>
      <div className="flex justify-end">
        <Button type="submit" className="min-h-11" loading={saving} disabled={!valid || !changed}>
          {t('save')}
        </Button>
      </div>
    </form>
  );
}
