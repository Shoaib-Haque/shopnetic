'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import {
  BOGO_MAX_PRODUCTS_PER_LIST,
  sellerCreateBogoDealInputSchema,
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
import {
  SellerBogoDealError,
  createSellerBogoDeal,
  listSellerBogoProductOptions,
  updateSellerBogoDeal,
} from './api';

export interface SellerBogoDealFormModalProps {
  open: boolean;
  deal: BogoDealView | null;
  onClose: () => void;
  onSaved: (deal: BogoDealView) => void;
}

function moneyToMinor(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) : null;
}

function percentToBps(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? Math.round(num * 100) : null;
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

export function SellerBogoDealFormModal({
  open,
  deal,
  onClose,
  onSaved,
}: SellerBogoDealFormModalProps) {
  const t = useTranslations('bogoDeals.form');
  const tErrors = useTranslations('bogoDeals.errors');

  const isEdit = deal !== null;
  const locked = isEdit && deal.hasUses;

  const [name, setName] = useState('');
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

  useClearFieldErrorsOnChange(
    {
      name,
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
    setFieldErrors({});
    setFormError(null);
    const now = new Date();
    setName(deal?.name ?? '');
    setBuyProducts(deal ? deal.buyProducts.map(toOption) : []);
    setGetProducts(deal ? deal.getProducts.map(toOption) : []);
    setBuyQtyStr(String(deal?.buyQty ?? 2));
    setGetQtyStr(String(deal?.getQty ?? 1));
    setRewardKind(deal?.rewardKind ?? 'free');
    setPercentStr(deal?.percentBps != null ? String(deal.percentBps / 100) : '');
    setAmountStr(deal?.amountMinor != null ? (deal.amountMinor / 100).toFixed(2) : '');
    setMaxSetsStr(deal?.maxSetsPerOrder != null ? String(deal.maxSetsPerOrder) : '');
    setBudgetStr(deal?.budgetMinor != null ? (deal.budgetMinor / 100).toFixed(2) : '');
    setStartsAt(toDatetimeLocal(deal?.startsAt ?? now.toISOString()));
    setEndsAt(
      toDatetimeLocal(deal?.endsAt ?? new Date(now.getTime() + 30 * 86_400_000).toISOString()),
    );
    setAppliesToSaleItems(deal?.appliesToSaleItems ?? false);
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
    listSellerBogoProductOptions(q).then((rows) => rows.map(toOption));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const budgetMinor = moneyToMinor(budgetStr);
    const maxSets = intOrNull(maxSetsStr);
    const terms = {
      buyQty: Number(buyQtyStr),
      getQty: Number(getQtyStr),
      rewardKind,
      percentBps: rewardKind === 'percent' ? percentToBps(percentStr) : null,
      amountMinor: rewardKind === 'fixed' ? moneyToMinor(amountStr) : null,
      appliesToSaleItems,
      startsAt: toIsoFromLocal(startsAt),
      buyProductIds: buyProducts.map((p) => p.id),
      getProductIds: getProducts.map((p) => p.id),
    };
    const update = isEdit
      ? {
          expectedUpdatedAt: deal.updatedAt,
          name: name.trim(),
          endsAt: toIsoFromLocal(endsAt),
          budgetMinor,
          maxSetsPerOrder: maxSets,
          ...(locked ? {} : terms),
        }
      : null;
    const create = {
      ownerType: 'seller' as const,
      name: name.trim(),
      ...terms,
      maxSetsPerOrder: maxSets,
      ...(budgetMinor !== null ? { budgetMinor } : {}),
      endsAt: toIsoFromLocal(endsAt),
    };
    const parsed = update
      ? updateBogoDealInputSchema.safeParse(update)
      : sellerCreateBogoDealInputSchema.safeParse(create);
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        errs[key] ??= issue.message;
      }
      const friendly: Record<string, string> = {
        name: tErrors('nameRequired'),
        buyProductIds: tErrors('productsRequired'),
        getProductIds: tErrors('productsRequired'),
        buyQty: tErrors('qtyRange'),
        getQty: tErrors('qtyRange'),
        percentBps: tErrors('percentRange'),
        amountMinor: tErrors('amountPositive'),
        maxSetsPerOrder: tErrors('maxSetsRange'),
        budgetMinor: tErrors('budgetPositive'),
        endsAt: tErrors('endsAfterStarts'),
      };
      for (const key of Object.keys(errs)) if (friendly[key]) errs[key] = friendly[key];
      setFieldErrors(errs);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const saved = update
        ? await updateSellerBogoDeal(deal!.id, update)
        : await createSellerBogoDeal(create);
      onSaved(saved);
    } catch (err) {
      if (err instanceof SellerBogoDealError) {
        if (err.code === 'CONFLICT') setFormError(tErrors('stale'));
        else if (err.status === 422 && err.field === 'products')
          setFormError(tErrors('productsNotSold'));
        else if (err.status === 422 && err.field)
          setFieldErrors({ [err.field]: err.detail ?? tErrors('save') });
        else setFormError(err.detail ?? tErrors('save'));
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
            <label className="text-sm font-medium" htmlFor="sbogo-name">
              {t('name')}
            </label>
            <Input id="sbogo-name" value={name} onChange={(e) => setName(e.target.value)} />
            {err('name')}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="text-sm font-medium">{t('buyList')}</span>
              <AsyncMultiSelect
                id="sbogo-buy"
                value={buyProducts}
                onChange={setBuyProducts}
                loadOptions={loadProducts}
                labels={pickerLabels}
                disabled={locked}
                invalid={Boolean(fieldErrors.buyProductIds)}
                max={BOGO_MAX_PRODUCTS_PER_LIST}
                ariaLabel={t('buyList')}
              />
              {err('buyProductIds')}
            </div>
            <div className="space-y-1">
              <span className="text-sm font-medium">{t('getList')}</span>
              <AsyncMultiSelect
                id="sbogo-get"
                value={getProducts}
                onChange={setGetProducts}
                loadOptions={loadProducts}
                labels={pickerLabels}
                disabled={locked}
                invalid={Boolean(fieldErrors.getProductIds)}
                max={BOGO_MAX_PRODUCTS_PER_LIST}
                ariaLabel={t('getList')}
              />
              {err('getProductIds')}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('listsHint')}</p>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="sbogo-buy-qty">
                {t('buyQty')}
              </label>
              <Input
                id="sbogo-buy-qty"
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
              <label className="text-sm font-medium" htmlFor="sbogo-get-qty">
                {t('getQty')}
              </label>
              <Input
                id="sbogo-get-qty"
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
              <label className="text-sm font-medium" htmlFor="sbogo-reward">
                {t('reward')}
              </label>
              <Select
                value={rewardKind}
                onValueChange={(v) => {
                  if (v === 'free' || v === 'percent' || v === 'fixed') setRewardKind(v);
                }}
                disabled={locked}
              >
                <SelectTrigger id="sbogo-reward" className="h-10">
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
              <label className="text-sm font-medium" htmlFor="sbogo-percent">
                {t('percent')}
              </label>
              <Input
                id="sbogo-percent"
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
              <label className="text-sm font-medium" htmlFor="sbogo-amount">
                {t('amount')}
              </label>
              <Input
                id="sbogo-amount"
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
              <label className="text-sm font-medium" htmlFor="sbogo-max-sets">
                {t('maxSets')}
              </label>
              <Input
                id="sbogo-max-sets"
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
              <label className="text-sm font-medium" htmlFor="sbogo-budget">
                {t('budget')}
              </label>
              <Input
                id="sbogo-budget"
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
              <label className="text-sm font-medium" htmlFor="sbogo-starts">
                {t('startsAt')}
              </label>
              <Input
                id="sbogo-starts"
                type="datetime-local"
                value={startsAt}
                disabled={locked}
                onChange={(e) => setStartsAt(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="sbogo-ends">
                {t('endsAt')}
              </label>
              <Input
                id="sbogo-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
              {err('endsAt')}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <label className="text-sm" htmlFor="sbogo-sale">
              {t('appliesToSaleItems')}
            </label>
            <Switch
              id="sbogo-sale"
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
