'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  VOLUME_MAX_BPS,
  VOLUME_MAX_QTY,
  VOLUME_MAX_STEPS,
  VOLUME_MIN_QTY,
  type VolumePriceStep,
  type VolumePriceView,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  toDatetimeLocal,
  toIsoFromLocal,
  type AsyncMultiSelectOption,
  useClearFieldErrorsOnChange,
} from '@shopnetic/ui';
import {
  SellerVolumePriceError,
  createSellerVolumePrice,
  listSellerVolumeProductOptions,
  updateSellerVolumePrice,
} from './api';

export interface VolumePriceFormModalProps {
  open: boolean;
  rule: VolumePriceView | null;
  onClose: () => void;
  onSaved: (rule: VolumePriceView) => void;
}

interface StepRow {
  key: number;
  qty: string;
  percent: string;
}

let rowKey = 0;
const newRow = (qty = '', percent = ''): StepRow => ({ key: ++rowKey, qty, percent });

/** "12.5" → 1250; null when not a number. */
function percentToBps(val: string): number | null {
  const t = val.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

/**
 * C5 seller volume price form (plan/34 VP2): one product, 1–4 breaks with rising quantity and %,
 * optional start and end. Row errors sit under their field and clear when it changes.
 */
export function VolumePriceFormModal({ open, rule, onClose, onSaved }: VolumePriceFormModalProps) {
  const t = useTranslations('volumePrices.form');
  const te = useTranslations('volumePrices.errors');
  const isEdit = rule !== null;

  const [product, setProduct] = useState<AsyncMultiSelectOption[]>([]);
  const [rows, setRows] = useState<StepRow[]>([newRow('3', '5')]);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const watched: Record<string, unknown> = {
    productId: product,
    startsAt,
    endsAt: `${startsAt}|${endsAt}`,
  };
  rows.forEach((r, i) => {
    watched[`steps.${i}.minQty`] = r.qty;
    watched[`steps.${i}.percentBps`] = r.percent;
  });
  useClearFieldErrorsOnChange(watched, setFieldErrors);

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setFormError(null);
    setProduct(
      rule ? [{ id: rule.productId, label: rule.productTitle, sublabel: rule.productSlug }] : [],
    );
    setRows(
      rule
        ? rule.steps.map((s) => newRow(String(s.minQty), String(s.percentBps / 100)))
        : [newRow('3', '5')],
    );
    setStartsAt(rule?.startsAt ? toDatetimeLocal(rule.startsAt) : '');
    setEndsAt(rule?.endsAt ? toDatetimeLocal(rule.endsAt) : '');
  }, [open, rule]);

  const loadProducts = (q: string) =>
    listSellerVolumeProductOptions(q).then((list) =>
      list.map((p) => ({ id: p.productId, label: p.title, sublabel: p.slug })),
    );

  /** Client checks mirror the API (VP2); returns the steps or null with row errors set. */
  function validate(): VolumePriceStep[] | null {
    const errs: Record<string, string> = {};
    if (!isEdit && product.length === 0) errs.productId = te('productRequired');
    const steps: VolumePriceStep[] = [];
    rows.forEach((r, i) => {
      const qty = Number(r.qty.trim());
      const bps = percentToBps(r.percent);
      if (!Number.isInteger(qty) || qty < VOLUME_MIN_QTY || qty > VOLUME_MAX_QTY) {
        errs[`steps.${i}.minQty`] = te('qtyRange');
      } else if (i > 0 && qty <= (steps[i - 1]?.minQty ?? 0)) {
        errs[`steps.${i}.minQty`] = te('qtyRising');
      }
      if (bps === null || bps < 1 || bps > VOLUME_MAX_BPS) {
        errs[`steps.${i}.percentBps`] = te('percentRange');
      } else if (i > 0 && bps <= (steps[i - 1]?.percentBps ?? 0)) {
        errs[`steps.${i}.percentBps`] = te('percentRising');
      }
      steps.push({ minQty: qty, percentBps: bps ?? 0 });
    });
    if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
      errs.endsAt = te('endsAfterStarts');
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0 ? steps : null;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    const steps = validate();
    if (!steps) return;
    setSaving(true);
    try {
      const startsIso = startsAt ? toIsoFromLocal(startsAt) : null;
      const endsIso = endsAt ? toIsoFromLocal(endsAt) : null;
      const saved = rule
        ? await updateSellerVolumePrice(rule.id, {
            expectedUpdatedAt: rule.updatedAt,
            steps,
            startsAt: startsIso,
            endsAt: endsIso,
          })
        : await createSellerVolumePrice({
            productId: product[0]!.id,
            steps,
            startsAt: startsIso,
            endsAt: endsIso,
          });
      onSaved(saved);
    } catch (err) {
      if (err instanceof SellerVolumePriceError) {
        if (err.code === 'VOLUME_PRICE_EXISTS') {
          setFieldErrors((cur) => ({ ...cur, productId: te('exists') }));
        } else if (err.status === 409) {
          setFormError(te('stale'));
        } else if (err.field === 'productId') {
          setFieldErrors((cur) => ({ ...cur, productId: te('productNotSold') }));
        } else {
          setFormError(te('save'));
        }
      } else {
        setFormError(
          typeof navigator !== 'undefined' && !navigator.onLine ? te('offline') : te('save'),
        );
      }
    } finally {
      setSaving(false);
    }
  }

  const err = (key: string) =>
    fieldErrors[key] ? (
      <p className="text-xs text-destructive" role="alert">
        {fieldErrors[key]}
      </p>
    ) : null;

  return (
    <Modal open={open} onOpenChange={(next: boolean) => (!next ? onClose() : undefined)}>
      <ModalContent className="max-w-lg p-6">
        <ModalHeader>
          <ModalTitle>
            {rule ? t('editTitle', { name: rule.productTitle }) : t('createTitle')}
          </ModalTitle>
        </ModalHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
          {formError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {formError}
            </div>
          )}

          <div className="space-y-1">
            <span className="text-sm font-medium">{t('product')}</span>
            {isEdit ? (
              <p className="text-sm text-muted-foreground">{rule.productTitle}</p>
            ) : (
              <AsyncMultiSelect
                id="vp-product"
                value={product}
                onChange={setProduct}
                loadOptions={loadProducts}
                labels={{
                  add: t('chooseProduct'),
                  searchPlaceholder: t('searchProducts'),
                  empty: t('noProducts'),
                  loading: t('loadingProducts'),
                  error: t('productsFailed'),
                  remove: (name: string) => t('removeProduct', { name }),
                }}
                invalid={Boolean(fieldErrors.productId)}
                max={1}
                ariaLabel={t('product')}
              />
            )}
            <p className="text-xs text-muted-foreground">{t('productHint')}</p>
            {err('productId')}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('breaks')}</legend>
            <p className="text-xs text-muted-foreground">{t('breaksHint')}</p>
            {rows.map((r, i) => (
              <div key={r.key} className="flex items-start gap-2">
                <div className="flex-1 space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor={`vp-qty-${r.key}`}>
                    {t('minQty')}
                  </label>
                  <Input
                    id={`vp-qty-${r.key}`}
                    inputMode="numeric"
                    value={r.qty}
                    onChange={(e) =>
                      setRows((cur) =>
                        cur.map((x) => (x.key === r.key ? { ...x, qty: e.target.value } : x)),
                      )
                    }
                    aria-invalid={Boolean(fieldErrors[`steps.${i}.minQty`])}
                  />
                  {err(`steps.${i}.minQty`)}
                </div>
                <div className="flex-1 space-y-1">
                  <label className="text-xs text-muted-foreground" htmlFor={`vp-pct-${r.key}`}>
                    {t('percent')}
                  </label>
                  <Input
                    id={`vp-pct-${r.key}`}
                    inputMode="decimal"
                    value={r.percent}
                    onChange={(e) =>
                      setRows((cur) =>
                        cur.map((x) => (x.key === r.key ? { ...x, percent: e.target.value } : x)),
                      )
                    }
                    aria-invalid={Boolean(fieldErrors[`steps.${i}.percentBps`])}
                  />
                  {err(`steps.${i}.percentBps`)}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-5 min-h-11"
                  disabled={rows.length <= 1}
                  aria-label={t('removeBreak', { n: i + 1 })}
                  onClick={() => setRows((cur) => cur.filter((x) => x.key !== r.key))}
                >
                  {t('remove')}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={rows.length >= VOLUME_MAX_STEPS}
              onClick={() => setRows((cur) => [...cur, newRow()])}
            >
              {t('addBreak')}
            </Button>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="vp-starts">
                {t('startsAt')}
              </label>
              <Input
                id="vp-starts"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('startsHint')}</p>
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="vp-ends">
                {t('endsAt')}
              </label>
              <Input
                id="vp-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                aria-invalid={Boolean(fieldErrors.endsAt)}
              />
              <p className="text-xs text-muted-foreground">{t('endsHint')}</p>
              {err('endsAt')}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="min-h-11">
              {t('cancel')}
            </Button>
            <Button type="submit" loading={saving} disabled={saving} className="min-h-11">
              {isEdit ? t('save') : t('create')}
            </Button>
          </div>
        </form>
      </ModalContent>
    </Modal>
  );
}
