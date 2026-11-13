'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  isValidPostalCode,
  WAREHOUSE_CITY_MAX,
  WAREHOUSE_LINE1_MAX,
  WAREHOUSE_LINE2_MAX,
  WAREHOUSE_NAME_MAX,
  WAREHOUSE_POSTAL_MAX,
  WAREHOUSE_STATE_MAX,
  type Warehouse,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  notify,
} from '@shopnetic/ui';
import { CountryCombobox } from './country-combobox';
import { createWarehouse, updateWarehouse, SellerApiError } from './api';

export interface WarehouseFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  warehouse: Warehouse | null;
  onSaved: (saved: Warehouse) => void;
}

const warehouseFormSchema = z
  .object({
    name: z.string().trim().min(1, 'warehouses.form.err.nameRequired').max(WAREHOUSE_NAME_MAX),
    isDefault: z.boolean().default(false),
    country: z.string().trim().length(2, 'warehouses.form.err.countryRequired'),
    line1: z.string().trim().min(1, 'warehouses.form.err.line1Required').max(WAREHOUSE_LINE1_MAX),
    line2: z.string().trim().max(WAREHOUSE_LINE2_MAX).optional().or(z.literal('')),
    city: z.string().trim().min(1, 'warehouses.form.err.cityRequired').max(WAREHOUSE_CITY_MAX),
    state: z.string().trim().max(WAREHOUSE_STATE_MAX).optional().or(z.literal('')),
    postalCode: z
      .string()
      .trim()
      .min(1, 'warehouses.form.err.postalRequired')
      .max(WAREHOUSE_POSTAL_MAX),
  })
  .superRefine((data, ctx) => {
    if (data.country && data.postalCode) {
      if (!isValidPostalCode(data.country, data.postalCode)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['postalCode'],
          message: 'warehouses.form.err.postalInvalid',
        });
      }
    }
  });

type WarehouseFormValues = z.infer<typeof warehouseFormSchema>;

export function WarehouseFormModal({
  open,
  onOpenChange,
  warehouse,
  onSaved,
}: WarehouseFormModalProps) {
  const t = useTranslations('warehouses');
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const isEdit = Boolean(warehouse);

  const defaultValues: WarehouseFormValues = {
    name: warehouse?.name ?? '',
    isDefault: warehouse?.isDefault ?? false,
    country: warehouse?.address?.country ?? '',
    line1: warehouse?.address?.line1 ?? '',
    line2: warehouse?.address?.line2 ?? '',
    city: warehouse?.address?.city ?? '',
    state: warehouse?.address?.state ?? '',
    postalCode: warehouse?.address?.postalCode ?? '',
  };

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<WarehouseFormValues>({
    resolver: zodResolver(warehouseFormSchema),
    defaultValues,
  });

  useEffect(() => {
    if (open) {
      reset({
        name: warehouse?.name ?? '',
        isDefault: warehouse?.isDefault ?? false,
        country: warehouse?.address?.country ?? '',
        line1: warehouse?.address?.line1 ?? '',
        line2: warehouse?.address?.line2 ?? '',
        city: warehouse?.address?.city ?? '',
        state: warehouse?.address?.state ?? '',
        postalCode: warehouse?.address?.postalCode ?? '',
      });
      setConfirmDiscard(false);
    }
  }, [open, warehouse, reset]);

  const handleClose = () => {
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onOpenChange(false);
    }
  };

  const onSubmit = async (data: WarehouseFormValues) => {
    try {
      let saved: Warehouse;
      if (isEdit && warehouse) {
        saved = await updateWarehouse(warehouse.id, {
          name: data.name,
          isDefault: data.isDefault,
          address: {
            line1: data.line1,
            line2: data.line2 ? data.line2 : undefined,
            city: data.city,
            state: data.state ? data.state : undefined,
            postalCode: data.postalCode,
            country: data.country.toUpperCase(),
          },
          expectedUpdatedAt: warehouse.updatedAt,
        });
        notify.saved(t('messages.updated'));
      } else {
        saved = await createWarehouse({
          name: data.name,
          isDefault: data.isDefault,
          address: {
            line1: data.line1,
            line2: data.line2 ? data.line2 : undefined,
            city: data.city,
            state: data.state ? data.state : undefined,
            postalCode: data.postalCode,
            country: data.country.toUpperCase(),
          },
        });
        notify.saved(t('messages.created'));
      }
      onSaved(saved);
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof SellerApiError && err.status === 409) {
        notify.error(t('messages.conflict'));
      } else {
        const msg = err instanceof Error ? err.message : t('messages.saveFailed');
        notify.error(msg);
      }
    }
  };

  const fieldError = (name: Path<WarehouseFormValues>) => {
    const err = errors[name];
    if (!err?.message) return undefined;
    return t(err.message as Parameters<typeof t>[0]);
  };

  return (
    <>
      <Modal open={open} onOpenChange={(o) => (!o ? handleClose() : onOpenChange(true))}>
        <ModalContent className="max-w-xl max-h-[90vh] flex flex-col p-0">
          <ModalHeader className="shrink-0 border-b border-border p-4 sm:p-6 pb-4">
            <ModalTitle>{isEdit ? t('form.editTitle') : t('form.createTitle')}</ModalTitle>
            <ModalDescription>{t('form.subtitle')}</ModalDescription>
          </ModalHeader>

          <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
            <ModalBody className="flex-1 overflow-y-auto space-y-4 p-4 sm:p-6">
              <Field label={t('form.name')} htmlFor="wh-name" error={fieldError('name')}>
                <Input
                  id="wh-name"
                  {...register('name')}
                  placeholder={t('form.namePlaceholder')}
                  disabled={isSubmitting}
                  invalid={Boolean(errors.name)}
                />
              </Field>

              <div className="flex items-center space-x-2 pt-1 pb-1">
                <Controller
                  control={control}
                  name="isDefault"
                  render={({ field }) => (
                    <Checkbox
                      id="wh-default"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSubmitting}
                    />
                  )}
                />
                <label
                  htmlFor="wh-default"
                  className="text-xs font-medium leading-none cursor-pointer select-none"
                >
                  {t('form.isDefault')}
                </label>
              </div>

              <div className="space-y-3 pt-2">
                <Field label={t('form.country')} htmlFor="wh-country" error={fieldError('country')}>
                  <Controller
                    control={control}
                    name="country"
                    render={({ field }) => (
                      <CountryCombobox
                        id="wh-country"
                        value={field.value}
                        onChange={field.onChange}
                        disabled={isSubmitting}
                        invalid={Boolean(errors.country)}
                        placeholder={t('form.selectCountry')}
                        searchPlaceholder={t('form.searchCountry')}
                        emptyText={t('form.noCountries')}
                      />
                    )}
                  />
                </Field>

                <Field label={t('form.line1')} htmlFor="wh-line1" error={fieldError('line1')}>
                  <Input
                    id="wh-line1"
                    {...register('line1')}
                    placeholder={t('form.line1Placeholder')}
                    disabled={isSubmitting}
                    invalid={Boolean(errors.line1)}
                  />
                </Field>

                <Field label={t('form.line2')} htmlFor="wh-line2" error={fieldError('line2')}>
                  <Input
                    id="wh-line2"
                    {...register('line2')}
                    placeholder={t('form.line2Placeholder')}
                    disabled={isSubmitting}
                    invalid={Boolean(errors.line2)}
                  />
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label={t('form.city')} htmlFor="wh-city" error={fieldError('city')}>
                    <Input
                      id="wh-city"
                      {...register('city')}
                      disabled={isSubmitting}
                      invalid={Boolean(errors.city)}
                    />
                  </Field>
                  <Field label={t('form.state')} htmlFor="wh-state" error={fieldError('state')}>
                    <Input
                      id="wh-state"
                      {...register('state')}
                      disabled={isSubmitting}
                      invalid={Boolean(errors.state)}
                    />
                  </Field>
                </div>

                <Field
                  label={t('form.postalCode')}
                  htmlFor="wh-postal-code"
                  error={fieldError('postalCode')}
                >
                  <Input
                    id="wh-postal-code"
                    {...register('postalCode')}
                    disabled={isSubmitting}
                    invalid={Boolean(errors.postalCode)}
                  />
                </Field>
              </div>
            </ModalBody>

            <ModalFooter className="shrink-0 border-t border-border p-4 sm:p-6 pt-3">
              <Button type="button" variant="outline" onClick={handleClose} disabled={isSubmitting}>
                {t('form.cancel')}
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? t('form.saving') : t('form.save')}
              </Button>
            </ModalFooter>
          </form>
        </ModalContent>
      </Modal>

      {confirmDiscard && (
        <Modal open={confirmDiscard} onOpenChange={setConfirmDiscard}>
          <ModalContent className="max-w-md">
            <ModalHeader>
              <ModalTitle>{t('form.discardTitle')}</ModalTitle>
              <ModalDescription>{t('form.discardMessage')}</ModalDescription>
            </ModalHeader>
            <ModalFooter className="gap-2">
              <Button variant="outline" onClick={() => setConfirmDiscard(false)}>
                {t('form.discardCancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirmDiscard(false);
                  onOpenChange(false);
                }}
              >
                {t('form.discardConfirm')}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}
    </>
  );
}
