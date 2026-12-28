'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  SLOT_AISLE_PRODUCTS_MAX,
  SLOT_FEATURED_PRODUCTS_MAX,
  SLOT_RAIL_PRODUCTS_MAX,
  aisleColorTokenSchema,
  slotItemCreateBodySchema,
  type AdminSlotItem,
  type AisleColorTokenDto,
  type SlotImageKind,
  type SlotItemCreateBody,
  type SlotKind,
  type SlotTargetKind,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toDatetimeLocal,
  toIsoFromLocal,
  type AsyncMultiSelectOption,
} from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { AdminApiError } from '@/features/admin-api/client';
import { listCampaigns } from '@/features/campaigns/api';
import { BannerUploadField } from '@/features/campaigns/banner-upload-field';
import { listCategories, listCategoriesPage } from '@/features/catalog/categories/api';
import { createSlotItem, requestSlotImageUploadUrl, updateSlotItem } from './api';
import { slotError } from './slot-errors';
import { SlotProductPicker, type PickedProduct } from './slot-product-picker';

/** What each slot can point to (plan/49 CM-T42). */
const TARGETS: Record<SlotKind, readonly [SlotTargetKind, ...SlotTargetKind[]]> = {
  home_hero: ['campaign', 'category', 'url'],
  home_aisle: ['products', 'category'],
  home_rail: ['products', 'category', 'campaign'],
  category_banner: ['campaign', 'category', 'url'],
  search_featured: ['products'],
};

const MAX_PRODUCTS: Partial<Record<SlotKind, number>> = {
  home_aisle: SLOT_AISLE_PRODUCTS_MAX,
  home_rail: SLOT_RAIL_PRODUCTS_MAX,
};
const PRODUCTS_HINT = {
  home_aisle: 'productsHintAisle',
  home_rail: 'productsHintRail',
  home_hero: 'productsHintFeatured',
  category_banner: 'productsHintFeatured',
  search_featured: 'productsHintFeatured',
} as const satisfies Record<SlotKind, string>;

const IMAGE_FIELDS = {
  desktop: { key: 'imageKey', url: 'imageUrl' },
  mobile: { key: 'imageMobileKey', url: 'imageMobileUrl' },
  panel: { key: 'panelImageKey', url: 'panelImageUrl' },
} as const satisfies Record<SlotImageKind, { key: keyof Values; url: keyof Values }>;

/** Radix has no empty value; this stands for "no colour: show it as a strip". */
const NO_COLOUR = 'none';

interface Values {
  targetKind: SlotTargetKind;
  campaign: AsyncMultiSelectOption[];
  targetCategory: AsyncMultiSelectOption[];
  products: PickedProduct[];
  targetUrl: string;
  title: string;
  imageKey: string | null;
  imageUrl: string | null;
  imageMobileKey: string | null;
  imageMobileUrl: string | null;
  colorToken: AisleColorTokenDto | null;
  panelImageKey: string | null;
  panelImageUrl: string | null;
  category: AsyncMultiSelectOption[];
  keywords: string;
  startsAt: string;
  endsAt: string;
}

const option = (id: string | null, name: string | undefined): AsyncMultiSelectOption[] =>
  id === null ? [] : [{ id, label: name ?? id }];

const emptyValues = (slot: SlotKind, category: AsyncMultiSelectOption | undefined): Values => ({
  targetKind: TARGETS[slot][0],
  campaign: [],
  targetCategory: [],
  products: [],
  targetUrl: '',
  title: '',
  imageKey: null,
  imageUrl: null,
  imageMobileKey: null,
  imageMobileUrl: null,
  colorToken: null,
  panelImageKey: null,
  panelImageUrl: null,
  category: category ? [category] : [],
  keywords: '',
  startsAt: toDatetimeLocal(new Date().toISOString()),
  endsAt: '',
});

const valuesOf = (i: AdminSlotItem): Values => ({
  targetKind: i.targetKind,
  campaign: option(i.targetCampaignId, i.targetName?.en),
  targetCategory: option(i.targetCategoryId, i.targetName?.en),
  products: i.targetProducts.map((p) => ({
    id: p.id,
    title: p.title.en ?? p.id,
    imageUrl: p.imageUrl,
    canShow: p.canShow,
  })),
  targetUrl: i.targetUrl ?? '',
  title: i.title?.en ?? '',
  // Only the item's own images: a campaign's banner is a fallback, not an upload.
  imageKey: i.imageKey,
  imageUrl: i.imageKey ? i.imageUrl : null,
  imageMobileKey: i.imageMobileKey,
  imageMobileUrl: i.imageMobileKey ? i.imageMobileUrl : null,
  colorToken: i.colorToken,
  panelImageKey: i.panelImageKey,
  panelImageUrl: i.panelImageUrl,
  category: option(i.categoryId, i.categoryName?.en),
  keywords: i.keywords.join(', '),
  startsAt: toDatetimeLocal(i.startsAt),
  endsAt: i.endsAt ? toDatetimeLocal(i.endsAt) : '',
});

function bodyOf(v: Values, slot: SlotKind, item: AdminSlotItem | null): Record<string, unknown> {
  // An untouched date goes back as it was stored: the input only knows minutes.
  const date = (local: string, stored: string | null | undefined): string | null =>
    stored && toDatetimeLocal(stored) === local ? stored : local ? toIsoFromLocal(local) : null;
  const to = (kind: SlotTargetKind): boolean => v.targetKind === kind;
  const hasImage = slot === 'home_hero' || slot === 'category_banner';
  // A home panel's best sellers are those of its own department (plan/54 SR-T11).
  const targetCategory = slot === 'home_aisle' ? v.category : v.targetCategory;
  return {
    slot,
    targetKind: v.targetKind,
    targetCampaignId: to('campaign') ? (v.campaign[0]?.id ?? null) : null,
    targetCategoryId: to('category') ? (targetCategory[0]?.id ?? null) : null,
    targetProductIds: to('products') ? v.products.map((p) => p.id) : [],
    targetUrl: to('url') ? v.targetUrl : null,
    title: v.title.trim() ? { ...item?.title, en: v.title.trim() } : null,
    imageKey: hasImage ? v.imageKey : null,
    imageMobileKey: hasImage ? v.imageMobileKey : null,
    colorToken: slot === 'home_hero' ? v.colorToken : null,
    panelImageKey: slot === 'home_hero' ? v.panelImageKey : null,
    categoryId: v.category[0]?.id ?? null,
    keywords: slot === 'search_featured' ? v.keywords.split(',') : [],
    startsAt: date(v.startsAt, item?.startsAt),
    endsAt: date(v.endsAt, item?.endsAt),
  };
}

/** Create, edit or (once ended) view one slot item (plan/49 CM-T50). Mount it only while open. */
export function SlotFormModal({
  slot,
  item,
  category,
  onClose,
  onSaved,
}: {
  slot: SlotKind;
  item: AdminSlotItem | null;
  /** Preset for a new item, from the category's "Banner" action. */
  category?: AsyncMultiSelectOption | undefined;
  onClose: () => void;
  onSaved: (saved: AdminSlotItem) => void;
}) {
  const t = useTranslations('slots.form');
  const ts = useTranslations('slots');
  const [initial] = useState(() => (item ? valuesOf(item) : emptyValues(slot, category)));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const readOnly = item?.state === 'ended';
  const hasImage = slot === 'home_hero' || slot === 'category_banner';
  const isAisle = slot === 'home_aisle';
  const maxProducts = MAX_PRODUCTS[slot] ?? SLOT_FEATURED_PRODUCTS_MAX;

  const set = (change: Partial<Values>): void => {
    setValues((prev) => ({ ...prev, ...change }));
    setErrors({});
    setFormError(null);
  };

  function showErrors(fields: string[]): void {
    const next: Record<string, string> = {};
    for (const path of fields) {
      const field = path.split(/[._]/)[0] ?? path;
      // "A banner cannot point to its own category" and similar have their own text.
      const own =
        field === 'targetCategoryId' && values.targetCategory.length > 0 && path === field
          ? 'targetCategoryId_self'
          : isAisle && path === 'categoryId'
            ? 'categoryId_not_department'
            : path;
      const key = `errors.${own}`;
      next[field] ??= t(t.has(key) ? key : `errors.${field}`);
    }
    setErrors(next);
    setFormError(ts('errors.fix'));
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (saving || readOnly) return;
    const parsed = slotItemCreateBodySchema.safeParse(bodyOf(values, slot, item));
    if (!parsed.success) {
      showErrors(parsed.error.issues.map((i) => String(i.path[0])));
      return;
    }
    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      onSaved(await save(parsed.data));
    } catch (err) {
      const fields = err instanceof AdminApiError ? err.details?.errors : undefined;
      if (err instanceof AdminApiError && err.code === 'VALIDATION_ERROR' && fields?.length) {
        showErrors(fields.map((f) => `${f.field}_${f.rule}`));
      } else {
        const { key, items } = slotError(err);
        setFormError(ts(`errors.${key}`, { items }));
      }
      setSaving(false);
    }
  }

  const save = (body: SlotItemCreateBody): Promise<AdminSlotItem> =>
    item
      ? updateSlotItem(item.id, { ...body, expectedUpdatedAt: item.updatedAt })
      : createSlotItem(body);

  const picker = (
    field: 'campaign' | 'targetCategory' | 'category',
    errorField: string,
    loadOptions: (q: string) => Promise<AsyncMultiSelectOption[]>,
    hint?: string,
  ) => (
    <Field
      label={t(isAisle ? 'department' : field)}
      htmlFor={`slot-${field}`}
      error={errors[errorField]}
      hint={hint}
    >
      <AsyncMultiSelect
        id={`slot-${field}`}
        max={1}
        value={values[field]}
        disabled={readOnly}
        invalid={errors[errorField] !== undefined}
        onChange={(next) => set({ [field]: next })}
        loadOptions={loadOptions}
        labels={{
          add: t('picker.choose'),
          searchPlaceholder: t('picker.search'),
          empty: t('picker.empty'),
          loading: t('picker.loading'),
          error: t('picker.error'),
          remove: (label) => t('picker.remove', { label }),
        }}
      />
    </Field>
  );

  const textField = (
    field: 'targetUrl' | 'title' | 'keywords' | 'startsAt' | 'endsAt',
    hint?: string,
    type = 'text',
  ) => (
    <Field
      label={t(isAisle && field === 'title' ? 'headline' : field)}
      htmlFor={`slot-${field}`}
      error={errors[field]}
      hint={hint}
    >
      <Input
        id={`slot-${field}`}
        type={type}
        value={values[field]}
        disabled={readOnly}
        aria-invalid={errors[field] !== undefined}
        onChange={(e) => set({ [field]: e.target.value })}
      />
    </Field>
  );

  const image = (which: SlotImageKind) => {
    const { key, url } = IMAGE_FIELDS[which];
    return (
      <BannerUploadField
        slot={which}
        previewUrl={values[url]}
        serverError={errors[key]}
        requestUpload={(file) =>
          requestSlotImageUploadUrl({ ...file, ...(item ? { itemId: item.id } : {}) })
        }
        onUploaded={(fileKey, previewUrl) => set({ [key]: fileKey, [url]: previewUrl })}
        onRemove={() => set({ [key]: null, [url]: null })}
      />
    );
  };

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(readOnly ? 'viewTitle' : item ? 'editTitle' : 'createTitle', {
        slot: ts(`tabs.${slot}`),
      })}
      onSubmit={(e) => void submit(e)}
      submitting={saving}
      submitLabel={ts('save')}
      readOnly={readOnly}
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      size="lg"
    >
      <fieldset disabled={readOnly} className="contents">
        {formError && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {formError}
          </p>
        )}

        {slot === 'category_banner' && picker('category', 'categoryId', loadCategories)}

        {isAisle && picker('category', 'categoryId', loadDepartments)}

        {TARGETS[slot].length > 1 && (
          <Field
            label={t(isAisle ? 'aisleProducts' : 'targetKind')}
            htmlFor="slot-targetKind"
            error={errors.targetKind}
          >
            <Select
              value={values.targetKind}
              disabled={readOnly}
              onValueChange={(v) =>
                set({ targetKind: TARGETS[slot].find((k) => k === v) ?? values.targetKind })
              }
            >
              <SelectTrigger id="slot-targetKind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TARGETS[slot].map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {isAisle && (kind === 'products' || kind === 'category')
                      ? t(`targetsAisle.${kind}`)
                      : t(`targets.${kind}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        {values.targetKind === 'campaign' && picker('campaign', 'targetCampaignId', loadCampaigns)}
        {values.targetKind === 'category' &&
          !isAisle &&
          picker('targetCategory', 'targetCategoryId', loadCategories)}
        {values.targetKind === 'url' && textField('targetUrl', t('targetUrlHint'))}
        {values.targetKind === 'products' && (
          <Field
            label={t('products')}
            htmlFor="slot-products"
            error={errors.targetProductIds}
            hint={t(PRODUCTS_HINT[slot])}
          >
            <SlotProductPicker
              id="slot-products"
              value={values.products}
              max={maxProducts}
              disabled={readOnly}
              invalid={errors.targetProductIds !== undefined}
              onChange={(change) => {
                setValues((prev) => ({ ...prev, products: change(prev.products) }));
                setErrors({});
                setFormError(null);
              }}
            />
          </Field>
        )}

        {textField(
          'title',
          isAisle
            ? t('headlineHint')
            : values.targetKind === 'campaign' || values.targetKind === 'category'
              ? t('titleFallbackHint')
              : undefined,
        )}

        {slot === 'search_featured' && (
          <>
            {textField('keywords', t('keywordsHint'))}
            {picker('category', 'categoryId', loadCategories, t('featuredCategoryHint'))}
          </>
        )}

        {hasImage && (
          <div className="space-y-2">
            {values.targetKind === 'campaign' && (
              <p className="text-xs text-muted-foreground">{t('imageCampaignHint')}</p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {image('desktop')}
              {image('mobile')}
            </div>
          </div>
        )}

        {slot === 'home_hero' && (
          <fieldset className="space-y-3 rounded-md border p-4">
            <legend className="px-1 text-sm font-medium">{t('panel.legend')}</legend>
            <p className="text-xs text-muted-foreground">{t('panel.hint')}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('panel.color')} htmlFor="slot-colorToken" error={errors.colorToken}>
                <Select
                  value={values.colorToken ?? NO_COLOUR}
                  disabled={readOnly}
                  onValueChange={(v) =>
                    set({ colorToken: aisleColorTokenSchema.safeParse(v).data ?? null })
                  }
                >
                  <SelectTrigger
                    id="slot-colorToken"
                    aria-invalid={errors.colorToken !== undefined}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_COLOUR}>{t('panel.colors.none')}</SelectItem>
                    {aisleColorTokenSchema.options.map((token) => (
                      <SelectItem key={token} value={token}>
                        {t(`panel.colors.${token}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {image('panel')}
            </div>
          </fieldset>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {textField('startsAt', undefined, 'datetime-local')}
          {textField('endsAt', t('endsAtHint'), 'datetime-local')}
        </div>
      </fieldset>
    </FormModal>
  );
}

async function loadCategories(q: string): Promise<AsyncMultiSelectOption[]> {
  const page = await listCategoriesPage({ ...(q ? { q } : {}), limit: 20 });
  return page.categories.map((c) => ({ id: c.id, label: c.name.en ?? c.slug, sublabel: c.slug }));
}

/** Top-level categories only (plan/54 SR-T11); a shop has few, so they are filtered here. */
async function loadDepartments(q: string): Promise<AsyncMultiSelectOption[]> {
  const find = q.trim().toLowerCase();
  return (await listCategories())
    .filter((c) => c.parentId === null)
    .map((c) => ({ id: c.id, label: c.name.en ?? c.slug, sublabel: c.slug }))
    .filter((c) => `${c.label} ${c.sublabel}`.toLowerCase().includes(find));
}

/** Campaigns that can still show: an ended or cancelled one would hide the item at once. */
async function loadCampaigns(q: string): Promise<AsyncMultiSelectOption[]> {
  const statuses = ['live', 'scheduled', 'open', 'draft'] as const;
  const pages = await Promise.all(statuses.map((status) => listCampaigns({ status, q })));
  return pages
    .flatMap((page) => page.data)
    .map((c) => ({ id: c.id, label: c.name.en ?? c.slug, sublabel: c.slug }));
}
