'use client';

import { useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  campaignCreateBodySchema,
  type AdminCampaign,
  type CampaignBannerSlot,
  type CampaignCreateBody,
  type CampaignType,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Checkbox,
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
import { listCategoriesPage } from '@/features/catalog/categories/api';
import { slugify, slugifyLive } from '@/lib/slugify';
import { createCampaign, requestBannerUploadUrl, updateCampaign } from './api';
import { BannerUploadField, type BannerUploadFile } from './banner-upload-field';
import { campaignErrorKey, percentOf } from './campaign-display';

interface Values {
  name: string;
  slug: string;
  description: string;
  bannerKey: string | null;
  bannerMobileKey: string | null;
  bannerUrl: string | null;
  bannerMobileUrl: string | null;
  type: CampaignType;
  startsAt: string;
  endsAt: string;
  applicationsCloseAt: string;
  minDiscount: string;
  platformShare: string;
  budget: string;
  allowSellerContinue: boolean;
  categories: AsyncMultiSelectOption[];
}

const EMPTY: Values = {
  name: '',
  slug: '',
  description: '',
  bannerKey: null,
  bannerMobileKey: null,
  bannerUrl: null,
  bannerMobileUrl: null,
  type: 'event',
  startsAt: '',
  endsAt: '',
  applicationsCloseAt: '',
  minDiscount: '10',
  platformShare: '0',
  budget: '',
  allowSellerContinue: true,
  categories: [],
};

const valuesOf = (c: AdminCampaign): Values => ({
  name: c.name.en ?? '',
  slug: c.slug,
  description: c.description?.en ?? '',
  bannerKey: c.bannerKey,
  bannerMobileKey: c.bannerMobileKey,
  bannerUrl: c.bannerUrl,
  bannerMobileUrl: c.bannerMobileUrl,
  type: c.type,
  startsAt: toDatetimeLocal(c.startsAt),
  endsAt: toDatetimeLocal(c.endsAt),
  applicationsCloseAt: toDatetimeLocal(c.applicationsCloseAt),
  minDiscount: percentOf(c.minDiscountBps),
  platformShare: percentOf(c.platformShareBps),
  budget: c.budgetMinor === null ? '' : (c.budgetMinor / 100).toFixed(2),
  allowSellerContinue: c.allowSellerContinue,
  categories: c.categories.map((k) => ({ id: k.id, label: k.name.en ?? k.id })),
});

/** "12.5" → 1250 hundredths; NaN (refused by the schema) for anything else. */
const hundredths = (v: string): number =>
  /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : NaN;

function bodyOf(v: Values, c: AdminCampaign | null): Record<string, unknown> {
  // An untouched date goes back as it was stored: the input only knows minutes.
  const date = (local: string, stored: string | undefined): string | undefined =>
    stored && toDatetimeLocal(stored) === local
      ? stored
      : local
        ? toIsoFromLocal(local)
        : undefined;
  const platformShareBps = hundredths(v.platformShare);
  return {
    type: v.type,
    slug: v.slug,
    name: { ...c?.name, en: v.name.trim() },
    description: v.description.trim() ? { ...c?.description, en: v.description.trim() } : null,
    bannerKey: v.bannerKey,
    bannerMobileKey: v.bannerMobileKey,
    startsAt: date(v.startsAt, c?.startsAt),
    endsAt: date(v.endsAt, c?.endsAt),
    applicationsCloseAt: date(v.applicationsCloseAt, c?.applicationsCloseAt),
    minDiscountBps: hundredths(v.minDiscount),
    platformShareBps,
    budgetMinor: platformShareBps === 0 || !v.budget.trim() ? null : hundredths(v.budget),
    allowSellerContinue: v.allowSellerContinue,
    categoryIds: v.categories.map((k) => k.id),
  };
}

/** Create a draft or edit a campaign (plan/49 CM-T13). Mount it only while it is open. */
export function CampaignFormModal({
  campaign,
  onClose,
  onSaved,
}: {
  campaign: AdminCampaign | null;
  onClose: () => void;
  onSaved: (saved: AdminCampaign) => void;
}) {
  const t = useTranslations('campaigns.form');
  const tc = useTranslations('campaigns');
  const [initial] = useState(() => (campaign ? valuesOf(campaign) : EMPTY));
  const [values, setValues] = useState(initial);
  const [slugTouched, setSlugTouched] = useState(campaign !== null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const locked = campaign?.termsLocked ?? false;
  const live = campaign?.status === 'live';

  const set = (change: Partial<Values>): void => {
    setValues((prev) => ({ ...prev, ...change }));
    setErrors({});
    setFormError(null);
  };

  function showErrors(next: Record<string, string>): void {
    setErrors(next);
    setFormError(tc('errors.fix'));
  }

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (saving) return;
    const parsed = campaignCreateBodySchema.safeParse(bodyOf(values, campaign));
    const next: Record<string, string> = {};
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]);
        const flash =
          field === 'endsAt' && values.type === 'flash' && values.endsAt > values.startsAt;
        next[field] ??= t(`errors.${flash ? 'endsAtFlash' : field}`);
      }
    }
    if (!parsed.success) return showErrors(next);

    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      onSaved(await save(parsed.data));
    } catch (err) {
      const fields = err instanceof AdminApiError ? err.details?.errors : undefined;
      if (err instanceof AdminApiError && err.code === 'CAMPAIGN_SLUG_TAKEN') {
        showErrors({ slug: t('errors.slugTaken') });
      } else if (fields && fields.length > 0) {
        const out: Record<string, string> = {};
        for (const { field, rule } of fields) {
          const key = `errors.${field}_${rule}`;
          out[field] ??= t(t.has(key) ? key : `errors.${field}`);
        }
        showErrors(out);
      } else {
        setFormError(tc(`errors.${campaignErrorKey(err)}`));
      }
      setSaving(false);
    }
  }

  const save = (body: CampaignCreateBody): Promise<AdminCampaign> =>
    campaign
      ? updateCampaign(campaign.id, { ...body, expectedUpdatedAt: campaign.updatedAt })
      : createCampaign(body);

  const requestUpload = (file: BannerUploadFile<CampaignBannerSlot>): Promise<UploadUrlResponse> =>
    requestBannerUploadUrl({ ...file, ...(campaign ? { campaignId: campaign.id } : {}) });

  const dateField = (
    field: 'startsAt' | 'endsAt' | 'applicationsCloseAt',
    disabled: boolean,
    hint?: string,
  ) => (
    <Field label={t(field)} htmlFor={`campaign-${field}`} error={errors[field]} hint={hint}>
      <Input
        id={`campaign-${field}`}
        type="datetime-local"
        value={values[field]}
        disabled={disabled}
        aria-invalid={errors[field] !== undefined}
        onChange={(e) => set({ [field]: e.target.value })}
      />
    </Field>
  );
  const numberField = (
    name: 'minDiscount' | 'platformShare' | 'budget',
    key: string,
    disabled: boolean,
    hint?: string,
  ) => (
    <Field label={t(name)} htmlFor={`campaign-${name}`} error={errors[key]} hint={hint}>
      <Input
        id={`campaign-${name}`}
        inputMode="decimal"
        value={values[name]}
        disabled={disabled}
        aria-invalid={errors[key] !== undefined}
        onChange={(e) => set({ [name]: e.target.value })}
      />
    </Field>
  );

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={campaign ? t('editTitle', { name: campaign.name.en ?? '' }) : t('createTitle')}
      onSubmit={(e) => void submit(e)}
      submitting={saving}
      submitLabel={t(campaign ? 'save' : 'create')}
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      size="lg"
    >
      {formError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      )}
      {locked && (
        <p className="rounded-md border border-warning bg-warning-muted p-3 text-sm">
          {t('locked')}
        </p>
      )}
      <Field label={t('name')} htmlFor="campaign-name" error={errors.name}>
        <Input
          id="campaign-name"
          value={values.name}
          maxLength={120}
          aria-invalid={errors.name !== undefined}
          onChange={(e) =>
            set({
              name: e.target.value,
              ...(slugTouched ? {} : { slug: slugify(e.target.value) }),
            })
          }
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('slug')}
          htmlFor="campaign-slug"
          error={errors.slug}
          hint={t('slugHint', { slug: values.slug || '…' })}
        >
          <Input
            id="campaign-slug"
            value={values.slug}
            disabled={live}
            aria-invalid={errors.slug !== undefined}
            onChange={(e) => {
              setSlugTouched(true);
              set({ slug: slugifyLive(e.target.value) });
            }}
            onBlur={() => setValues((prev) => ({ ...prev, slug: slugify(prev.slug) }))}
          />
        </Field>
        <Field label={t('type')} htmlFor="campaign-type">
          <Select
            value={values.type}
            disabled={locked}
            onValueChange={(v) => set({ type: v === 'flash' ? 'flash' : 'event' })}
          >
            <SelectTrigger id="campaign-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="event">{tc('types.event')}</SelectItem>
              <SelectItem value="flash">{tc('types.flash')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field label={t('description')} htmlFor="campaign-description" error={errors.description}>
        <textarea
          id="campaign-description"
          rows={3}
          maxLength={1000}
          value={values.description}
          onChange={(e) => set({ description: e.target.value })}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <BannerUploadField
          slot="desktop"
          requestUpload={requestUpload}
          previewUrl={values.bannerUrl}
          serverError={errors.bannerKey}
          onUploaded={(fileKey, previewUrl) => set({ bannerKey: fileKey, bannerUrl: previewUrl })}
          onRemove={() => set({ bannerKey: null, bannerUrl: null })}
        />
        <BannerUploadField
          slot="mobile"
          requestUpload={requestUpload}
          previewUrl={values.bannerMobileUrl}
          serverError={errors.bannerMobileKey}
          onUploaded={(fileKey, previewUrl) =>
            set({ bannerMobileKey: fileKey, bannerMobileUrl: previewUrl })
          }
          onRemove={() => set({ bannerMobileKey: null, bannerMobileUrl: null })}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {dateField('startsAt', locked)}
        {dateField('endsAt', locked)}
        {dateField('applicationsCloseAt', live, t('closeHint'))}
        {numberField('minDiscount', 'minDiscountBps', locked)}
        {numberField('platformShare', 'platformShareBps', locked)}
        {hundredths(values.platformShare) !== 0 &&
          numberField('budget', 'budgetMinor', false, t('budgetHint'))}
      </div>
      {hundredths(values.platformShare) !== 0 && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={values.allowSellerContinue}
            disabled={locked}
            onCheckedChange={(v) => set({ allowSellerContinue: v === true })}
          />
          <span>{t('allowContinue')}</span>
        </label>
      )}
      <Field
        label={t('categories')}
        htmlFor="campaign-categories"
        error={errors.categoryIds}
        hint={t('categoriesHint')}
      >
        <AsyncMultiSelect
          id="campaign-categories"
          value={values.categories}
          onChange={(categories) => set({ categories })}
          loadOptions={async (q) =>
            (await listCategoriesPage({ ...(q ? { q } : {}), limit: 20 })).categories.map((k) => ({
              id: k.id,
              label: k.name.en ?? k.slug,
              sublabel: k.slug,
            }))
          }
          labels={{
            add: t('picker.add'),
            searchPlaceholder: t('picker.searchPlaceholder'),
            empty: t('picker.empty'),
            loading: t('picker.loading'),
            error: t('picker.error'),
            remove: (label) => t('picker.remove', { label }),
          }}
          disabled={locked}
          max={50}
        />
      </Field>
    </FormModal>
  );
}
