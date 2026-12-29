'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  type Product,
  decimalToMinor,
  docToPlainText,
  getCurrencyExponent,
  isOfferCurrency,
  minorToDecimal,
  OFFER_CURRENCIES,
  offerCurrencySchema,
  plainTextToDoc,
  PRODUCT_BASE_PRICE_MAX_MINOR,
  PRODUCT_KINDS,
  productKindSchema,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  CategoryCombobox,
  formatCategoryBreadcrumb,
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
  notify,
} from '@shopnetic/ui';
import { PackagePlus } from 'lucide-react';
import { decimalKeyDownHandler, decimalPasteHandler } from '@/lib/numeric-input';
import {
  fetchCatalogBrands,
  fetchCatalogCategories,
  proposeProduct,
  resubmitProduct,
  type CatalogBrandOption,
  type CatalogCategoryOption,
  SellerApiError,
} from './api';
import { ProposalPhotosField } from './proposal-photos-field';
import { TilePreview } from './tile-preview';
import { isUploading, newPhotoOf, useProposalPhotos, type PhotoItem } from './use-proposal-photos';

export interface ProposeProductModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProposed?: (product: Product) => void;
  /** A rejected (draft) proposal to edit and resubmit. Category and SKU stay fixed. */
  product?: Product | null;
  /** plan/51 DG-D4: staff allowed this shop to sell digital goods. */
  digitalAllowed?: boolean;
  /** plan/54 SR-P12: show the tile buyers will see; only while the new storefront design is on. */
  tilePreview?: boolean;
  /** plan/54 SR9: the background of a main photo is removed after it is sent. */
  removesBackground?: boolean;
}

const proposeFormSchema = z
  .object({
    categoryId: z.string().uuid('propose.err.categoryRequired'),
    brandId: z.string().uuid().optional().or(z.literal('')),
    title: z.string().trim().min(2, 'propose.err.titleMin').max(200, 'propose.err.titleMax'),
    sku: z.string().trim().max(64, 'propose.err.skuInvalid').optional().or(z.literal('')),
    price: z.string().trim().min(1, 'propose.err.priceRequired'),
    currency: offerCurrencySchema,
    description: z.string().trim().max(2000).optional().or(z.literal('')),
    kind: productKindSchema,
  })
  .superRefine((data, ctx) => {
    if (data.price === '') return;
    const minor = Number(decimalToMinor(data.price, data.currency) ?? 0);
    if (minor > 0 && minor <= PRODUCT_BASE_PRICE_MAX_MINOR) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['price'],
      message: minor > 0 ? 'propose.err.priceMax' : 'propose.err.pricePositive',
    });
  });

type ProposeFormValues = z.infer<typeof proposeFormSchema>;

function formValuesFor(product: Product | null | undefined): ProposeFormValues {
  if (!product) {
    return {
      categoryId: '',
      brandId: '',
      title: '',
      sku: '',
      price: '',
      currency: 'USD',
      description: '',
      kind: 'physical',
    };
  }
  // An old proposal in a currency offers cannot have: the seller enters a new price.
  const currency = isOfferCurrency(product.currency) ? product.currency : null;
  return {
    categoryId: product.categoryId,
    brandId: product.brandId ?? '',
    title: product.title['en'] ?? '',
    sku: '',
    price:
      product.basePriceMinor && currency ? minorToDecimal(product.basePriceMinor, currency) : '',
    currency: currency ?? 'USD',
    description: docToPlainText(product.description?.['en']),
    kind: product.kind ?? 'physical',
  };
}

export function ProposeProductModal({
  open,
  onOpenChange,
  onProposed,
  product,
  digitalAllowed = false,
  tilePreview = false,
  removesBackground = false,
}: ProposeProductModalProps) {
  const isResubmit = Boolean(product);
  const t = useTranslations('offers');
  const [categories, setCategories] = useState<CatalogCategoryOption[]>([]);
  const [brands, setBrands] = useState<CatalogBrandOption[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const [loadingBrands, setLoadingBrands] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  // A failed list load shows a message with a retry, instead of an empty dropdown.
  const [listsFailed, setListsFailed] = useState(false);
  const [listsAttempt, setListsAttempt] = useState(0);

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProposeFormValues>({
    resolver: zodResolver(proposeFormSchema),
    defaultValues: formValuesFor(product),
  });

  const photos = useProposalPhotos();
  const { reset: resetPhotos } = photos;
  const [keepBackground, setKeepBackground] = useState(false);
  const newPhoto = (photo: PhotoItem, i: number) => {
    const fresh = newPhotoOf(photo);
    return fresh && i === 0 && keepBackground ? { ...fresh, keepOriginal: true } : fresh;
  };
  const photosBusy = photos.items.some(isUploading);

  const selectedCurrency = watch('currency');
  const currencyExp = getCurrencyExponent(selectedCurrency);
  const selectedCategoryId = watch('categoryId');

  useEffect(() => {
    if (open) {
      setApiError(null);
      reset(formValuesFor(product));
    }
    // Closing also ends here: photos that were not sent are deleted.
    resetPhotos(open ? (product?.photos ?? []) : []);
    setKeepBackground(false);
  }, [open, reset, resetPhotos, product]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setListsFailed(false);
    setLoadingCategories(true);
    setLoadingBrands(true);
    fetchCatalogCategories()
      .then((rows) => {
        if (!cancelled) setCategories(rows);
      })
      .catch(() => {
        if (cancelled) return;
        setCategories([]);
        setListsFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingCategories(false);
      });
    fetchCatalogBrands()
      .then((rows) => {
        if (!cancelled) setBrands(rows);
      })
      .catch(() => {
        if (cancelled) return;
        setBrands([]);
        setListsFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingBrands(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, listsAttempt]);

  const fieldError = (name: Path<ProposeFormValues>) => {
    const err = errors[name];
    if (!err?.message) return undefined;
    return t(err.message as Parameters<typeof t>[0]);
  };

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const selectedCategory = categoryMap.get(selectedCategoryId);
  const brandReq = selectedCategory?.brandRequirement ?? (selectedCategoryId ? 'none' : 'optional');

  const sortedCategories = categories
    .map((cat) => ({ cat, label: formatCategoryBreadcrumb(cat, categoryMap) }))
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(({ cat }) => cat);

  const onSubmit = async (data: ProposeFormValues) => {
    try {
      setApiError(null);
      if (selectedCategory?.brandRequirement === 'required' && !data.brandId) {
        setError('brandId', { message: 'propose.err.brandRequired' });
        return;
      }
      if (photosBusy) return;
      if (photos.items.some((p) => p.error)) {
        setApiError(t('propose.photos.fix'));
        return;
      }
      if (photos.items.length === 0) {
        setApiError(t('propose.photos.required'));
        return;
      }

      const basePriceMinor = Number(decimalToMinor(data.price, data.currency));

      const descriptionText = data.description?.trim() ?? '';
      const description = descriptionText ? { en: plainTextToDoc(descriptionText) } : undefined;

      const proposed = product
        ? await resubmitProduct(product.id, {
            brandId: data.brandId ? data.brandId : null,
            title: { en: data.title },
            description: description ?? null,
            basePriceMinor,
            currency: data.currency,
            photos: photos.items.map((p, i) => newPhoto(p, i) ?? { mediaId: p.id }),
            expectedUpdatedAt: product.updatedAt,
          })
        : await proposeProduct({
            categoryId: data.categoryId,
            brandId: data.brandId ? data.brandId : undefined,
            title: { en: data.title },
            description,
            basePriceMinor,
            currency: data.currency,
            initialVariantSku: data.sku?.trim() || undefined,
            kind: digitalAllowed ? data.kind : 'physical',
            photos: photos.items.flatMap((p, i) => newPhoto(p, i) ?? []),
          });

      resetPhotos([], true);

      notify.saved(
        isResubmit ? t('propose.messages.resubmitted') : t('propose.messages.proposalSubmitted'),
      );
      onOpenChange(false);
      onProposed?.(proposed);
    } catch (err: unknown) {
      const msg =
        err instanceof SellerApiError && err.status === 409
          ? t('propose.messages.resubmitConflict')
          : err instanceof TypeError
            ? t('propose.messages.offline')
            : err instanceof Error
              ? err.message
              : t('propose.messages.proposalFailed');
      setApiError(msg);
      notify.error(msg, 6000);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-xl max-h-[90vh] flex flex-col p-0">
        <ModalHeader className="border-b p-4 sm:p-6 pb-4 shrink-0">
          <div className="flex items-center gap-2">
            <PackagePlus className="h-5 w-5 text-primary" />
            <ModalTitle>
              {isResubmit ? t('propose.resubmitTitle') : t('propose.modalTitle')}
            </ModalTitle>
          </div>
          <ModalDescription>
            {isResubmit ? t('propose.resubmitSubtitle') : t('propose.modalSubtitle')}
          </ModalDescription>
        </ModalHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
          <ModalBody className="flex-1 overflow-y-auto space-y-4 p-4 sm:p-6">
            {apiError && (
              <div
                className="rounded-md border border-destructive/30 bg-destructive-muted p-3 text-sm text-destructive"
                role="alert"
              >
                {apiError}
              </div>
            )}

            {product?.lastReviewNote && (
              <div className="rounded-md border border-warning/40 bg-warning-muted p-3 text-sm">
                <p className="font-medium">{t('propose.reviewNoteLabel')}</p>
                <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                  {product.lastReviewNote}
                </p>
              </div>
            )}

            {listsFailed && (
              <div
                className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive-muted p-3 text-sm text-destructive"
                role="alert"
              >
                <span>{t('propose.listsLoadFailed')}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setListsAttempt((n) => n + 1)}
                >
                  {t('propose.retry')}
                </Button>
              </div>
            )}

            {/* Category picker (search + full breadcrumbs, same as admin) */}
            <Field
              label={t('propose.categoryLabel')}
              htmlFor="prop-category"
              error={fieldError('categoryId')}
            >
              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <CategoryCombobox
                    id="prop-category"
                    value={field.value}
                    onChange={(val) => {
                      setApiError(null);
                      field.onChange(val);
                    }}
                    categories={sortedCategories}
                    disabled={isSubmitting || loadingCategories || isResubmit}
                    invalid={Boolean(errors.categoryId)}
                    placeholder={t('propose.categoryPlaceholder')}
                    searchPlaceholder={t('propose.categorySearchPlaceholder')}
                    emptyText={t('propose.noCategories')}
                    ariaLabel={t('propose.categoryLabel')}
                  />
                )}
              />
            </Field>

            {/* Brand Select (when category permits brands) */}
            {selectedCategory && brandReq !== 'none' && (
              <Field
                label={
                  brandReq === 'required' ? t('propose.brandLabel') : t('propose.brandOptional')
                }
                htmlFor="prop-brand"
                error={fieldError('brandId')}
              >
                <Controller
                  control={control}
                  name="brandId"
                  render={({ field }) => (
                    <Select
                      value={field.value || 'none'}
                      onValueChange={(val) => {
                        setApiError(null);
                        field.onChange(val === 'none' ? '' : val);
                      }}
                      disabled={isSubmitting || loadingBrands}
                    >
                      <SelectTrigger id="prop-brand">
                        <SelectValue placeholder={t('propose.brandPlaceholder')} />
                      </SelectTrigger>
                      <SelectContent>
                        {brandReq !== 'required' && (
                          <SelectItem value="none">{t('propose.noBrandOption')}</SelectItem>
                        )}
                        {brands.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>
            )}

            {/* plan/51: kind of product; digital only for an allowed shop */}
            {!isResubmit && digitalAllowed ? (
              <Field label={t('propose.kindLabel')} htmlFor="prop-kind">
                <Controller
                  control={control}
                  name="kind"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={isSubmitting}
                    >
                      <SelectTrigger id="prop-kind">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PRODUCT_KINDS.map((k) => (
                          <SelectItem key={k} value={k}>
                            {t(`propose.kinds.${k}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </Field>
            ) : !isResubmit ? (
              <p className="text-xs text-muted-foreground">{t('propose.digitalAsk')}</p>
            ) : null}

            {/* Product Title */}
            <Field label={t('propose.titleLabel')} htmlFor="prop-title" error={fieldError('title')}>
              <Input
                id="prop-title"
                {...register('title')}
                disabled={isSubmitting}
                placeholder={t('propose.titlePlaceholder')}
                invalid={Boolean(errors.title)}
              />
            </Field>

            {/* SKU and Pricing */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!isResubmit && (
                <Field label={t('propose.skuLabel')} htmlFor="prop-sku" error={fieldError('sku')}>
                  <Input
                    id="prop-sku"
                    {...register('sku')}
                    disabled={isSubmitting}
                    placeholder={t('propose.skuPlaceholder')}
                  />
                </Field>
              )}

              <Field
                label={t('propose.priceLabel')}
                htmlFor="prop-price"
                error={fieldError('price')}
              >
                <Input
                  id="prop-price"
                  {...register('price')}
                  onKeyDown={(e) => decimalKeyDownHandler(e, currencyExp)}
                  onPaste={(e) => decimalPasteHandler(e, undefined, currencyExp)}
                  disabled={isSubmitting}
                  placeholder="0.00"
                />
              </Field>

              <Field label={t('propose.currencyLabel')} htmlFor="prop-currency">
                <Controller
                  control={control}
                  name="currency"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={isSubmitting}
                    >
                      <SelectTrigger id="prop-currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {OFFER_CURRENCIES.map((c) => (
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

            <p className="text-xs text-muted-foreground">
              {t(
                (product?.kind ?? watch('kind')) === 'physical'
                  ? 'propose.offerHint'
                  : 'propose.offerHintDigital',
              )}
            </p>

            {/* Description */}
            <Field
              label={t('propose.descriptionLabel')}
              htmlFor="prop-description"
              error={fieldError('description')}
            >
              <textarea
                id="prop-description"
                {...register('description')}
                disabled={isSubmitting}
                placeholder={t('propose.descriptionPlaceholder')}
                rows={3}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </Field>

            <ProposalPhotosField photos={photos} disabled={isSubmitting} />
            {tilePreview && photos.items[0] && !photos.items[0].error ? (
              <TilePreview
                photoUrl={photos.items[0].url}
                title={watch('title')}
                price={watch('price')}
                currency={selectedCurrency}
                categoryId={selectedCategoryId}
                categories={categoryMap}
              />
            ) : null}
            {removesBackground && photos.items[0]?.file && !photos.items[0].error ? (
              <div className="flex items-start gap-2">
                <Checkbox
                  id="prop-remove-background"
                  checked={!keepBackground}
                  disabled={isSubmitting}
                  aria-describedby="prop-remove-background-hint"
                  onCheckedChange={(checked) => setKeepBackground(checked !== true)}
                />
                <div>
                  <label htmlFor="prop-remove-background" className="text-sm font-medium">
                    {t('propose.tile.removeBackground')}
                  </label>
                  <p id="prop-remove-background-hint" className="text-xs text-muted-foreground">
                    {t('propose.tile.removeBackgroundHint')}
                  </p>
                </div>
              </div>
            ) : null}
          </ModalBody>

          <ModalFooter className="border-t p-4 sm:p-6 shrink-0 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t('propose.cancel')}
            </Button>
            {photosBusy ? (
              <p className="mr-auto text-xs text-muted-foreground" role="status">
                {t('propose.photos.wait')}
              </p>
            ) : null}
            <Button type="submit" loading={isSubmitting} disabled={photosBusy}>
              {isResubmit
                ? isSubmitting
                  ? t('propose.resubmitting')
                  : t('propose.resubmit')
                : isSubmitting
                  ? t('propose.submitting')
                  : t('propose.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
