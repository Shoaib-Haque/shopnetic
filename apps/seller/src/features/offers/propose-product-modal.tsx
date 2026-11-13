'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  type Product,
  currencySchema,
  decimalToMinor,
  getCurrencyExponent,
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
  notify,
} from '@shopnetic/ui';
import { PackagePlus } from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  decimalKeyDownHandler,
  decimalPasteHandler,
} from '@/lib/numeric-input';
import { fetchCatalogCategories, proposeProduct, type CatalogCategoryOption } from './api';

export interface ProposeProductModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProposed?: (product: Product) => void;
}

const proposeFormSchema = z
  .object({
    categoryId: z.string().uuid('propose.err.categoryRequired'),
    title: z.string().trim().min(2, 'propose.err.titleMin').max(200, 'propose.err.titleMax'),
    sku: z.string().trim().max(64, 'propose.err.skuInvalid').optional().or(z.literal('')),
    price: z.string().trim().optional().or(z.literal('')),
    currency: currencySchema,
    description: z.string().trim().max(2000).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (data.price && data.price.trim() !== '') {
      const priceMinorStr = decimalToMinor(data.price, data.currency);
      const priceMinor = priceMinorStr !== null ? BigInt(priceMinorStr) : null;
      if (priceMinor === null || priceMinor <= 0n) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['price'],
          message: 'propose.err.pricePositive',
        });
      }
    }
  });

type ProposeFormValues = z.infer<typeof proposeFormSchema>;

export function ProposeProductModal({ open, onOpenChange, onProposed }: ProposeProductModalProps) {
  const t = useTranslations('offers');
  const [categories, setCategories] = useState<CatalogCategoryOption[]>([]);
  const [loadingCategories, setLoadingCategories] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ProposeFormValues>({
    resolver: zodResolver(proposeFormSchema),
    defaultValues: {
      categoryId: '',
      title: '',
      sku: '',
      price: '',
      currency: 'USD',
      description: '',
    },
  });

  const selectedCurrency = watch('currency');
  const currencyExp = getCurrencyExponent(selectedCurrency);

  useEffect(() => {
    if (open) {
      reset({
        categoryId: '',
        title: '',
        sku: '',
        price: '',
        currency: 'USD',
        description: '',
      });
      setLoadingCategories(true);
      fetchCatalogCategories()
        .then(setCategories)
        .catch(() => setCategories([]))
        .finally(() => setLoadingCategories(false));
    }
  }, [open, reset]);

  const fieldError = (name: Path<ProposeFormValues>) => {
    const err = errors[name];
    if (!err?.message) return undefined;
    return t(err.message as Parameters<typeof t>[0]);
  };

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const formatBreadcrumb = (c: CatalogCategoryOption): string => {
    const parts: string[] = [];
    let current: CatalogCategoryOption | undefined = c;
    while (current) {
      parts.unshift(current.name['en'] || current.slug);
      if (!current.parentId) break;
      current = categoryMap.get(current.parentId);
    }
    return parts.join(' > ');
  };

  const formattedCategories = categories
    .map((cat) => ({
      ...cat,
      label: formatBreadcrumb(cat),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  const onSubmit = async (data: ProposeFormValues) => {
    try {
      const pMinor = data.price?.trim() ? decimalToMinor(data.price, data.currency) : null;

      const description = data.description?.trim()
        ? {
            en: {
              type: 'doc' as const,
              content: [
                {
                  type: 'paragraph' as const,
                  content: [{ type: 'text' as const, text: data.description.trim() }],
                },
              ],
            },
          }
        : undefined;

      const proposed = await proposeProduct({
        categoryId: data.categoryId,
        title: { en: data.title },
        description,
        basePriceMinor: pMinor ? Number(pMinor) : null,
        currency: data.price?.trim() ? data.currency : null,
        initialVariantSku: data.sku?.trim() || undefined,
      });

      notify.saved(t('propose.messages.proposalSubmitted'));
      onOpenChange(false);
      onProposed?.(proposed);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('propose.messages.proposalFailed');
      notify.error(msg);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-xl max-h-[90vh] flex flex-col p-0">
        <ModalHeader className="border-b p-4 sm:p-6 pb-4 shrink-0">
          <div className="flex items-center gap-2">
            <PackagePlus className="h-5 w-5 text-primary" />
            <ModalTitle>{t('propose.modalTitle')}</ModalTitle>
          </div>
          <ModalDescription>{t('propose.modalSubtitle')}</ModalDescription>
        </ModalHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
          <ModalBody className="flex-1 overflow-y-auto space-y-4 p-4 sm:p-6">
            {/* Category Select */}
            <Field
              label={t('propose.categoryLabel')}
              htmlFor="prop-category"
              error={fieldError('categoryId')}
            >
              <Controller
                control={control}
                name="categoryId"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={isSubmitting || loadingCategories}
                  >
                    <SelectTrigger id="prop-category">
                      <SelectValue placeholder={t('propose.categoryPlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {formattedCategories.map((cat) => (
                        <SelectItem key={cat.id} value={cat.id}>
                          {cat.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </Field>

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
              <Field label={t('propose.skuLabel')} htmlFor="prop-sku" error={fieldError('sku')}>
                <Input
                  id="prop-sku"
                  {...register('sku')}
                  disabled={isSubmitting}
                  placeholder={t('propose.skuPlaceholder')}
                />
              </Field>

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
            <Button type="submit" loading={isSubmitting}>
              {isSubmitting ? t('propose.submitting') : t('propose.submit')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
