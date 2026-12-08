'use client';

import { useTranslations } from 'next-intl';
import {
  WAREHOUSE_CITY_MAX,
  WAREHOUSE_LINE1_MAX,
  WAREHOUSE_LINE2_MAX,
  WAREHOUSE_POSTAL_MAX,
  WAREHOUSE_STATE_MAX,
} from '@shopnetic/contracts';
import { Field, Input } from '@shopnetic/ui';
import { CountryCombobox } from '../warehouses/country-combobox';
import type {
  BusinessAddressDraft,
  BusinessAddressErrorKey,
  BusinessAddressField,
} from './business-address';

interface BusinessAddressFieldsProps {
  idPrefix: string;
  value: BusinessAddressDraft;
  onChange: (patch: Partial<BusinessAddressDraft>) => void;
  errors: Partial<Record<BusinessAddressField, BusinessAddressErrorKey>>;
  disabled?: boolean;
}

/** The business address inputs (plan/46 INV-D11), used in onboarding and shop settings. */
export function BusinessAddressFields({
  idPrefix,
  value,
  onChange,
  errors,
  disabled = false,
}: BusinessAddressFieldsProps) {
  const t = useTranslations('businessAddress');
  const err = (f: BusinessAddressField) => {
    const k = errors[f];
    return k ? t(`err.${k}`) : undefined;
  };
  const id = (f: string) => `${idPrefix}-${f}`;

  return (
    <div className="space-y-3">
      <Field label={t('country')} htmlFor={id('country')} error={err('country')}>
        <CountryCombobox
          id={id('country')}
          value={value.country}
          onChange={(country) => onChange({ country })}
          disabled={disabled}
          invalid={Boolean(errors.country)}
          placeholder={t('selectCountry')}
          searchPlaceholder={t('searchCountry')}
          emptyText={t('noCountries')}
        />
      </Field>
      <Field label={t('line1')} htmlFor={id('line1')} error={err('line1')}>
        <Input
          id={id('line1')}
          data-testid={id('line1')}
          value={value.line1}
          maxLength={WAREHOUSE_LINE1_MAX}
          placeholder={t('line1Placeholder')}
          onChange={(e) => onChange({ line1: e.target.value })}
          disabled={disabled}
          invalid={Boolean(errors.line1)}
        />
      </Field>
      <Field label={t('line2')} htmlFor={id('line2')} error={err('line2')}>
        <Input
          id={id('line2')}
          data-testid={id('line2')}
          value={value.line2}
          maxLength={WAREHOUSE_LINE2_MAX}
          placeholder={t('line2Placeholder')}
          onChange={(e) => onChange({ line2: e.target.value })}
          disabled={disabled}
          invalid={Boolean(errors.line2)}
        />
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('city')} htmlFor={id('city')} error={err('city')}>
          <Input
            id={id('city')}
            data-testid={id('city')}
            value={value.city}
            maxLength={WAREHOUSE_CITY_MAX}
            onChange={(e) => onChange({ city: e.target.value })}
            disabled={disabled}
            invalid={Boolean(errors.city)}
          />
        </Field>
        <Field label={t('state')} htmlFor={id('state')} error={err('state')}>
          <Input
            id={id('state')}
            data-testid={id('state')}
            value={value.state}
            maxLength={WAREHOUSE_STATE_MAX}
            onChange={(e) => onChange({ state: e.target.value })}
            disabled={disabled}
            invalid={Boolean(errors.state)}
          />
        </Field>
      </div>
      <Field label={t('postalCode')} htmlFor={id('postalCode')} error={err('postalCode')}>
        <Input
          id={id('postalCode')}
          data-testid={id('postalCode')}
          value={value.postalCode}
          maxLength={WAREHOUSE_POSTAL_MAX}
          onChange={(e) => onChange({ postalCode: e.target.value })}
          disabled={disabled}
          invalid={Boolean(errors.postalCode)}
        />
      </Field>
    </div>
  );
}
