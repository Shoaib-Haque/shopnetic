'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { TaxCodeLine } from './tax-code-line';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  OFFER_PRICE_MAX_MINOR,
  OFFER_QTY_MAX,
  HANDLING_DAYS_MAX,
  type CatalogSearchResultItem,
  type CatalogSearchResultVariant,
  type Offer,
  type OfferCondition,
  type Warehouse,
  type SupportedCurrencyCode,
  currencySchema,
  decimalToMinor,
  minorToDecimal,
  getCurrencyExponent,
  OFFER_CURRENCIES,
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
  Switch,
  notify,
} from '@shopnetic/ui';
import { AlertCircle, Tag, Boxes } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  decimalKeyDownHandler,
  decimalPasteHandler,
  integerKeyDownHandler,
  integerPasteHandler,
} from '@/lib/numeric-input';
import { createOffer, getOffer, updateOffer, SellerApiError } from './api';

export interface OfferFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offer: Offer | null;
  selectedProduct?: CatalogSearchResultItem | null;
  selectedVariant?: CatalogSearchResultVariant | null;
  warehouses: Warehouse[];
  onSaved: (saved: Offer) => void;
  /** plan/53 SD-T21: a new offer starts at the shop policy's handling time (1 when none). */
  defaultHandlingDays?: number;
}

const CONDITIONS: OfferCondition[] = [
  'new',
  'refurbished_like_new',
  'refurbished_good',
  'used_like_new',
  'used_good',
  'used_fair',
];

const offerFormSchema = z
  .object({
    price: z.string().trim().min(1, 'form.err.priceRequired'),
    currency: currencySchema,
    salePrice: z.string().trim().optional().or(z.literal('')),
    saleStartsAt: z.string().trim().optional().or(z.literal('')),
    saleEndsAt: z.string().trim().optional().or(z.literal('')),
    compareAt: z.string().trim().optional().or(z.literal('')),
    condition: z.enum([
      'new',
      'refurbished_like_new',
      'refurbished_good',
      'used_like_new',
      'used_good',
      'used_fair',
    ]),
    conditionNotes: z
      .string()
      .trim()
      .max(500, 'form.err.conditionNotesMax')
      .optional()
      .or(z.literal('')),
    handlingDays: z
      .string()
      .trim()
      .refine(
        (v) => /^\d+$/.test(v) && Number(v) >= 0 && Number(v) <= HANDLING_DAYS_MAX,
        'form.err.handlingDaysInvalid',
      ),
    changedMindReturnable: z.boolean(),
    minQty: z
      .string()
      .trim()
      .refine(
        (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= OFFER_QTY_MAX,
        'form.err.minQtyInvalid',
      ),
    maxQty: z
      .string()
      .trim()
      .refine(
        (v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= OFFER_QTY_MAX),
        'form.err.maxQtyInvalid',
      )
      .optional()
      .or(z.literal('')),
    initialStock: z.string().trim().optional().or(z.literal('')),
    warehouseId: z.string().trim().optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    const priceMinorStr = decimalToMinor(data.price, data.currency);
    const priceMinor = priceMinorStr !== null ? BigInt(priceMinorStr) : null;
    if (priceMinor === null || priceMinor <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['price'],
        message: 'form.err.pricePositive',
      });
    } else if (priceMinor > BigInt(OFFER_PRICE_MAX_MINOR)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['price'],
        message: 'form.err.priceMaxExceeded',
      });
    }

    if (data.salePrice && data.salePrice.trim() !== '') {
      const saleMinorStr = decimalToMinor(data.salePrice, data.currency);
      const saleMinor = saleMinorStr !== null ? BigInt(saleMinorStr) : null;
      if (saleMinor !== null && priceMinor !== null && saleMinor >= priceMinor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['salePrice'],
          message: 'form.err.salePriceLower',
        });
      }
    }

    if (data.saleStartsAt && data.saleEndsAt) {
      if (new Date(data.saleEndsAt) <= new Date(data.saleStartsAt)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['saleEndsAt'],
          message: 'form.err.saleEndAfterStart',
        });
      }
    }

    if (data.maxQty && data.minQty) {
      if (Number(data.maxQty) < Number(data.minQty)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxQty'],
          message: 'form.err.maxQtyMinOrder',
        });
      }
    }

    const initStockNum = parseInt(data.initialStock || '0', 10);
    if (initStockNum > 0 && !data.warehouseId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['warehouseId'],
        message: 'form.err.warehouseRequiredForStock',
      });
    }
  });

type OfferFormValues = z.infer<typeof offerFormSchema>;

export function OfferFormModal({
  open,
  onOpenChange,
  offer,
  selectedProduct,
  selectedVariant,
  warehouses,
  onSaved,
  defaultHandlingDays = 1,
}: OfferFormModalProps) {
  const t = useTranslations('offers');
  const isEdit = Boolean(offer);
  // plan/51: a digital offer has no condition, shipping time, returns or stock.
  const digital = (offer?.productKind ?? selectedProduct?.kind ?? 'physical') !== 'physical';

  const [conflictError, setConflictError] = useState<string | null>(null);
  // Set after a 409 on edit once the latest offer is loaded; kept while the form resets to it.
  const [reloadedAfterConflict, setReloadedAfterConflict] = useState(false);
  const [duplicateOfferError, setDuplicateOfferError] = useState<boolean>(false);

  const defaultValues: OfferFormValues = {
    price: offer ? minorToDecimal(offer.priceMinor, offer.currency) : '',
    currency: (offer?.currency ?? 'USD') as SupportedCurrencyCode,
    salePrice: offer?.salePriceMinor ? minorToDecimal(offer.salePriceMinor, offer.currency) : '',
    saleStartsAt: offer?.saleStartsAt ? offer.saleStartsAt.slice(0, 10) : '',
    saleEndsAt: offer?.saleEndsAt ? offer.saleEndsAt.slice(0, 10) : '',
    compareAt: offer?.compareAtMinor ? minorToDecimal(offer.compareAtMinor, offer.currency) : '',
    condition: offer?.condition ?? 'new',
    conditionNotes: offer?.conditionNotes ?? '',
    handlingDays: String(offer?.handlingDays ?? defaultHandlingDays),
    changedMindReturnable: offer?.changedMindReturnable ?? true,
    minQty: String(offer?.minQty ?? 1),
    maxQty: offer?.maxQty ? String(offer.maxQty) : '',
    initialStock: '0',
    warehouseId: warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? '',
  };

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<OfferFormValues>({
    resolver: zodResolver(offerFormSchema),
    defaultValues,
  });

  const selectedCurrency = watch('currency');
  // New offers: USD only (OFFER_CURRENCIES). An older offer keeps showing its own currency.
  const currencyOptions = OFFER_CURRENCIES.some((c) => c.code === selectedCurrency)
    ? OFFER_CURRENCIES
    : [...OFFER_CURRENCIES, ...SUPPORTED_CURRENCIES.filter((c) => c.code === selectedCurrency)];
  const currencyExp = getCurrencyExponent(selectedCurrency);

  useEffect(() => {
    if (!open) setReloadedAfterConflict(false);
  }, [open]);

  useEffect(() => {
    if (open) {
      setConflictError(null);
      setDuplicateOfferError(false);
      reset({
        price: offer ? minorToDecimal(offer.priceMinor, offer.currency) : '',
        currency: (offer?.currency ?? 'USD') as SupportedCurrencyCode,
        salePrice: offer?.salePriceMinor
          ? minorToDecimal(offer.salePriceMinor, offer.currency)
          : '',
        saleStartsAt: offer?.saleStartsAt ? offer.saleStartsAt.slice(0, 10) : '',
        saleEndsAt: offer?.saleEndsAt ? offer.saleEndsAt.slice(0, 10) : '',
        compareAt: offer?.compareAtMinor
          ? minorToDecimal(offer.compareAtMinor, offer.currency)
          : '',
        condition: offer?.condition ?? 'new',
        conditionNotes: offer?.conditionNotes ?? '',
        handlingDays: String(offer?.handlingDays ?? defaultHandlingDays),
        changedMindReturnable: offer?.changedMindReturnable ?? true,
        minQty: String(offer?.minQty ?? 1),
        maxQty: offer?.maxQty ? String(offer.maxQty) : '',
        initialStock: '0',
        warehouseId: warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? '',
      });
    }
  }, [open, offer, selectedProduct, reset, warehouses]);

  const onSubmit = async (data: OfferFormValues) => {
    setConflictError(null);
    setDuplicateOfferError(false);

    try {
      const pMinor = decimalToMinor(data.price, data.currency);
      if (!pMinor) return;
      const sMinor = data.salePrice?.trim() ? decimalToMinor(data.salePrice, data.currency) : null;
      const cMinor = data.compareAt?.trim() ? decimalToMinor(data.compareAt, data.currency) : null;

      let saved: Offer;
      if (isEdit && offer) {
        // Currency is fixed after create (the picker is disabled on edit), so it isn't sent:
        // an older non-USD offer can still be edited.
        saved = await updateOffer(offer.id, {
          priceMinor: pMinor,
          salePriceMinor: sMinor,
          saleStartsAt: data.saleStartsAt ? new Date(data.saleStartsAt).toISOString() : null,
          saleEndsAt: data.saleEndsAt ? new Date(data.saleEndsAt).toISOString() : null,
          compareAtMinor: cMinor,
          condition: data.condition,
          conditionNotes: data.conditionNotes ? data.conditionNotes : null,
          handlingDays: parseInt(data.handlingDays, 10),
          changedMindReturnable: data.changedMindReturnable,
          minQty: parseInt(data.minQty, 10),
          maxQty: data.maxQty ? parseInt(data.maxQty, 10) : null,
          expectedUpdatedAt: offer.updatedAt,
        });
        notify.saved(t('messages.offerUpdated'));
      } else {
        const variantId = selectedVariant?.id;
        if (!variantId) {
          notify.error('No variant selected');
          return;
        }

        const initialStockNum = parseInt(data.initialStock || '0', 10);

        saved = await createOffer({
          variantId,
          priceMinor: pMinor,
          currency: data.currency,
          salePriceMinor: sMinor ?? undefined,
          saleStartsAt: data.saleStartsAt ? new Date(data.saleStartsAt).toISOString() : undefined,
          saleEndsAt: data.saleEndsAt ? new Date(data.saleEndsAt).toISOString() : undefined,
          compareAtMinor: cMinor ?? undefined,
          condition: data.condition,
          conditionNotes: data.conditionNotes ? data.conditionNotes : undefined,
          handlingDays: parseInt(data.handlingDays, 10),
          changedMindReturnable: data.changedMindReturnable,
          minQty: parseInt(data.minQty, 10),
          maxQty: data.maxQty ? parseInt(data.maxQty, 10) : undefined,
          initialStock: digital || isNaN(initialStockNum) ? 0 : initialStockNum,
          warehouseId: digital ? undefined : data.warehouseId || undefined,
        });
        notify.saved(t('messages.offerCreated'));
      }
      onSaved(saved);
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof SellerApiError) {
        if (
          err.code === 'OFFER_ALREADY_EXISTS' ||
          (err.status === 409 && err.message.includes('already exists'))
        ) {
          setDuplicateOfferError(true);
          return;
        }
        if (err.status === 409) {
          if (isEdit && offer) {
            try {
              // Load the latest offer so the form (and the list row) show what is saved now.
              const latest = await getOffer(offer.id);
              setReloadedAfterConflict(true);
              onSaved(latest);
              return;
            } catch {
              // fall through to the plain conflict message
            }
          }
          setConflictError(t('messages.conflict'));
          return;
        }
      }
      const msg = err instanceof Error ? err.message : t('messages.saveFailed');
      notify.error(msg);
    }
  };

  const fieldError = (name: Path<OfferFormValues>) => {
    const err = errors[name];
    if (!err?.message) return undefined;
    return t(err.message as Parameters<typeof t>[0]);
  };

  const titleText = isEdit
    ? t('form.editTitle')
    : t('form.createTitle', {
        title: selectedProduct?.title?.en ?? selectedProduct?.slug ?? 'Product',
      });

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl max-h-[90vh] flex flex-col p-0">
        <ModalHeader className="border-b p-4 sm:p-6 pb-4 shrink-0">
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-primary" />
            <ModalTitle>{titleText}</ModalTitle>
          </div>
          <ModalDescription>
            {isEdit
              ? t('form.editSubtitle', { sku: offer?.skuCode || offer?.id.slice(0, 8) || '' })
              : t('form.createSubtitle', {
                  variant:
                    selectedVariant?.selections
                      .map((sel) => sel.optionValueLabel?.en ?? sel.optionValueCode ?? '')
                      .filter((label) => label !== '')
                      .join(' / ') || t('form.standardVariant'),
                  sku: selectedVariant?.skuCode || '—',
                })}
          </ModalDescription>
          <TaxCodeLine variantId={offer?.variantId ?? selectedVariant?.id ?? null} />
        </ModalHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
          <ModalBody className="flex-1 overflow-y-auto space-y-4 p-4 sm:p-6">
            {/* Duplicate Offer Alert (Corner Case #3) */}
            {duplicateOfferError && (
              <div
                role="alert"
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-1"
              >
                <div className="flex items-center gap-2 font-semibold">
                  <AlertCircle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                  <span>{t('form.duplicateOfferTitle')}</span>
                </div>
                <p>{t('form.duplicateOfferMessage')}</p>
              </div>
            )}

            {/* Conflict Alert */}
            {reloadedAfterConflict && !conflictError && (
              <div
                role="alert"
                className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground"
              >
                {t('messages.conflictReloaded')}
              </div>
            )}
            {conflictError && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive flex items-center gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{conflictError}</span>
              </div>
            )}

            {/* Pricing Section */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('form.price')} htmlFor="off-price" error={fieldError('price')}>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs text-muted-foreground">$</span>
                  <Input
                    id="off-price"
                    className="pl-7"
                    {...register('price')}
                    onKeyDown={(e) => decimalKeyDownHandler(e, currencyExp)}
                    onPaste={(e) => decimalPasteHandler(e, undefined, currencyExp)}
                    disabled={isSubmitting}
                    invalid={Boolean(errors.price)}
                    placeholder="0.00"
                  />
                </div>
              </Field>

              <Field
                label={t('form.currency')}
                htmlFor="off-currency"
                error={fieldError('currency')}
              >
                <Controller
                  control={control}
                  name="currency"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={isSubmitting || isEdit}
                    >
                      <SelectTrigger id="off-currency">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {currencyOptions.map((c) => (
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

            {/* Sale Schedule */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field
                label={t('form.salePrice')}
                htmlFor="off-sale-price"
                error={fieldError('salePrice')}
              >
                <Input
                  id="off-sale-price"
                  {...register('salePrice')}
                  onKeyDown={(e) => decimalKeyDownHandler(e, currencyExp)}
                  onPaste={(e) => decimalPasteHandler(e, undefined, currencyExp)}
                  disabled={isSubmitting}
                  invalid={Boolean(errors.salePrice)}
                  placeholder="Optional sale price"
                />
              </Field>

              <Field
                label={t('form.saleStartsAt')}
                htmlFor="off-sale-start"
                error={fieldError('saleStartsAt')}
              >
                <Input
                  id="off-sale-start"
                  type="date"
                  {...register('saleStartsAt')}
                  disabled={isSubmitting}
                />
              </Field>

              <Field
                label={t('form.saleEndsAt')}
                htmlFor="off-sale-end"
                error={fieldError('saleEndsAt')}
              >
                <Input
                  id="off-sale-end"
                  type="date"
                  {...register('saleEndsAt')}
                  disabled={isSubmitting}
                  invalid={Boolean(errors.saleEndsAt)}
                />
              </Field>
            </div>

            {/* Compare At Price */}
            <Field
              label={t('form.compareAt')}
              htmlFor="off-compare-at"
              error={fieldError('compareAt')}
            >
              <Input
                id="off-compare-at"
                {...register('compareAt')}
                onKeyDown={(e) => decimalKeyDownHandler(e, currencyExp)}
                onPaste={(e) => decimalPasteHandler(e, undefined, currencyExp)}
                disabled={isSubmitting}
                placeholder="Optional strike-through list price"
              />
            </Field>

            {digital ? (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
                {t('digital.formNote')}
              </p>
            ) : (
              <>
                {/* Condition */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label={t('form.condition')} htmlFor="off-condition">
                    <Controller
                      control={control}
                      name="condition"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                          disabled={isSubmitting}
                        >
                          <SelectTrigger id="off-condition">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CONDITIONS.map((cond) => (
                              <SelectItem key={cond} value={cond}>
                                {t(`conditions.${cond}` as Parameters<typeof t>[0])}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>

                  <Field
                    label={t('form.handlingDays')}
                    htmlFor="off-handling-days"
                    error={fieldError('handlingDays')}
                  >
                    <Input
                      id="off-handling-days"
                      {...register('handlingDays')}
                      onKeyDown={integerKeyDownHandler}
                      onPaste={(e) => integerPasteHandler(e, undefined)}
                      disabled={isSubmitting}
                      invalid={Boolean(errors.handlingDays)}
                    />
                  </Field>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5">
                  <div className="space-y-0.5">
                    <label
                      id="off-changed-mind-returnable-label"
                      htmlFor="off-changed-mind-returnable"
                      className="text-sm font-medium text-foreground"
                    >
                      {t('form.acceptChangedMindReturns')}
                    </label>
                    <p className="text-xs text-muted-foreground">
                      {t('form.acceptChangedMindReturnsHint')}
                    </p>
                  </div>
                  <Controller
                    control={control}
                    name="changedMindReturnable"
                    render={({ field }) => (
                      <Switch
                        id="off-changed-mind-returnable"
                        aria-labelledby="off-changed-mind-returnable-label"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={isSubmitting}
                      />
                    )}
                  />
                </div>

                <Field
                  label={t('form.conditionNotes')}
                  htmlFor="off-condition-notes"
                  error={fieldError('conditionNotes')}
                >
                  <textarea
                    id="off-condition-notes"
                    {...register('conditionNotes')}
                    disabled={isSubmitting}
                    placeholder={t('form.conditionNotesPlaceholder')}
                    rows={2}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </Field>
              </>
            )}

            {/* Min & Max Order Quantities */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label={t('form.minQty')} htmlFor="off-min-qty" error={fieldError('minQty')}>
                <Input
                  id="off-min-qty"
                  {...register('minQty')}
                  onKeyDown={integerKeyDownHandler}
                  onPaste={(e) => integerPasteHandler(e, undefined)}
                  disabled={isSubmitting}
                  invalid={Boolean(errors.minQty)}
                />
              </Field>

              <Field label={t('form.maxQty')} htmlFor="off-max-qty" error={fieldError('maxQty')}>
                <Input
                  id="off-max-qty"
                  {...register('maxQty')}
                  onKeyDown={integerKeyDownHandler}
                  onPaste={(e) => integerPasteHandler(e, undefined)}
                  disabled={isSubmitting}
                  invalid={Boolean(errors.maxQty)}
                  placeholder="Unlimited"
                />
              </Field>
            </div>

            {/* Initial Stock (Only on creation) */}
            {!isEdit && !digital && (
              <div className="rounded-xl border p-4 bg-muted/20 space-y-3 pt-3">
                <div className="flex items-center gap-1.5 font-medium text-xs text-foreground">
                  <Boxes className="h-4 w-4 text-primary" />
                  <span>{t('form.initialStockTitle')}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field
                    label={t('form.initialStock')}
                    htmlFor="off-initial-stock"
                    error={fieldError('initialStock')}
                  >
                    <Input
                      id="off-initial-stock"
                      {...register('initialStock')}
                      onKeyDown={integerKeyDownHandler}
                      onPaste={(e) => integerPasteHandler(e, undefined)}
                      disabled={isSubmitting}
                    />
                  </Field>

                  <Field
                    label={t('form.initialWarehouse')}
                    htmlFor="off-initial-wh"
                    error={fieldError('warehouseId')}
                  >
                    <Controller
                      control={control}
                      name="warehouseId"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                          disabled={isSubmitting || warehouses.length === 0}
                        >
                          <SelectTrigger id="off-initial-wh">
                            <SelectValue placeholder={t('form.selectWarehouse')} />
                          </SelectTrigger>
                          <SelectContent>
                            {warehouses.map((wh) => (
                              <SelectItem key={wh.id} value={wh.id}>
                                {wh.name} {wh.isDefault ? `(${t('form.defaultWarehouse')})` : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>
                </div>
              </div>
            )}
          </ModalBody>

          <ModalFooter className="border-t p-4 sm:p-6 pt-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t('form.cancel')}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? t('form.saving') : isEdit ? t('form.save') : t('form.create')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
