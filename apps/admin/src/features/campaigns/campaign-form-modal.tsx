'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  CAMPAIGN_BANNER_DIMENSIONS,
  CAMPAIGN_BANNER_MAX_BYTES,
  CAMPAIGN_BANNER_MIME_TYPES,
  campaignCreateBodySchema,
  type AdminCampaign,
  type CampaignBannerSlot,
  type CampaignCreateBody,
  type CampaignType,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Button,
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
import { uploadFileToPresignedUrl } from '@/features/catalog/products/api';
import { slugify, slugifyLive } from '@/lib/slugify';
import { createCampaign, requestBannerUploadUrl, updateCampaign } from './api';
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
          campaignId={campaign?.id}
          previewUrl={values.bannerUrl}
          serverError={errors.bannerKey}
          onUploaded={(fileKey, previewUrl) => set({ bannerKey: fileKey, bannerUrl: previewUrl })}
          onRemove={() => set({ bannerKey: null, bannerUrl: null })}
        />
        <BannerUploadField
          slot="mobile"
          campaignId={campaign?.id}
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

const ALLOWED_BANNER_MIMES: readonly string[] = CAMPAIGN_BANNER_MIME_TYPES;

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  if (typeof URL === 'undefined' || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 0, height: 0 });
    };
    img.src = objectUrl;
  });
}

function BannerUploadField({
  slot,
  campaignId,
  previewUrl,
  serverError,
  onUploaded,
  onRemove,
}: {
  slot: CampaignBannerSlot;
  campaignId?: string | undefined;
  previewUrl: string | null;
  serverError?: string | undefined;
  onUploaded: (fileKey: string, previewUrl: string) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('campaigns.form');
  const inputRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const label = t(slot === 'desktop' ? 'banners.desktopLabel' : 'banners.mobileLabel');
  const hint = t(slot === 'desktop' ? 'banners.desktopHint' : 'banners.mobileHint');
  const error = uploadError ?? serverError;

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploadError(null);

    if (!ALLOWED_BANNER_MIMES.includes(file.type)) {
      setUploadError(t('errors.bannerType'));
      return;
    }
    if (file.size > CAMPAIGN_BANNER_MAX_BYTES) {
      setUploadError(t('errors.bannerSize'));
      return;
    }

    const dims = await readImageDimensions(file);
    if (dims) {
      if (dims.width === 0 || dims.height === 0) {
        setUploadError(t('errors.bannerUnreadable'));
        return;
      }
      const min = CAMPAIGN_BANNER_DIMENSIONS[slot];
      if (dims.width < min.minWidth || dims.height < min.minHeight) {
        setUploadError(
          t('errors.bannerTooSmall', {
            width: dims.width,
            height: dims.height,
            minWidth: min.minWidth,
            minHeight: min.minHeight,
          }),
        );
        return;
      }
    }

    setProgress(0);
    try {
      const contentType =
        file.type === 'image/png'
          ? 'image/png'
          : file.type === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';
      const presigned = await requestBannerUploadUrl({
        slot,
        fileName: file.name,
        contentType,
        fileSizeBytes: file.size,
        ...(campaignId ? { campaignId } : {}),
      });
      await uploadFileToPresignedUrl(presigned.uploadUrl, file, (pct) => setProgress(pct));
      const nextPreview =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : presigned.publicUrl;
      onUploaded(presigned.fileKey, nextPreview);
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.code === 'MEDIA_FILE_TOO_LARGE') setUploadError(t('errors.bannerSize'));
        else if (err.code === 'MEDIA_TYPE_INVALID') setUploadError(t('errors.bannerType'));
        else if (err.code === 'MEDIA_DIMENSIONS_TOO_SMALL') {
          const min = CAMPAIGN_BANNER_DIMENSIONS[slot];
          setUploadError(
            t('errors.bannerTooSmall', {
              width: 0,
              height: 0,
              minWidth: min.minWidth,
              minHeight: min.minHeight,
            }),
          );
        } else {
          setUploadError(t('errors.bannerUploadFailed'));
        }
      } else {
        setUploadError(t('errors.bannerUploadFailed'));
      }
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <Field label={label} htmlFor={`campaign-banner-${slot}`} error={error} hint={hint}>
      <div className="space-y-2">
        <input
          ref={inputRef}
          id={`campaign-banner-${slot}`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        {previewUrl && (
          <div
            className={
              slot === 'desktop'
                ? 'aspect-[16/5] w-full overflow-hidden rounded-md border bg-muted'
                : 'aspect-[3/2] w-48 overflow-hidden rounded-md border bg-muted'
            }
          >
            <img
              src={previewUrl}
              alt={t('banners.previewAlt', { label })}
              className="h-full w-full object-cover"
            />
          </div>
        )}
        {progress !== null && (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">
              {t('banners.uploading', { percent: progress })}
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={progress !== null}
            onClick={() => inputRef.current?.click()}
          >
            {previewUrl ? t('banners.replace') : t('banners.upload')}
          </Button>
          {previewUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={progress !== null}
              onClick={() => {
                setUploadError(null);
                onRemove();
              }}
            >
              {t('banners.remove')}
            </Button>
          )}
        </div>
      </div>
    </Field>
  );
}
