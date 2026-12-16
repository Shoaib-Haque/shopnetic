'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  POSTAL_CODE_US_REGEX,
  SHIPPING_FREE_OVER_MAX_MINOR,
  US_STATES,
  formatMoney,
  resolveZone,
  usStateSchema,
  zonePrice,
  type ShippingZoneView,
} from '@shopnetic/contracts';
import {
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@shopnetic/ui';
import { parseAmount, parseKg } from './zone-form';

/** The saved zones with the same two functions checkout uses (plan/50 SH-T7). */
export function ZonePreview({ zones, locale }: { zones: ShippingZoneView[]; locale: string }) {
  const t = useTranslations('shipping.preview');
  const tErrors = useTranslations('shipping.errors');
  const [state, setState] = useState<string>('NY');
  const [postalCode, setPostalCode] = useState('');
  const [kg, setKg] = useState('1');
  const [items, setItems] = useState('20.00');

  const usState = usStateSchema.safeParse(state);
  const weightG = parseKg(kg);
  const itemsMinor = parseAmount(items, SHIPPING_FREE_OVER_MAX_MINOR);
  const zipOk = POSTAL_CODE_US_REGEX.test(postalCode.trim());
  const ready = usState.success && zipOk && weightG !== null && typeof itemsMinor === 'number';
  const zone = ready ? resolveZone({ state: usState.data, postalCode }, zones) : null;
  const money = (minor: number | bigint): string => formatMoney(Number(minor), 'USD', locale);

  let result = t('incomplete');
  if (zone && ready) {
    const { feeMinor, fullFeeMinor } = zonePrice(
      {
        baseFeeMinor: BigInt(zone.baseFeeMinor),
        baseWeightG: zone.baseWeightG,
        extraKgMinor: BigInt(zone.extraKgMinor),
        freeOverMinor: zone.freeOverMinor === null ? null : BigInt(zone.freeOverMinor),
      },
      weightG,
      BigInt(itemsMinor),
    );
    if (!zone.delivers) result = t('notDelivered', { zone: zone.name });
    else {
      const values = { zone: zone.name, min: zone.daysMin, max: zone.daysMax };
      result =
        feeMinor < fullFeeMinor
          ? t('free', { ...values, fee: money(fullFeeMinor) })
          : t('fee', { ...values, fee: money(feeMinor) });
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('intro')}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('state')} htmlFor="preview-state">
          <Select value={state} onValueChange={setState}>
            <SelectTrigger id="preview-state" className="h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {US_STATES.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          label={t('zip')}
          htmlFor="preview-zip"
          error={postalCode !== '' && !zipOk ? tErrors('zipCode') : undefined}
        >
          <Input
            id="preview-zip"
            className="h-11"
            inputMode="numeric"
            placeholder="10001"
            value={postalCode}
            onChange={(e) => setPostalCode(e.target.value)}
          />
        </Field>
        <Field
          label={t('weight')}
          htmlFor="preview-weight"
          error={weightG === null ? tErrors('weightInvalid') : undefined}
        >
          <Input
            id="preview-weight"
            className="h-11"
            inputMode="decimal"
            value={kg}
            onChange={(e) => setKg(e.target.value)}
          />
        </Field>
        <Field
          label={t('items')}
          htmlFor="preview-items"
          error={typeof itemsMinor === 'string' ? tErrors(itemsMinor) : undefined}
        >
          <Input
            id="preview-items"
            className="h-11"
            inputMode="decimal"
            value={items}
            onChange={(e) => setItems(e.target.value)}
          />
        </Field>
      </div>
      <p aria-live="polite" className="rounded-lg bg-muted/40 p-3 text-sm font-medium">
        {result}
      </p>
    </section>
  );
}
