'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  BOGO_MAX_PRODUCTS_PER_LIST,
  adminCreateBogoDealInputSchema,
  updateBogoDealInputSchema,
  type BogoDealView,
  type BogoRewardKind,
} from '@shopnetic/contracts';
import {
  AsyncMultiSelect,
  Button,
  Input,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  toDatetimeLocal,
  toIsoFromLocal,
  type AsyncMultiSelectOption,
  useClearFieldErrorsOnChange,
} from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { SellerCombobox } from '@/features/catalog/products/seller-combobox';
import { createAdminBogoDeal, listAdminBogoProductOptions, updateAdminBogoDeal } from './api';

export interface BogoDealFormModalProps {
  open: boolean;
  deal: BogoDealView | null;
  onClose: () => void;
  onSaved: (deal: BogoDealView) => void;
}

function moneyToMinor(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function percentToBps(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

function intOrNull(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isInteger(num) ? num : Number.NaN;
}

const toOption = (p: {
  productId: string;
  title: string;
  slug: string;
}): AsyncMultiSelectOption => ({
  id: p.productId,
  label: p.title,
  sublabel: p.slug,
});

/** Zod issue path → field key used by the form (`buyProductIds`, `percentBps`, …). */
function zodFieldErrors(issues: readonly { path: (string | number)[]; message: string }[]) {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? 'form');
    out[key] ??= issue.message;
  }
  return out;
}

export function BogoDealFormModal({ open, deal, onClose, onSaved }: BogoDealFormModalProps) {
  const t = useTranslations('coupons.bogoDeals.form');
  const tErrors = useTranslations('coupons.bogoDeals.errors');

  const isEdit = deal !== null;
  const locked = isEdit && deal.hasUses;

  const [name, setName] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [buyProducts, setBuyProducts] = useState<AsyncMultiSelectOption[]>([]);
  const [getProducts, setGetProducts] = useState<AsyncMultiSelectOption[]>([]);
  const [buyQtyStr, setBuyQtyStr] = useState('2');
  const [getQtyStr, setGetQtyStr] = useState('1');
  const [rewardKind, setRewardKind] = useState<BogoRewardKind>('free');
  // Kept apart so switching the kind and back restores what was typed (VERIFY_RULES section 3).
  const [percentStr, setPercentStr] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [maxSetsStr, setMaxSetsStr] = useState('');
  const [budgetStr, setBudgetStr] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [appliesToSaleItems, setAppliesToSaleItems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  // Lists cleared by a seller change, kept until the lists are edited by hand, so switching back
  // to that seller restores them (VERIFY_RULES section 3, round trip).
  const clearedLists = useRef<{
    sellerId: string;
    buy: AsyncMultiSelectOption[];
    get: AsyncMultiSelectOption[];
  } | null>(null);

  useClearFieldErrorsOnChange(
    {
      name,
      sellerId,
      buyProductIds: buyProducts,
      getProductIds: getProducts,
      buyQty: buyQtyStr,
      getQty: getQtyStr,
      percentBps: `${rewardKind}|${percentStr}`,
      amountMinor: `${rewardKind}|${amountStr}`,
      maxSetsPerOrder: maxSetsStr,
      budgetMinor: budgetStr,
      startsAt,
      endsAt: `${startsAt}|${endsAt}`,
    },
    setFieldErrors,
  );

  useEffect(() => {
    if (!open) return;
    clearedLists.current = null;
    setFieldErrors({});
    setFormError(null);
    if (deal) {
      setName(deal.name);
      setSellerId(deal.sellerId);
      setBuyProducts(deal.buyProducts.map(toOption));
      setGetProducts(deal.getProducts.map(toOption));
      setBuyQtyStr(String(deal.buyQty));
      setGetQtyStr(String(deal.getQty));
      setRewardKind(deal.rewardKind);
      setPercentStr(deal.percentBps !== null ? String(deal.percentBps / 100) : '');
      setAmountStr(deal.amountMinor !== null ? (deal.amountMinor / 100).toFixed(2) : '');
      setMaxSetsStr(deal.maxSetsPerOrder !== null ? String(deal.maxSetsPerOrder) : '');
      setBudgetStr(deal.budgetMinor !== null ? (deal.budgetMinor / 100).toFixed(2) : '');
      setStartsAt(toDatetimeLocal(deal.startsAt));
      setEndsAt(toDatetimeLocal(deal.endsAt));
      setAppliesToSaleItems(deal.appliesToSaleItems);
    } else {
      const now = new Date();
      setName('');
      setSellerId('');
      setBuyProducts([]);
      setGetProducts([]);
      setBuyQtyStr('2');
      setGetQtyStr('1');
      setRewardKind('free');
      setPercentStr('');
      setAmountStr('');
      setMaxSetsStr('');
      setBudgetStr('');
      setStartsAt(toDatetimeLocal(now.toISOString()));
      setEndsAt(toDatetimeLocal(new Date(now.getTime() + 30 * 86_400_000).toISOString()));
      setAppliesToSaleItems(false);
    }
  }, [open, deal]);

  const pickerLabels = {
    add: t('addProduct'),
    searchPlaceholder: t('searchProducts'),
    empty: t('noProducts'),
    loading: t('loadingProducts'),
    error: t('productsFailed'),
    remove: (label: string) => t('removeProduct', { name: label }),
  };
  const loadProducts = (q: string) =>
    sellerId
      ? listAdminBogoProductOptions(sellerId, q).then((rows) => rows.map(toOption))
      : Promise.resolve([]);

  const reward = {
    rewardKind,
    percentBps: rewardKind === 'percent' ? percentToBps(percentStr) : null,
    amountMinor: rewardKind === 'fixed' ? moneyToMinor(amountStr) : null,
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const budgetMinor = moneyToMinor(budgetStr);
    const maxSets = intOrNull(maxSetsStr);
    const terms = {
      buyQty: Number(buyQtyStr),
      getQty: Number(getQtyStr),
      ...reward,
      appliesToSaleItems,
      startsAt: toIsoFromLocal(startsAt),
      buyProductIds: buyProducts.map((p) => p.id),
      getProductIds: getProducts.map((p) => p.id),
    };

    const parsed = isEdit
      ? updateBogoDealInputSchema.safeParse({
          expectedUpdatedAt: deal.updatedAt,
          name: name.trim(),
          endsAt: toIsoFromLocal(endsAt),
          budgetMinor,
          maxSetsPerOrder: maxSets,
          ...(locked ? {} : terms),
        })
      : adminCreateBogoDealInputSchema.safeParse({
          ownerType: 'platform',
          sellerId,
          name: name.trim(),
          ...terms,
          maxSetsPerOrder: maxSets,
          ...(budgetMinor !== null ? { budgetMinor } : {}),
          endsAt: toIsoFromLocal(endsAt),
        });
    if (!parsed.success) {
      const errs = zodFieldErrors(parsed.error.issues);
      // Friendlier words for the common cases.
      if (errs.name) errs.name = tErrors('nameRequired');
      if (errs.sellerId) errs.sellerId = tErrors('sellerRequired');
      if (errs.buyProductIds) errs.buyProductIds = tErrors('productsRequired');
      if (errs.getProductIds) errs.getProductIds = tErrors('productsRequired');
      if (errs.buyQty) errs.buyQty = tErrors('qtyRange');
      if (errs.getQty) errs.getQty = tErrors('qtyRange');
      if (errs.percentBps) errs.percentBps = tErrors('percentRange');
      if (errs.amountMinor) errs.amountMinor = tErrors('amountPositive');
      if (errs.maxSetsPerOrder) errs.maxSetsPerOrder = tErrors('maxSetsRange');
      if (errs.budgetMinor) errs.budgetMinor = tErrors('budgetPositive');
      if (errs.endsAt) errs.endsAt = tErrors('endsAfterStarts');
      setFieldErrors(errs);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const saved = isEdit
        ? await updateAdminBogoDeal(deal.id, {
            expectedUpdatedAt: deal.updatedAt,
            name: name.trim(),
            endsAt: toIsoFromLocal(endsAt),
            budgetMinor,
            maxSetsPerOrder: maxSets,
            ...(locked ? {} : terms),
          })
        : await createAdminBogoDeal({
            ownerType: 'platform',
            sellerId,
            name: name.trim(),
            ...terms,
            maxSetsPerOrder: maxSets,
            ...(budgetMinor !== null ? { budgetMinor } : {}),
            endsAt: toIsoFromLocal(endsAt),
          });
      onSaved(saved);
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.code === 'CONFLICT') setFormError(tErrors('stale'));
        else if (err.status === 422 && err.details?.field === 'products')
          setFormError(tErrors('productsNotSold'));
        else if (err.status === 422 && err.details?.field)
          setFieldErrors({ [err.details.field]: err.details.detail ?? tErrors('save') });
        else setFormError(err.details?.detail ?? tErrors('save'));
      } else {
        setFormError(tErrors('save'));
      }
    } finally {
      setSaving(false);
    }
  };

  const err = (key: string) =>
    fieldErrors[key] ? <p className="text-xs text-destructive">{fieldErrors[key]}</p> : null;

  return (
    <Modal open={open} onOpenChange={(next: boolean) => (!next ? onClose() : undefined)}>
      <ModalContent className="max-h-[90vh] max-w-2xl overflow-y-auto p-6">
        <ModalHeader>
          <ModalTitle>{isEdit ? t('editTitle', { name: deal.name }) : t('createTitle')}</ModalTitle>
        </ModalHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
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
            <label className="text-sm font-medium" htmlFor="bogo-name">
              {t('name')}
            </label>
            <Input id="bogo-name" value={name} onChange={(e) => setName(e.target.value)} />
            {err('name')}
          </div>

          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="bogo-seller">
              {t('seller')}
            </label>
            {isEdit ? (
              <p className="text-sm text-muted-foreground">
                {deal.sellerName ?? t('unknownSeller')}
              </p>
            ) : (
              <SellerCombobox
                id="bogo-seller"
                value={sellerId}
                onChange={(next) => {
                  if (next === sellerId) return;
                  // The lists belong to one seller (CP-D29): a new seller starts them empty,
                  // and going back to the seller they were cleared for brings them back.
                  const memory = clearedLists.current;
                  if (memory && memory.sellerId === next) {
                    setBuyProducts(memory.buy);
                    setGetProducts(memory.get);
                    clearedLists.current = null;
                  } else {
                    if (buyProducts.length > 0 || getProducts.length > 0) {
                      clearedLists.current = {
                        sellerId,
                        buy: buyProducts,
                        get: getProducts,
                      };
                    }
                    setBuyProducts([]);
                    setGetProducts([]);
                  }
                  setSellerId(next);
                }}
                sellers={[]}
                invalid={Boolean(fieldErrors.sellerId)}
                placeholder={t('sellerPlaceholder')}
                ariaLabel={t('seller')}
              />
            )}
            <p className="text-xs text-muted-foreground">{t('sellerHint')}</p>
            {err('sellerId')}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="text-sm font-medium">{t('buyList')}</span>
              <AsyncMultiSelect
                id="bogo-buy"
                value={buyProducts}
                onChange={(next) => {
                  clearedLists.current = null;
                  setBuyProducts(next);
                }}
                loadOptions={loadProducts}
                labels={pickerLabels}
                disabled={locked || !sellerId}
                invalid={Boolean(fieldErrors.buyProductIds)}
                max={BOGO_MAX_PRODUCTS_PER_LIST}
                ariaLabel={t('buyList')}
              />
              {err('buyProductIds')}
            </div>
            <div className="space-y-1">
              <span className="text-sm font-medium">{t('getList')}</span>
              <AsyncMultiSelect
                id="bogo-get"
                value={getProducts}
                onChange={(next) => {
                  clearedLists.current = null;
                  setGetProducts(next);
                }}
                loadOptions={loadProducts}
                labels={pickerLabels}
                disabled={locked || !sellerId}
                invalid={Boolean(fieldErrors.getProductIds)}
                max={BOGO_MAX_PRODUCTS_PER_LIST}
                ariaLabel={t('getList')}
              />
              {err('getProductIds')}
            </div>
          </div>
          {!sellerId && !isEdit && (
            <p className="text-xs text-muted-foreground">{t('pickSellerFirst')}</p>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-buy-qty">
                {t('buyQty')}
              </label>
              <Input
                id="bogo-buy-qty"
                type="number"
                min={1}
                max={10}
                value={buyQtyStr}
                disabled={locked}
                onChange={(e) => setBuyQtyStr(e.target.value)}
              />
              {err('buyQty')}
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-get-qty">
                {t('getQty')}
              </label>
              <Input
                id="bogo-get-qty"
                type="number"
                min={1}
                max={10}
                value={getQtyStr}
                disabled={locked}
                onChange={(e) => setGetQtyStr(e.target.value)}
              />
              {err('getQty')}
            </div>
            <div className="col-span-2 space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-reward">
                {t('reward')}
              </label>
              <Select
                value={rewardKind}
                onValueChange={(v) => {
                  if (v === 'free' || v === 'percent' || v === 'fixed') setRewardKind(v);
                }}
                disabled={locked}
              >
                <SelectTrigger id="bogo-reward" className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="free">{t('rewardKinds.free')}</SelectItem>
                  <SelectItem value="percent">{t('rewardKinds.percent')}</SelectItem>
                  <SelectItem value="fixed">{t('rewardKinds.fixed')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {rewardKind === 'percent' && (
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-percent">
                {t('percent')}
              </label>
              <Input
                id="bogo-percent"
                type="number"
                min={0.01}
                max={100}
                step="0.01"
                value={percentStr}
                disabled={locked}
                onChange={(e) => setPercentStr(e.target.value)}
              />
              {err('percentBps')}
            </div>
          )}
          {rewardKind === 'fixed' && (
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-amount">
                {t('amount')}
              </label>
              <Input
                id="bogo-amount"
                type="number"
                min={0.01}
                step="0.01"
                value={amountStr}
                disabled={locked}
                onChange={(e) => setAmountStr(e.target.value)}
              />
              {err('amountMinor')}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-max-sets">
                {t('maxSets')}
              </label>
              <Input
                id="bogo-max-sets"
                type="number"
                min={1}
                max={50}
                value={maxSetsStr}
                placeholder={t('noLimit')}
                onChange={(e) => setMaxSetsStr(e.target.value)}
              />
              {err('maxSetsPerOrder')}
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-budget">
                {t('budget')}
              </label>
              <Input
                id="bogo-budget"
                type="number"
                min={0.01}
                step="0.01"
                value={budgetStr}
                placeholder={t('noLimit')}
                onChange={(e) => setBudgetStr(e.target.value)}
              />
              {err('budgetMinor')}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-starts">
                {t('startsAt')}
              </label>
              <Input
                id="bogo-starts"
                type="datetime-local"
                value={startsAt}
                disabled={locked}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="bogo-ends">
                {t('endsAt')}
              </label>
              <Input
                id="bogo-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
              {err('endsAt')}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="text-sm" htmlFor="bogo-sale">
              {t('appliesToSaleItems')}
            </label>
            <Switch
              id="bogo-sale"
              aria-label={t('appliesToSaleItems')}
              checked={appliesToSaleItems}
              onCheckedChange={setAppliesToSaleItems}
              disabled={locked}
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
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
