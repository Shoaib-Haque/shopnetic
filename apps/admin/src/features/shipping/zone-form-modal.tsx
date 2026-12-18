'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { US_STATES, type ShippingZoneView } from '@shopnetic/contracts';
import { Field, Input, Switch, cn } from '@shopnetic/ui';
import { FormModal } from '@/components/crud/form-modal';
import { createZone, updateZone } from './api';
import { parseZoneForm, shippingError, toZoneForm, type ZoneForm } from './zone-form';

type TextField = Exclude<keyof ZoneForm, 'states' | 'delivers' | 'way'>;
const WAYS = ['own_staff', 'carrier'] as const;

/** Create or change a zone. What was typed stays after any failed save (F2). */
export function ZoneFormModal({
  zone,
  carrierAvailable,
  onClose,
  onSaved,
  onStale,
}: {
  /** `null` = new zone. */
  zone: ShippingZoneView | null;
  /** False while no carrier is set up: "Carrier" stays off, with the reason (plan/50 SH-T29). */
  carrierAvailable: boolean;
  onClose: () => void;
  onSaved: (zone: ShippingZoneView) => void;
  /** Someone else changed or deleted it: the list behind should be read again. */
  onStale: () => void;
}) {
  const t = useTranslations('shipping');
  const [start] = useState(() => toZoneForm(zone));
  const [form, setForm] = useState(start);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const working = useRef(false);

  const isRest = zone?.isRest ?? false;
  const parsed = parseZoneForm(form, isRest);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  const set = (patch: Partial<ZoneForm>): void => {
    setForm((f) => ({ ...f, ...patch }));
    setFailure(null);
  };
  const errorOf = (field: keyof ZoneForm): string | undefined => {
    const key = submitted ? parsed.errors?.[field] : undefined;
    return key && t(`errors.${key}`);
  };

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitted(true);
    if (!parsed.body || working.current) return;
    working.current = true;
    setSaving(true);
    setFailure(null);
    try {
      onSaved(
        zone
          ? await updateZone(zone.id, { ...parsed.body, expectedUpdatedAt: zone.updatedAt })
          : await createZone(parsed.body),
      );
    } catch (err) {
      const { key, taken } = shippingError(err);
      setFailure(t(`errors.${key}`, { taken }));
      if (key === 'stale' || key === 'gone') onStale();
    } finally {
      working.current = false;
      setSaving(false);
    }
  }

  const textField = (
    field: TextField,
    opts: { money?: boolean; hint?: string; inputMode?: 'decimal' | 'numeric' } = {},
  ) => (
    <Field
      label={t(`form.${field}`)}
      htmlFor={`zone-${field}`}
      hint={opts.hint}
      error={errorOf(field)}
    >
      <div className="relative">
        {opts.money && (
          <span
            className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-muted-foreground"
            aria-hidden="true"
          >
            $
          </span>
        )}
        <Input
          id={`zone-${field}`}
          value={form[field]}
          inputMode={opts.inputMode}
          disabled={saving}
          aria-invalid={errorOf(field) !== undefined}
          className={cn('h-11', opts.money && 'pl-7')}
          onChange={(e) => set({ [field]: e.target.value })}
        />
      </div>
    </Field>
  );

  return (
    <FormModal
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(zone ? 'form.editTitle' : 'form.createTitle')}
      description={isRest ? t('form.restHint') : undefined}
      onSubmit={(e) => void submit(e)}
      submitting={saving}
      submitLabel={t('save')}
      dirty={dirty}
      size="lg"
    >
      <div className="space-y-5">
        {failure && (
          <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {failure}
          </p>
        )}
        {textField('name')}
        {!isRest && (
          <>
            <fieldset className="space-y-1.5" disabled={saving}>
              <legend className="text-sm font-medium">{t('form.states')}</legend>
              <div className="flex flex-wrap gap-1.5">
                {US_STATES.map((s) => {
                  const on = form.states.includes(s);
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        set({
                          states: on ? form.states.filter((x) => x !== s) : [...form.states, s],
                        })
                      }
                      className={cn(
                        'h-11 w-12 rounded-md border text-sm font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                        on
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background hover:bg-muted',
                      )}
                    >
                      {s}
                    </button>
                  );
                })}
              </div>
              {errorOf('states') && (
                <p role="alert" className="text-xs text-destructive">
                  {errorOf('states')}
                </p>
              )}
            </fieldset>
            {textField('zips', { hint: t('form.zipsHint') })}
          </>
        )}

        <label
          htmlFor="zone-delivers"
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3"
        >
          <Switch
            id="zone-delivers"
            checked={form.delivers}
            onCheckedChange={(delivers) => set({ delivers })}
            disabled={saving}
            wrappedInLabel
          />
          <span>
            <span className="block text-sm font-medium">{t('form.delivers')}</span>
            <span className="text-xs text-muted-foreground">{t('form.deliversHint')}</span>
          </span>
        </label>

        <fieldset className="space-y-1.5" disabled={saving}>
          <legend className="text-sm font-medium">{t('form.way')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {WAYS.map((way) => {
              // A zone that is a carrier zone already may keep it (its orders still need labels).
              const off = way === 'carrier' && !carrierAvailable && start.way !== 'carrier';
              return (
                <label
                  key={way}
                  className={cn(
                    'flex min-h-11 items-start gap-3 rounded-lg border p-3 text-sm',
                    form.way === way ? 'border-primary' : 'border-border',
                    off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                  )}
                >
                  <input
                    type="radio"
                    name="zone-way"
                    value={way}
                    checked={form.way === way}
                    disabled={off}
                    onChange={() => set({ way })}
                    className="mt-0.5 h-4 w-4 accent-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                  <span>
                    <span className="block font-medium">{t(`form.ways.${way}`)}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(off ? 'form.carrierOff' : `form.waysHint.${way}`)}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          {textField('baseFee', { money: true, inputMode: 'decimal' })}
          {textField('baseKg', { inputMode: 'decimal' })}
          {textField('extraKg', { money: true, inputMode: 'decimal' })}
          {textField('freeOver', {
            money: true,
            inputMode: 'decimal',
            hint: t('form.freeOverHint'),
          })}
          {textField('daysMin', { inputMode: 'numeric' })}
          {textField('daysMax', { inputMode: 'numeric', hint: t('form.daysHint') })}
        </div>
      </div>
    </FormModal>
  );
}
