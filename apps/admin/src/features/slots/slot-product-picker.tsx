'use client';

import { useTranslations } from 'next-intl';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { AsyncMultiSelect, Button, DUMMY_MEDIA_PLACEHOLDER, StatusBadge } from '@shopnetic/ui';
import { listProductMedia, listProductsPage } from '@/features/catalog/products/api';
import { moved } from './slot-order';

export interface PickedProduct {
  id: string;
  title: string;
  imageUrl: string | null;
  /** `null` until the item is saved: only the API knows offers and stock. */
  canShow: boolean | null;
}

/** Hand-picked products with a preview, in the order buyers will see them. */
export function SlotProductPicker({
  id,
  value,
  max,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  value: readonly PickedProduct[];
  max: number;
  disabled: boolean;
  invalid: boolean;
  onChange: (change: (prev: readonly PickedProduct[]) => PickedProduct[]) => void;
}) {
  const t = useTranslations('slots.form');

  async function addImage(productId: string): Promise<void> {
    const media = await listProductMedia(productId).catch(() => []);
    const url = media.find((m) => m.kind === 'image' && m.status === 'active')?.url;
    if (url) {
      onChange((prev) => prev.map((p) => (p.id === productId ? { ...p, imageUrl: url } : p)));
    }
  }

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ol className="divide-y rounded-md border" aria-label={t('products')}>
          {value.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 p-2">
              <img
                src={p.imageUrl ?? DUMMY_MEDIA_PLACEHOLDER}
                alt=""
                className="size-10 shrink-0 rounded object-contain"
              />
              <span className="min-w-0 flex-1 break-words text-sm">{p.title}</span>
              {p.canShow === false && <StatusBadge tone="warning">{t('cannotShow')}</StatusBadge>}
              {!disabled && (
                <span className="flex shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('productUp', { name: p.title })}
                    disabled={i === 0}
                    onClick={() => onChange((prev) => moved(prev, i, i - 1))}
                  >
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('productDown', { name: p.title })}
                    disabled={i === value.length - 1}
                    onClick={() => onChange((prev) => moved(prev, i, i + 1))}
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t('productRemove', { name: p.title })}
                    onClick={() => onChange((prev) => prev.filter((x) => x.id !== p.id))}
                  >
                    <X className="size-4" aria-hidden="true" />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      <AsyncMultiSelect
        id={id}
        hideChips
        disabled={disabled}
        invalid={invalid}
        max={max}
        value={value.map((p) => ({ id: p.id, label: p.title }))}
        onChange={(next) => {
          const ids = new Set(value.map((p) => p.id));
          const added = next.filter((o) => !ids.has(o.id));
          const kept = new Set(next.map((o) => o.id));
          onChange((prev) => [
            ...prev.filter((p) => kept.has(p.id)),
            ...added.map((o) => ({ id: o.id, title: o.label, imageUrl: null, canShow: null })),
          ]);
          for (const o of added) void addImage(o.id);
        }}
        loadOptions={async (q) =>
          (
            await listProductsPage({ status: 'active', ...(q ? { q } : {}), limit: 20 })
          ).products.map((p) => ({ id: p.id, label: p.title.en ?? p.slug, sublabel: p.slug }))
        }
        labels={{
          add: t('addProduct'),
          searchPlaceholder: t('searchProducts'),
          empty: t('picker.empty'),
          loading: t('picker.loading'),
          error: t('picker.error'),
          remove: (name) => t('productRemove', { name }),
        }}
      />
    </div>
  );
}
