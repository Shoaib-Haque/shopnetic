'use client';

import { useTranslations } from 'next-intl';
import { AsyncMultiSelect, type AsyncMultiSelectOption } from '@shopnetic/ui';
import { listProductsPage } from '@/features/catalog/products/api';

/** One active product, searched on the server (hide a product, "Why is this suggested?"). */
export function ProductPick({
  id,
  value,
  onChange,
  disabled,
  invalid,
}: {
  id: string;
  value: AsyncMultiSelectOption | null;
  onChange: (next: AsyncMultiSelectOption | null) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const t = useTranslations('suggestions.picker');
  return (
    <AsyncMultiSelect
      id={id}
      max={1}
      disabled={disabled ?? false}
      invalid={invalid ?? false}
      value={value ? [value] : []}
      onChange={(next) => onChange(next[next.length - 1] ?? null)}
      loadOptions={async (q) =>
        (await listProductsPage({ status: 'active', ...(q ? { q } : {}), limit: 20 })).products.map(
          (p) => ({ id: p.id, label: p.title.en ?? p.slug, sublabel: p.slug }),
        )
      }
      labels={{
        add: t('choose'),
        searchPlaceholder: t('search'),
        empty: t('empty'),
        loading: t('loading'),
        error: t('error'),
        remove: (name) => t('remove', { name }),
      }}
    />
  );
}
