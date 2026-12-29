'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslations } from 'next-intl';
import {
  categoryChain,
  isReservedSlug,
  resolveTaxCode,
  type Brand,
  type Category,
  type Product,
  currencySchema,
  decimalToMinor,
  minorToDecimal,
  getCurrencyExponent,
  normalizeCurrency,
  productDescriptionDocSchema,
  PRODUCT_BASE_PRICE_MAX_MINOR,
  PRODUCT_REJECTION_NOTE_MAX,
  PRODUCT_KINDS,
  productKindSchema,
} from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  CategoryCombobox,
} from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { slugify, slugifyLive } from '@/lib/slugify';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey, notReadyText } from '@/features/catalog/error-copy';
import { TaxCodePicker, type InheritedTaxCode } from '@/features/catalog/tax/tax-code-picker';
import {
  SUPPORTED_CURRENCIES,
  decimalKeyDownHandler,
  decimalPasteHandler,
  normalizeDecimalString,
  sanitizeDecimalString,
} from '@/lib/numeric-input';
import { createProduct, getSeller, updateProduct } from './api';
import { RichTextEditor } from './rich-text-editor';
import { BrandCombobox } from './brand-combobox';

const textareaCls =
  'w-full min-h-[80px] rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:shadow-[0_0_0_4px_hsl(var(--ring)/0.15)] disabled:cursor-not-allowed disabled:opacity-50';

const formSchema = z
  .object({
    titleEn: z
      .string()
      .trim()
      .min(1, 'products.form.err.titleRequired')
      .max(200, 'products.form.err.titleLong'),
    slug: z
      .string()
      .trim()
      .max(80, 'products.form.err.slugLong')
      .refine(
        (s) => s === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s),
        'products.form.err.slugFormat',
      )
      .refine((s) => !isReservedSlug(s), 'products.form.err.slugFormat'),
    categoryId: z.string().uuid('products.form.err.categoryRequired'),
    brandId: z.string().uuid().or(z.literal('')).nullable(),
    descriptionEn: productDescriptionDocSchema.nullable().optional(),
    status: z.enum(['draft', 'pending', 'active', 'archived']),
    basePrice: z.string().trim(),
    currency: currencySchema.optional().or(z.literal('')),
    /** null = use the category's code (plan/33 TX-T3). */
    taxCode: z.string().nullable(),
    /** plan/51: locked by the API once the product has an offer (DG-T4). */
    kind: productKindSchema,
  })
  .superRefine((data, ctx) => {
    if (data.basePrice !== '') {
      const exponent = getCurrencyExponent(data.currency || 'USD');
      const regex = exponent === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${exponent}})?$`);
      if (!regex.test(data.basePrice) || parseFloat(data.basePrice) < 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'products.form.err.priceInvalid',
          path: ['basePrice'],
        });
      } else {
        const minor = decimalToMinor(data.basePrice, data.currency || 'USD');
        if (minor !== null && Number(minor) > PRODUCT_BASE_PRICE_MAX_MINOR) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'products.form.err.priceMax',
            path: ['basePrice'],
          });
        }
      }
    }
  });
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  titleEn: '',
  slug: '',
  categoryId: '',
  brandId: '',
  descriptionEn: null,
  status: 'draft',
  basePrice: '',
  currency: 'USD',
  taxCode: null,
  kind: 'physical',
};

const FIELD_FOR_CODE: Record<string, Path<FormValues>> = {
  PRODUCT_SLUG_TAKEN: 'slug',
  PRODUCT_SLUG_INVALID: 'slug',
  PRODUCT_SLUG_REQUIRED: 'slug',
  PRODUCT_CATEGORY_INVALID: 'categoryId',
  PRODUCT_BRAND_INVALID: 'brandId',
  PRODUCT_BRAND_REQUIRED: 'brandId',
  PRODUCT_BRAND_NOT_ALLOWED: 'brandId',
  TAX_CODE_UNKNOWN: 'taxCode',
  PRODUCT_KIND_LOCKED: 'kind',
};

const collapseWs = (s: string): string => s.replace(/\s+/g, ' ').trim();

export function ProductFormModal({
  open,
  onOpenChange,
  mode,
  product,
  categories,
  brands,
  onSaved,
  onDelete,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'create' | 'edit' | 'review' | 'view';
  product?: Product | undefined;
  categories: Category[];
  brands: Brand[];
  onSaved: (action: 'created' | 'updated', p: Product) => void;
  onDelete?: (p: Product) => void;
  onConflict?: () => void;
}) {
  const t = useTranslations('catalog');
  const [formError, setFormError] = useState<string | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<'save' | 'approve' | 'reject' | null>(
    null,
  );
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectionNote, setRejectionNote] = useState('');
  const [sellerName, setSellerName] = useState<string | null>(null);

  useEffect(() => {
    if (open && product?.proposedBySellerId) {
      void getSeller(product.proposedBySellerId)
        .then((s) => {
          if (s?.shop?.displayName) {
            setSellerName(s.shop.displayName);
          }
        })
        .catch(() => {
          // Keep sellerId fallback
        });
    } else if (!open) {
      setSellerName(null);
      setRejectModalOpen(false);
      setRejectionNote('');
    }
  }, [open, product?.proposedBySellerId]);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    getValues,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY,
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setSlugTouched(false);
    setSubmittingAction(null);

    if (product) {
      reset({
        titleEn: product.title?.en ?? '',
        slug: product.slug ?? '',
        categoryId: product.categoryId ?? '',
        brandId: product.brandId ?? '',
        descriptionEn: product.description?.en ?? null,
        status: product.status,
        basePrice: product.basePriceMinor
          ? minorToDecimal(product.basePriceMinor, product.currency)
          : '',
        currency: normalizeCurrency(product.currency, 'USD'),
        taxCode: product.taxCode,
        kind: product.kind ?? 'physical',
      });
    } else {
      reset({
        ...EMPTY,
        categoryId: categories[0]?.id ?? '',
      });
    }
  }, [open, product, categories, reset]);

  function extractErrorMessage(err: unknown): string | undefined {
    if (!err || typeof err !== 'object') return undefined;
    if ('message' in err && typeof err.message === 'string' && err.message.length > 0) {
      return err.message;
    }
    if ('content' in err && err.content && typeof err.content === 'object') {
      return extractErrorMessage(err.content);
    }
    return undefined;
  }

  function fieldError(field: keyof FormValues): string | undefined {
    const directErr = errors[field];
    if (directErr?.message) {
      return directErr.message.startsWith('products.') ? t(directErr.message) : directErr.message;
    }
    if (field === 'descriptionEn' && errors.descriptionEn) {
      const msg = extractErrorMessage(errors.descriptionEn);
      if (msg) {
        if (msg.includes('exceeds maximum character limit')) {
          return t('products.form.err.descriptionLong');
        }
        if (msg.includes('exceeds maximum size limit')) {
          return t('products.form.err.descriptionSizeMax');
        }
        return msg.startsWith('products.') ? t(msg) : msg;
      }
    }
    return undefined;
  }

  async function submitWithStatus(
    targetStatus: Product['status'],
    values: FormValues,
    note?: string,
  ): Promise<void> {
    setFormError(null);
    try {
      if (mode === 'create') {
        const slug = values.slug ? values.slug : slugify(values.titleEn);
        const basePriceMinor = values.basePrice
          ? Number(decimalToMinor(values.basePrice, values.currency || 'USD'))
          : null;
        const p = await createProduct({
          categoryId: values.categoryId,
          brandId: values.brandId ? values.brandId : null,
          title: { en: values.titleEn },
          slug,
          description: values.descriptionEn ? { en: values.descriptionEn } : undefined,
          status: targetStatus,
          basePriceMinor,
          currency: values.currency || (values.basePrice ? 'USD' : null),
          proposedBySellerId: null,
          kind: values.kind,
          ...(values.taxCode ? { taxCode: values.taxCode } : {}),
        });
        try {
          sessionStorage.removeItem('shopnetic:draft:product-desc:create');
        } catch {
          // Ignore
        }
        onOpenChange(false);
        onSaved('created', p);
      } else if (product) {
        if (mode === 'review') {
          const currentSpec = (product.spec as Record<string, unknown>) ?? {};
          const spec = note?.trim()
            ? {
                ...currentSpec,
                rejectionNote: note.trim(),
                rejectedAt: new Date().toISOString(),
              }
            : undefined;

          const p = await updateProduct(product.id, {
            status: targetStatus,
            expectedUpdatedAt: product.updatedAt,
            ...(note?.trim() ? { lastReviewNote: note.trim() } : {}),
            ...(spec ? { spec } : {}),
          });
          try {
            sessionStorage.removeItem(`shopnetic:draft:product-desc:${product.id}`);
          } catch {
            // Ignore
          }
          onOpenChange(false);
          onSaved('updated', p);
          return;
        }

        const basePriceMinor = values.basePrice
          ? Number(decimalToMinor(values.basePrice, values.currency || 'USD'))
          : null;
        const currentSpec = (product.spec as Record<string, unknown>) ?? {};
        const spec = note?.trim()
          ? {
              ...currentSpec,
              rejectionNote: note.trim(),
              rejectedAt: new Date().toISOString(),
            }
          : undefined;

        const slug = values.slug ? values.slug : slugify(values.titleEn);
        const p = await updateProduct(product.id, {
          brandId: values.brandId ? values.brandId : null,
          title: { en: values.titleEn },
          slug,
          description: values.descriptionEn ? { en: values.descriptionEn } : null,
          status: targetStatus,
          basePriceMinor,
          currency: values.currency || (values.basePrice ? 'USD' : null),
          ...(values.taxCode !== product.taxCode ? { taxCode: values.taxCode } : {}),
          ...(values.kind !== (product.kind ?? 'physical') ? { kind: values.kind } : {}),
          expectedUpdatedAt: product.updatedAt,
          ...(spec ? { spec } : {}),
        });
        try {
          sessionStorage.removeItem(`shopnetic:draft:product-desc:${product.id}`);
        } catch {
          // Ignore
        }
        onOpenChange(false);
        onSaved('updated', p);
      }
    } catch (e) {
      if (e instanceof AdminApiError && e.code === 'CONFLICT') {
        onConflict?.();
        return;
      }
      if (e instanceof AdminApiError && e.code && FIELD_FOR_CODE[e.code]) {
        setError(FIELD_FOR_CODE[e.code]!, {
          type: 'server',
          message: t(catalogErrorKey(e.code)),
        });
        return;
      }
      setFormError(
        notReadyText(e, t) ?? t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)),
      );
    }
  }

  async function onSubmit(values: FormValues): Promise<void> {
    if (mode === 'edit' && !isDirty) {
      onOpenChange(false);
      return;
    }
    const status = mode === 'review' ? 'active' : values.status;
    setSubmittingAction(mode === 'review' ? 'approve' : 'save');
    try {
      await submitWithStatus(status, values);
    } finally {
      setSubmittingAction(null);
    }
  }

  function handleReject(): void {
    if (isSubmitting || submittingAction) return;
    setRejectionNote('');
    setRejectModalOpen(true);
  }

  async function confirmReject(): Promise<void> {
    if (isSubmitting || submittingAction) return;
    const values = getValues();
    setSubmittingAction('reject');
    try {
      await submitWithStatus('draft', values, rejectionNote);
      setRejectModalOpen(false);
    } finally {
      setSubmittingAction(null);
    }
  }

  const titleField = register('titleEn');
  const slugField = register('slug');
  const priceField = register('basePrice');
  const watchCurrency = watch('currency') || 'USD';
  const watchTitle = watch('titleEn') || '';
  const watchSlug = watch('slug') || '';
  const watchCategoryId = watch('categoryId');

  // What applies when the product has no code of its own: the category chain's (TX-T3).
  const inheritedTax = useMemo<InheritedTaxCode>(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const r = resolveTaxCode(null, categoryChain(watchCategoryId || null, byId));
    const from = r.categoryId ? byId.get(r.categoryId) : undefined;
    return {
      code: r.code,
      source: r.source === 'category' ? 'category' : 'default',
      categoryName: from ? from.name['en'] || from.slug : null,
    };
  }, [categories, watchCategoryId]);
  const currencyExponent = getCurrencyExponent(watchCurrency);

  // Auto-sanitize basePrice when currency changes
  useEffect(() => {
    const bp = getValues('basePrice');
    if (bp) {
      const sanitized = sanitizeDecimalString(bp, currencyExponent);
      if (sanitized !== bp) {
        setValue('basePrice', sanitized, { shouldValidate: true });
      }
    }
  }, [watchCurrency, currencyExponent, getValues, setValue]);

  const selectedCat = categories.find(
    (c) => c.id === (product?.categoryId ?? getValues('categoryId')),
  );
  const catName = selectedCat ? selectedCat.name.en || selectedCat.slug : product?.categoryId;

  const isReadOnly = mode === 'view';
  const isFieldsDisabled = mode === 'view' || mode === 'review';

  const secondaryAction: ReactNode =
    mode === 'review' ? (
      <Button
        type="button"
        variant="destructive"
        size="sm"
        disabled={isSubmitting || submittingAction !== null}
        loading={submittingAction === 'reject'}
        onClick={handleReject}
      >
        {t('products.form.reject')}
      </Button>
    ) : mode === 'edit' && product && onDelete ? (
      <button
        type="button"
        onClick={() => {
          onOpenChange(false);
          onDelete(product);
        }}
        className="rounded-md px-2.5 py-1.5 text-sm font-medium text-destructive hover:bg-destructive/10"
      >
        {t('products.delete')}
      </button>
    ) : undefined;

  let modalTitle = t('products.form.createTitle');
  if (mode === 'edit') modalTitle = t('products.form.editTitle');
  if (mode === 'review') modalTitle = t('products.form.reviewTitle');
  if (mode === 'view') modalTitle = t('products.form.viewTitle');

  const submitLabel =
    mode === 'review'
      ? t('products.form.approve')
      : mode === 'create'
        ? t('products.form.create')
        : t('products.form.save');

  // Clean up create-mode draft if user navigates away or modal unmounts,
  // resilient against React StrictMode's dev-only mount -> cleanup -> remount simulation.
  const isMountedRef = useRef(false);
  const purgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    if (purgeTimerRef.current) {
      clearTimeout(purgeTimerRef.current);
      purgeTimerRef.current = null;
    }

    return () => {
      isMountedRef.current = false;
      if (mode === 'create') {
        purgeTimerRef.current = setTimeout(() => {
          if (!isMountedRef.current) {
            try {
              sessionStorage.removeItem('shopnetic:draft:product-desc:create');
            } catch {
              // Ignore
            }
          }
        }, 50);
      }
    };
  }, [mode]);

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen && mode === 'create') {
      try {
        sessionStorage.removeItem('shopnetic:draft:product-desc:create');
      } catch {
        // Ignore
      }
    }
    onOpenChange(isOpen);
  };

  const titleInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <>
      <FormModal
        open={open}
        onOpenChange={handleOpenChange}
        title={modalTitle}
        onSubmit={handleSubmit(onSubmit)}
        submitting={isSubmitting || submittingAction !== null}
        submitLabel={submitLabel}
        readOnly={isReadOnly}
        dirty={isDirty}
        size="lg"
        {...(mode === 'create' ? { initialFocusRef: titleInputRef } : {})}
        {...(secondaryAction ? { secondaryAction } : {})}
      >
        {formError && (
          <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm text-destructive">
            {formError}
          </div>
        )}

        {/* Origin & vendor notification for 3P proposals or edit mode */}
        {product?.proposedBySellerId ? (
          <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <StatusBadge tone="warning">{t('products.originBadges.threeP')}</StatusBadge>
              <span>
                {sellerName
                  ? t('products.form.vendorInfoWithName', { sellerName })
                  : t('products.form.vendorInfo', { sellerId: product.proposedBySellerId })}
              </span>
            </div>
            {mode === 'review' && (
              <span className="font-semibold text-amber-900 dark:text-amber-200 uppercase tracking-wider text-[10px]">
                {t('products.status.pending')}
              </span>
            )}
          </div>
        ) : product ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <StatusBadge tone="neutral">{t('products.originBadges.oneP')}</StatusBadge>
            <span>{t('products.form.inHouseInfo')}</span>
          </div>
        ) : null}

        {/* Category selection (locked on edit/review/view) */}
        {mode === 'create' ? (
          <Field
            label={t('products.form.category')}
            htmlFor="product-category"
            error={fieldError('categoryId')}
          >
            <Controller
              control={control}
              name="categoryId"
              render={({ field }) => (
                <CategoryCombobox
                  id="product-category"
                  value={field.value}
                  onChange={field.onChange}
                  categories={categories}
                  disabled={isFieldsDisabled}
                  invalid={Boolean(errors.categoryId)}
                  placeholder={t('products.form.selectCategory')}
                  searchPlaceholder={t('products.form.searchCategories')}
                  emptyText={t('products.form.noCategories')}
                />
              )}
            />
          </Field>
        ) : (
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-foreground">
              {t('products.form.category')}
            </label>
            <div className="rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-foreground">
              {catName}
            </div>
            <span className="text-xs text-muted-foreground">
              {t('products.form.categoryLockedHint')}
            </span>
          </div>
        )}

        {/* Brand selection */}
        <Field
          label={t('products.form.brand')}
          htmlFor="product-brand"
          error={fieldError('brandId')}
        >
          <Controller
            control={control}
            name="brandId"
            render={({ field }) => (
              <BrandCombobox
                id="product-brand"
                value={field.value || ''}
                onChange={field.onChange}
                brands={brands}
                disabled={isFieldsDisabled}
                invalid={Boolean(errors.brandId)}
                placeholder={t('products.form.selectBrand')}
                searchPlaceholder={t('products.form.searchBrands')}
                noBrandLabel={t('products.form.noBrand')}
                emptyText={t('products.form.noBrands')}
              />
            )}
          />
        </Field>

        {/* Tax code (plan/33 TX-T3): staff only; empty = the category's */}
        <Field
          label={t('products.form.taxCode')}
          htmlFor="product-tax-code"
          error={fieldError('taxCode')}
        >
          <Controller
            control={control}
            name="taxCode"
            render={({ field }) => (
              <TaxCodePicker
                id="product-tax-code"
                value={field.value}
                onChange={(code) => field.onChange(code)}
                inherited={inheritedTax}
                disabled={isFieldsDisabled}
                invalid={Boolean(errors.taxCode)}
              />
            )}
          />
        </Field>

        {/* Title */}
        <Field
          label={
            <span className="flex items-center justify-between w-full">
              <span>{t('products.form.title')}</span>
              <span
                className={`text-[11px] tabular-nums font-normal ${
                  watchTitle.length > 200
                    ? 'font-medium text-destructive'
                    : watchTitle.length > 180
                      ? 'font-medium text-amber-700 dark:text-amber-400'
                      : 'text-muted-foreground'
                }`}
              >
                {watchTitle.length}/200
              </span>
            </span>
          }
          htmlFor="product-title"
          error={fieldError('titleEn')}
        >
          <Input
            id="product-title"
            placeholder={t('products.form.titlePlaceholder')}
            invalid={Boolean(errors.titleEn)}
            disabled={isFieldsDisabled}
            autoFocus={mode === 'create'}
            {...titleField}
            ref={(e) => {
              titleField.ref(e);
              titleInputRef.current = e;
            }}
            onChange={(e) => {
              void titleField.onChange(e);
              if (mode === 'create' && !slugTouched) {
                setValue('slug', slugifyLive(e.target.value));
              }
            }}
            onBlur={(e) => {
              e.currentTarget.value = collapseWs(e.currentTarget.value);
              void titleField.onChange(e);
              void titleField.onBlur(e);
              if (mode === 'create' && !slugTouched) {
                setValue('slug', slugify(e.currentTarget.value));
              }
            }}
          />
        </Field>

        {/* Slug */}
        <Field
          label={
            <span className="flex items-center justify-between w-full">
              <span>{t('products.form.slug')}</span>
              <span
                className={`text-[11px] tabular-nums font-normal ${
                  watchSlug.length > 80
                    ? 'font-medium text-destructive'
                    : watchSlug.length > 70
                      ? 'font-medium text-amber-700 dark:text-amber-400'
                      : 'text-muted-foreground'
                }`}
              >
                {watchSlug.length}/80
              </span>
            </span>
          }
          htmlFor="product-slug"
          hint={mode === 'create' && !slugTouched ? t('products.form.slugAutoHint') : undefined}
          error={fieldError('slug')}
        >
          <Input
            id="product-slug"
            placeholder={t('products.form.slugPlaceholder')}
            invalid={Boolean(errors.slug)}
            disabled={isFieldsDisabled}
            {...slugField}
            onChange={(e) => {
              e.currentTarget.value = slugifyLive(e.currentTarget.value);
              void slugField.onChange(e);
              setSlugTouched(true);
            }}
            onBlur={(e) => {
              e.currentTarget.value = slugify(e.currentTarget.value);
              void slugField.onChange(e);
              void slugField.onBlur(e);
            }}
          />
        </Field>

        {/* Description */}
        <Field
          label={t('products.form.description')}
          htmlFor="product-description"
          error={fieldError('descriptionEn')}
        >
          <Controller
            control={control}
            name="descriptionEn"
            render={({ field }) => (
              <RichTextEditor
                id="product-description"
                draftKey={`shopnetic:draft:product-desc:${product?.id ?? 'create'}`}
                value={field.value}
                onChange={field.onChange}
                disabled={isFieldsDisabled}
                placeholder={t('products.form.descriptionPlaceholder')}
                error={fieldError('descriptionEn')}
              />
            )}
          />
        </Field>

        {/* plan/51: kind of product */}
        <Field label={t('products.form.kind')} htmlFor="product-kind" error={fieldError('kind')}>
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <Select
                value={field.value}
                onValueChange={field.onChange}
                disabled={isFieldsDisabled}
              >
                <SelectTrigger id="product-kind" invalid={Boolean(errors.kind)}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRODUCT_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {t(`products.form.kinds.${k}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>

        {/* Base Price and Currency */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t('products.form.basePrice')}
            htmlFor="product-price"
            error={fieldError('basePrice')}
          >
            <Input
              id="product-price"
              placeholder={t('products.form.basePricePlaceholder')}
              invalid={Boolean(errors.basePrice)}
              disabled={isFieldsDisabled}
              {...priceField}
              onKeyDown={(e) => decimalKeyDownHandler(e, currencyExponent)}
              onPaste={(e) =>
                decimalPasteHandler(
                  e,
                  (val) => setValue('basePrice', val, { shouldValidate: true, shouldDirty: true }),
                  currencyExponent,
                )
              }
              onBlur={(e) => {
                const normalized = normalizeDecimalString(e.currentTarget.value, currencyExponent);
                if (normalized !== e.currentTarget.value) {
                  e.currentTarget.value = normalized;
                  setValue('basePrice', normalized, { shouldValidate: true, shouldDirty: true });
                }
                void priceField.onBlur(e);
              }}
            />
          </Field>
          <Field
            label={t('products.form.currency')}
            htmlFor="product-currency"
            error={fieldError('currency')}
          >
            <Controller
              control={control}
              name="currency"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={isFieldsDisabled}
                >
                  <SelectTrigger id="product-currency" invalid={Boolean(errors.currency)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
        </div>

        {/* Status */}
        {mode === 'edit' ? (
          <Field
            label={t('products.form.status')}
            htmlFor="product-status"
            error={fieldError('status')}
          >
            <Controller
              control={control}
              name="status"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={isFieldsDisabled}
                >
                  <SelectTrigger id="product-status" invalid={Boolean(errors.status)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">{t('products.status.draft')}</SelectItem>
                    <SelectItem value="pending">{t('products.status.pending')}</SelectItem>
                    <SelectItem value="active">{t('products.status.active')}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
        ) : mode === 'create' ? (
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-foreground">
              {t('products.form.status')}
            </label>
            <div className="flex items-center gap-2">
              <StatusBadge tone="neutral">{t('products.status.draft')}</StatusBadge>
              <span className="text-xs text-muted-foreground">
                {t('products.form.defaultDraftHint')}
              </span>
            </div>
          </div>
        ) : null}
      </FormModal>

      <Modal open={rejectModalOpen} onOpenChange={setRejectModalOpen}>
        <ModalContent size="md">
          <ModalHeader>
            <ModalTitle>{t('products.form.rejectModalTitle')}</ModalTitle>
            <ModalDescription>{t('products.form.rejectModalDescription')}</ModalDescription>
          </ModalHeader>
          <ModalBody className="space-y-3">
            <Field label={t('products.form.rejectionNoteLabel')} htmlFor="rejection-note">
              <textarea
                id="rejection-note"
                className={textareaCls}
                rows={3}
                maxLength={PRODUCT_REJECTION_NOTE_MAX}
                placeholder={t('products.form.rejectionNotePlaceholder')}
                value={rejectionNote}
                onChange={(e) => setRejectionNote(e.target.value)}
                disabled={submittingAction === 'reject'}
              />
              <div className="flex justify-end pt-1">
                <span className="text-[11px] text-muted-foreground">
                  {rejectionNote.length} / {PRODUCT_REJECTION_NOTE_MAX.toLocaleString()}
                </span>
              </div>
            </Field>
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRejectModalOpen(false)}
              disabled={submittingAction === 'reject'}
            >
              {t('products.form.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => void confirmReject()}
              loading={submittingAction === 'reject'}
            >
              {t('products.form.confirmReject')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  );
}
