'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslations } from 'next-intl';
import { Check, Plus } from 'lucide-react';
import { US_STATES, type AddressView } from '@shopnetic/contracts';
import { Button, Input, Field, notify } from '@shopnetic/ui';
import { AnimatedCollapse } from '@shopnetic/ui/motion';

const addressFormSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  line1: z.string().trim().min(1).max(100),
  line2: z.string().trim().max(100).optional().or(z.literal('')),
  city: z.string().trim().min(1).max(60),
  state: z.enum(US_STATES),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{5}(-\d{4})?$/),
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{1,14}$/)
    .optional()
    .or(z.literal('')),
  isDefault: z.boolean().default(false),
});

type AddressFormValues = z.infer<typeof addressFormSchema>;

export interface StepShippingAddressProps {
  addresses: AddressView[];
  selectedAddressId: string | null;
  isOpen: boolean;
  isCompleted: boolean;
  onOpen: () => void;
  onSelectAddress: (addressId: string) => Promise<void>;
  onAddressCreated: (address: AddressView) => void;
  /** plan/51 DG-P9: every item is digital; the address is asked as the billing address. */
  billing?: boolean;
}

export function StepShippingAddress({
  addresses,
  selectedAddressId,
  isOpen,
  isCompleted,
  onOpen,
  onSelectAddress,
  onAddressCreated,
  billing = false,
}: StepShippingAddressProps) {
  const t = useTranslations('checkout.steps.shipping');
  const tErrors = useTranslations('checkout.errors');
  const [showAddForm, setShowAddForm] = useState(addresses.length === 0);
  const [savingAddress, setSavingAddress] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);

  const selectedAddress = addresses.find((a) => a.id === selectedAddressId) ?? null;

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddressFormValues>({
    resolver: zodResolver(addressFormSchema),
    defaultValues: {
      fullName: '',
      line1: '',
      line2: '',
      city: '',
      state: 'TX',
      postalCode: '',
      phone: '',
      isDefault: addresses.length === 0,
    },
  });

  const onSubmitNewAddress = async (values: AddressFormValues) => {
    setSavingAddress(true);
    try {
      const res = await fetch('/api/addresses', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fullName: values.fullName,
          line1: values.line1,
          line2: values.line2 && values.line2.length > 0 ? values.line2 : null,
          city: values.city,
          state: values.state,
          postalCode: values.postalCode,
          phone: values.phone && values.phone.length > 0 ? values.phone : null,
          country: 'US',
          isDefault: values.isDefault,
        }),
      });

      const json = await res.json().catch(() => null);

      if (!res.ok) {
        if (json?.error?.code === 'ADDRESS_LIMIT') {
          notify.error(t('addressLimit'));
          return;
        }
        notify.error(json?.error?.message ?? tErrors('saveAddressFailed'));
        return;
      }

      if (json?.data) {
        const created = json.data as AddressView;
        onAddressCreated(created);
        reset();
        setShowAddForm(false);
        await onSelectAddress(created.id);
      }
    } catch {
      notify.error(tErrors('saveAddressNetwork'));
    } finally {
      setSavingAddress(false);
    }
  };

  const handleCardSelect = async (addressId: string) => {
    if (selectingId) return;
    setSelectingId(addressId);
    try {
      await onSelectAddress(addressId);
    } finally {
      setSelectingId(null);
    }
  };

  return (
    <section className="rounded-card bg-surface p-4 sm:p-6 shadow-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-caption font-bold ${
              isCompleted
                ? 'bg-success text-success-foreground'
                : isOpen
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground'
            }`}
          >
            {isCompleted ? <Check className="h-4 w-4" /> : '1'}
          </span>
          <div>
            <h2 className="text-h3 text-foreground">{t(billing ? 'billingTitle' : 'title')}</h2>
            {billing && <p className="text-caption text-muted-foreground">{t('billingNote')}</p>}
          </div>
        </div>

        {isCompleted && !isOpen && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpen}
            className="text-primary hover:text-primary/90 font-medium h-11 min-h-[44px] min-w-[44px] px-3"
          >
            {t('change')}
          </Button>
        )}
      </div>

      {/* Completed summary line */}
      {!isOpen && isCompleted && selectedAddress && (
        <div className="mt-2 text-body-sm text-muted-foreground pl-10">
          <span className="font-semibold text-foreground">{selectedAddress.fullName}</span>,{' '}
          {selectedAddress.line1}
          {selectedAddress.line2 ? `, ${selectedAddress.line2}` : ''}, {selectedAddress.city},{' '}
          {selectedAddress.state} {selectedAddress.postalCode}
        </div>
      )}

      {/* Open step content */}
      <AnimatedCollapse open={isOpen} className="mt-4 pl-0 sm:pl-10">
        <div className="space-y-4">
          {addresses.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-body-sm font-semibold text-foreground">{t('savedTitle')}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {addresses.map((addr) => {
                  const isSelected = addr.id === selectedAddressId;
                  const isBusy = selectingId === addr.id;
                  return (
                    <div
                      key={addr.id}
                      onClick={() => void handleCardSelect(addr.id)}
                      className={`relative flex flex-col justify-between rounded-card border p-4 cursor-pointer transition-all ${
                        isSelected
                          ? 'border-primary bg-primary/5 ring-1 ring-primary'
                          : 'border-border hover:border-primary/50 bg-background'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">{addr.fullName}</span>
                          {addr.isDefault && (
                            <span className="text-caption font-medium bg-muted text-muted-foreground rounded px-1.5 py-0.5">
                              {t('defaultBadge')}
                            </span>
                          )}
                        </div>
                        <p className="text-caption text-muted-foreground">
                          {addr.line1}
                          {addr.line2 ? `, ${addr.line2}` : ''}
                        </p>
                        <p className="text-caption text-muted-foreground">
                          {addr.city}, {addr.state} {addr.postalCode}
                        </p>
                        {addr.phone && (
                          <p className="text-caption text-muted-foreground">{addr.phone}</p>
                        )}
                      </div>

                      <div className="mt-3 pt-2 border-t border-border/50 flex items-center justify-between">
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'primary' : 'outline'}
                          loading={isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCardSelect(addr.id);
                          }}
                          className="h-11 min-h-[44px] text-caption font-semibold px-4"
                        >
                          {t(billing ? 'useForBilling' : 'deliverHere')}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Add New Address Toggle / Form */}
          {!showAddForm && addresses.length > 0 ? (
            <div>
              {addresses.length >= 20 ? (
                <div className="rounded-control border border-warning/40 bg-warning-muted p-3 text-caption text-warning-foreground">
                  {t('addressLimit')}
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddForm(true)}
                  className="gap-1.5 h-11 min-h-[44px] px-4"
                >
                  <Plus className="h-4 w-4" />
                  {t('addNew')}
                </Button>
              )}
            </div>
          ) : addresses.length >= 20 ? (
            <div className="rounded-control border border-warning/40 bg-warning-muted p-3 text-caption text-warning-foreground">
              {t('addressLimit')}
            </div>
          ) : (
            <form
              onSubmit={handleSubmit(onSubmitNewAddress)}
              className="rounded-card border border-border/80 bg-background p-4 sm:p-5 space-y-4"
            >
              <h3 className="text-body-sm font-semibold text-foreground">{t('addNew')}</h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field
                  label={t('fullName')}
                  htmlFor="fullName"
                  error={errors.fullName ? t('validation.fullNameRequired') : undefined}
                >
                  <Input id="fullName" {...register('fullName')} placeholder="Jane Doe" />
                </Field>

                <Field
                  label={t('phone')}
                  htmlFor="phone"
                  hint={t('phoneHelper')}
                  error={errors.phone ? t('validation.phoneInvalid') : undefined}
                >
                  <Input id="phone" {...register('phone')} placeholder="+15551234567" />
                </Field>
              </div>

              <Field
                label={t('line1')}
                htmlFor="line1"
                error={errors.line1 ? t('validation.line1Required') : undefined}
              >
                <Input id="line1" {...register('line1')} placeholder="123 Main St" />
              </Field>

              <Field label={t('line2')} htmlFor="line2">
                <Input id="line2" {...register('line2')} placeholder="Apt 4B" />
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field
                  label={t('city')}
                  htmlFor="city"
                  error={errors.city ? t('validation.cityRequired') : undefined}
                >
                  <Input id="city" {...register('city')} placeholder="Austin" />
                </Field>

                <Field
                  label={t('state')}
                  htmlFor="state"
                  error={errors.state ? t('validation.stateRequired') : undefined}
                >
                  <select
                    id="state"
                    {...register('state')}
                    className="flex h-10 w-full rounded-control border border-input bg-background px-3 py-2 text-body-sm ring-offset-background focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    {US_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label={t('postalCode')}
                  htmlFor="postalCode"
                  error={errors.postalCode ? t('validation.postalCodeInvalid') : undefined}
                >
                  <Input id="postalCode" {...register('postalCode')} placeholder="78701" />
                </Field>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isDefault"
                  {...register('isDefault')}
                  className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
                />
                <label
                  htmlFor="isDefault"
                  className="text-caption text-muted-foreground cursor-pointer"
                >
                  {t('isDefault')}
                </label>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <Button
                  type="submit"
                  loading={savingAddress}
                  className="h-11 min-h-[44px] px-6 font-semibold"
                >
                  {t('saveAddress')}
                </Button>
                {addresses.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setShowAddForm(false)}
                    className="h-11 min-h-[44px] px-5"
                  >
                    {t('cancel')}
                  </Button>
                )}
              </div>
            </form>
          )}
        </div>
      </AnimatedCollapse>
    </section>
  );
}
