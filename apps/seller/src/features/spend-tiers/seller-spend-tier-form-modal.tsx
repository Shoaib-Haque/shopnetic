'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  SPEND_TIER_MAX_STEPS,
  sellerCreateSpendTierInputSchema,
  updateSpendTierInputSchema,
  type SpendTierView,
} from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  Switch,
  toDatetimeLocal,
  toIsoFromLocal,
} from '@shopnetic/ui';
import { Plus, Trash2 } from 'lucide-react';
import { createSellerSpendTier, SellerSpendTierError, updateSellerSpendTier } from './api';

interface StepRow {
  thresholdStr: string;
  saveStr: string;
}

export interface SellerSpendTierFormModalProps {
  open: boolean;
  tier: SpendTierView | null;
  onClose: () => void;
  onSaved: (tier: SpendTierView) => void;
}

function minorToInput(minor: number | null): string {
  return minor === null ? '' : (minor / 100).toFixed(2);
}

function inputToMinor(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function validateStepsLive(
  rows: readonly StepRow[],
  tErrors: (key: string) => string,
): Record<string, string> {
  const errs: Record<string, string> = {};
  const parsed = rows.map((r) => ({
    thresholdMinor: inputToMinor(r.thresholdStr),
    saveMinor: inputToMinor(r.saveStr),
  }));
  for (let i = 0; i < parsed.length; i++) {
    const cur = parsed[i]!;
    if (
      cur.thresholdMinor === null ||
      cur.thresholdMinor < 100 ||
      cur.thresholdMinor > 10_000_000
    ) {
      errs[`steps[${i}].thresholdMinor`] = tErrors('thresholdRange');
    }
    if (cur.saveMinor === null || cur.saveMinor <= 0) {
      errs[`steps[${i}].saveMinor`] = tErrors('savePositive');
    } else if (cur.thresholdMinor !== null && cur.saveMinor >= cur.thresholdMinor) {
      errs[`steps[${i}].saveMinor`] = tErrors('saveBelowThreshold');
    }
    if (i > 0) {
      const prev = parsed[i - 1]!;
      if (
        cur.thresholdMinor !== null &&
        prev.thresholdMinor !== null &&
        cur.thresholdMinor <= prev.thresholdMinor
      ) {
        errs[`steps[${i}].thresholdMinor`] = tErrors('thresholdRising');
      }
      if (cur.saveMinor !== null && prev.saveMinor !== null && cur.saveMinor <= prev.saveMinor) {
        errs[`steps[${i}].saveMinor`] = tErrors('saveRising');
      }
    }
  }
  return errs;
}

export function SellerSpendTierFormModal({
  open,
  tier,
  onClose,
  onSaved,
}: SellerSpendTierFormModalProps) {
  const t = useTranslations('spendTiers.form');
  const tc = useTranslations('coupons.form');
  const tErrors = useTranslations('spendTiers.errors');

  const isEdit = tier !== null;
  const locked = isEdit && tier.hasUses;

  const [name, setName] = useState('');
  const [steps, setSteps] = useState<StepRow[]>([{ thresholdStr: '60.00', saveStr: '6.00' }]);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [budgetStr, setBudgetStr] = useState('');
  const [appliesToSaleItems, setAppliesToSaleItems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [touchedSteps, setTouchedSteps] = useState<
    Record<number, { threshold?: boolean; save?: boolean }>
  >({});

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setFormError(null);
    setSubmitted(false);
    setTouchedSteps({});
    if (tier) {
      setName(tier.name);
      setSteps(
        tier.steps.map((s) => ({
          thresholdStr: minorToInput(s.thresholdMinor),
          saveStr: minorToInput(s.saveMinor),
        })),
      );
      setStartsAt(toDatetimeLocal(tier.startsAt));
      setEndsAt(toDatetimeLocal(tier.endsAt));
      setBudgetStr(minorToInput(tier.budgetMinor));
      setAppliesToSaleItems(tier.appliesToSaleItems);
    } else {
      const now = new Date();
      const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
      setName('');
      setSteps([{ thresholdStr: '60.00', saveStr: '6.00' }]);
      setStartsAt(toDatetimeLocal(now.toISOString()));
      setEndsAt(toDatetimeLocal(nextMonth.toISOString()));
      setBudgetStr('');
      setAppliesToSaleItems(false);
    }
  }, [open, tier]);

  const liveStepErrors = locked ? {} : validateStepsLive(steps, tErrors);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);

    const errs: Record<string, string> = { ...liveStepErrors };
    if (!name.trim()) errs.name = tErrors('nameRequired');
    if (new Date(endsAt) <= new Date(startsAt)) {
      errs.endsAt = tErrors('endsAfterStarts');
    }

    const mappedSteps = steps.map((s) => ({
      thresholdMinor: inputToMinor(s.thresholdStr) ?? 0,
      saveMinor: inputToMinor(s.saveStr) ?? 0,
    }));

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    const budgetMinor = inputToMinor(budgetStr);

    if (!isEdit) {
      const parsed = sellerCreateSpendTierInputSchema.safeParse({
        ownerType: 'seller',
        name: name.trim(),
        appliesToSaleItems,
        ...(budgetMinor !== null ? { budgetMinor } : {}),
        startsAt: toIsoFromLocal(startsAt),
        endsAt: toIsoFromLocal(endsAt),
        steps: mappedSteps,
      });
      if (!parsed.success) {
        const zErrs: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const path = issue.path
            .map((p, idx) => (typeof p === 'number' ? `[${p}]` : idx === 0 ? p : `.${p}`))
            .join('');
          zErrs[path] = issue.message;
        }
        setFieldErrors(zErrs);
        return;
      }
    } else {
      const parsed = updateSpendTierInputSchema.safeParse({
        expectedUpdatedAt: tier.updatedAt,
        name: name.trim(),
        endsAt: toIsoFromLocal(endsAt),
        budgetMinor,
        ...(locked
          ? {}
          : { appliesToSaleItems, startsAt: toIsoFromLocal(startsAt), steps: mappedSteps }),
      });
      if (!parsed.success) {
        const zErrs: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const path = issue.path
            .map((p, idx) => (typeof p === 'number' ? `[${p}]` : idx === 0 ? p : `.${p}`))
            .join('');
          zErrs[path] = issue.message;
        }
        setFieldErrors(zErrs);
        return;
      }
    }

    setSaving(true);
    setFieldErrors({});
    setFormError(null);

    try {
      const saved = isEdit
        ? await updateSellerSpendTier(tier.id, {
            expectedUpdatedAt: tier.updatedAt,
            name: name.trim(),
            endsAt: toIsoFromLocal(endsAt),
            budgetMinor,
            ...(locked
              ? {}
              : {
                  appliesToSaleItems,
                  startsAt: toIsoFromLocal(startsAt),
                  steps: mappedSteps,
                }),
          })
        : await createSellerSpendTier({
            ownerType: 'seller',
            name: name.trim(),
            appliesToSaleItems,
            ...(budgetMinor !== null ? { budgetMinor } : {}),
            startsAt: toIsoFromLocal(startsAt),
            endsAt: toIsoFromLocal(endsAt),
            steps: mappedSteps,
          });
      onSaved(saved);
    } catch (err) {
      if (err instanceof SellerSpendTierError) {
        if (err.code === 'CONFLICT') {
          setFormError(tErrors('stale'));
        } else if (err.status === 422 && err.field) {
          setFieldErrors({ [err.field]: err.detail ?? tErrors('save') });
        } else {
          setFormError(err.detail ?? tErrors('save'));
        }
      } else {
        setFormError(tErrors('save'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={(next: boolean) => (!next ? onClose() : undefined)}>
      <ModalContent className="max-h-[90vh] max-w-xl overflow-y-auto p-6 pr-6">
        <ModalHeader>
          <ModalTitle>{isEdit ? t('editTitle', { name: tier.name }) : t('createTitle')}</ModalTitle>
        </ModalHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {locked && (
            <p className="rounded-md border border-warning bg-warning-muted p-3 text-xs text-foreground">
              {t('lockedHint')}
            </p>
          )}
          {formError && (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive-muted p-3 text-xs text-destructive"
            >
              {formError}
            </p>
          )}

          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="seller-spend-tier-name">
              {t('name')}
            </label>
            <Input
              id="seller-spend-tier-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {fieldErrors.name && <p className="text-xs text-destructive">{fieldErrors.name}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t('stepsLabel')}</span>
              {!locked && steps.length < SPEND_TIER_MAX_STEPS && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-9"
                  onClick={() => setSteps((prev) => [...prev, { thresholdStr: '', saveStr: '' }])}
                >
                  <Plus className="mr-1 size-3.5" aria-hidden />
                  {t('addStep')}
                </Button>
              )}
            </div>
            <div className="space-y-2">
              {steps.map((row, idx) => {
                const showT = submitted || Boolean(touchedSteps[idx]?.threshold);
                const showS = submitted || Boolean(touchedSteps[idx]?.save);
                const tErr =
                  fieldErrors[`steps[${idx}].thresholdMinor`] ??
                  (showT ? liveStepErrors[`steps[${idx}].thresholdMinor`] : undefined);
                const sErr =
                  fieldErrors[`steps[${idx}].saveMinor`] ??
                  (showS ? liveStepErrors[`steps[${idx}].saveMinor`] : undefined);
                return (
                  <div key={idx} className="rounded-md border p-3 space-y-2">
                    <div className="flex items-end gap-2">
                      <div className="flex-1 space-y-1">
                        <label
                          className="text-xs font-medium text-muted-foreground"
                          htmlFor={`seller-tier-step-threshold-${idx}`}
                        >
                          {t('threshold')}
                        </label>
                        <Input
                          id={`seller-tier-step-threshold-${idx}`}
                          type="number"
                          min={1}
                          max={100000}
                          step="0.01"
                          value={row.thresholdStr}
                          disabled={locked}
                          onChange={(e) =>
                            setSteps((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, thresholdStr: e.target.value } : r,
                              ),
                            )
                          }
                          onBlur={() =>
                            setTouchedSteps((prev) => ({
                              ...prev,
                              [idx]: { ...prev[idx], threshold: true },
                            }))
                          }
                        />
                      </div>
                      <div className="flex-1 space-y-1">
                        <label
                          className="text-xs font-medium text-muted-foreground"
                          htmlFor={`seller-tier-step-save-${idx}`}
                        >
                          {t('saveAmount')}
                        </label>
                        <Input
                          id={`seller-tier-step-save-${idx}`}
                          type="number"
                          min={0.01}
                          step="0.01"
                          value={row.saveStr}
                          disabled={locked}
                          onChange={(e) =>
                            setSteps((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, saveStr: e.target.value } : r,
                              ),
                            )
                          }
                          onBlur={() =>
                            setTouchedSteps((prev) => ({
                              ...prev,
                              [idx]: { ...prev[idx], save: true },
                            }))
                          }
                        />
                      </div>
                      {!locked && steps.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t('removeStep')}
                          className="min-h-10 min-w-10 text-destructive"
                          onClick={() => {
                            setSteps((prev) => prev.filter((_, i) => i !== idx));
                            setTouchedSteps((prev) => {
                              const next: Record<number, { threshold?: boolean; save?: boolean }> =
                                {};
                              for (const [k, v] of Object.entries(prev)) {
                                const n = Number(k);
                                if (n < idx) next[n] = v;
                                else if (n > idx) next[n - 1] = v;
                              }
                              return next;
                            });
                            setFieldErrors((prev) => {
                              const next: Record<string, string> = {};
                              for (const [k, v] of Object.entries(prev)) {
                                if (!k.startsWith('steps[')) next[k] = v;
                              }
                              return next;
                            });
                          }}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      )}
                    </div>
                    {tErr && <p className="text-xs text-destructive">{tErr}</p>}
                    {sErr && <p className="text-xs text-destructive">{sErr}</p>}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="seller-spend-tier-starts">
                {tc('startsAt')}
              </label>
              <Input
                id="seller-spend-tier-starts"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                disabled={locked}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="seller-spend-tier-ends">
                {tc('endsAt')}
              </label>
              <Input
                id="seller-spend-tier-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
              {fieldErrors.endsAt && (
                <p className="text-xs text-destructive">{fieldErrors.endsAt}</p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="seller-spend-tier-budget">
              {tc('budget')}
            </label>
            <Input
              id="seller-spend-tier-budget"
              type="number"
              min={0.01}
              step="0.01"
              value={budgetStr}
              onChange={(e) => setBudgetStr(e.target.value)}
            />
            {fieldErrors.budgetMinor && (
              <p className="text-xs text-destructive">{fieldErrors.budgetMinor}</p>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="text-sm" htmlFor="seller-spend-tier-sale">
              {t('appliesToSaleItems')}
            </label>
            <Switch
              id="seller-spend-tier-sale"
              aria-label={t('appliesToSaleItems')}
              checked={appliesToSaleItems}
              onCheckedChange={setAppliesToSaleItems}
              disabled={locked}
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" loading={saving} disabled={saving}>
              {isEdit ? t('save') : t('create')}
            </Button>
          </div>
        </form>
      </ModalContent>
    </Modal>
  );
}
