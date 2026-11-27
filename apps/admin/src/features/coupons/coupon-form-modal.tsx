'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import type { CouponKind, CouponOwnerType, CouponView, SellerWithShop } from '@shopnetic/contracts';
import {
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
} from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { SellerCombobox } from '@/features/catalog/products/seller-combobox';
import { listSellersPage } from '@/features/sellers/api';
import { createAdminCoupon, updateAdminCoupon } from './api';

export interface CouponFormModalProps {
  open: boolean;
  coupon: CouponView | null;
  onClose: () => void;
  onSaved: (coupon: CouponView) => void;
}

function toDatetimeLocal(iso: string): string {
  return iso.slice(0, 16);
}

function toIsoFromLocal(local: string): string {
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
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

export function CouponFormModal({ open, coupon, onClose, onSaved }: CouponFormModalProps) {
  const t = useTranslations('coupons.form');
  const tErrors = useTranslations('coupons.errors');
  const tOwner = useTranslations('coupons.ownerTypes');

  const isEdit = coupon !== null;
  const locked =
    isEdit &&
    (coupon.redemptionCount > 0 ||
      (coupon.ownerType === 'co_funded' && coupon.sellerAcceptedAt !== null));

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [ownerType, setOwnerType] = useState<CouponOwnerType>('platform');
  const [sellerId, setSellerId] = useState('');
  const [platformSharePct, setPlatformSharePct] = useState('50');
  const [kind, setKind] = useState<CouponKind>('percent');
  // Keep percent and fixed inputs in separate state so switching back preserves values.
  const [percentStr, setPercentStr] = useState('10');
  const [maxDiscountStr, setMaxDiscountStr] = useState('');
  const [amountStr, setAmountStr] = useState('5.00');
  const [minSpendStr, setMinSpendStr] = useState('0.00');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [maxRedemptionsStr, setMaxRedemptionsStr] = useState('');
  const [maxPerBuyerStr, setMaxPerBuyerStr] = useState('1');
  const [budgetStr, setBudgetStr] = useState('');
  const [appliesToSaleItems, setAppliesToSaleItems] = useState(false);
  const [isPublic, setIsPublic] = useState(false);
  const [sellers, setSellers] = useState<SellerWithShop[]>([]);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    listSellersPage({ status: 'approved', limit: 50 })
      .then((res) => setSellers(res.sellers))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setFormError(null);
    if (coupon) {
      setName(coupon.name);
      setCode(coupon.code);
      setOwnerType(coupon.ownerType);
      setSellerId(coupon.sellerId ?? '');
      setPlatformSharePct(String(coupon.platformSharePct ?? 50));
      setKind(coupon.kind);
      setPercentStr(coupon.percentBps !== null ? String(coupon.percentBps / 100) : '10');
      setMaxDiscountStr(minorToInput(coupon.maxDiscountMinor));
      setAmountStr(coupon.amountMinor !== null ? minorToInput(coupon.amountMinor) : '5.00');
      setMinSpendStr(minorToInput(coupon.minSpendMinor));
      setStartsAt(toDatetimeLocal(coupon.startsAt));
      setEndsAt(toDatetimeLocal(coupon.endsAt));
      setMaxRedemptionsStr(coupon.maxRedemptions !== null ? String(coupon.maxRedemptions) : '');
      setMaxPerBuyerStr(coupon.maxPerBuyer !== null ? String(coupon.maxPerBuyer) : '');
      setBudgetStr(minorToInput(coupon.budgetMinor));
      setAppliesToSaleItems(coupon.appliesToSaleItems);
      setIsPublic(coupon.isPublic);
    } else {
      const now = new Date();
      const nextMonth = new Date(now.getTime() + 30 * 86_400_000);
      setName('');
      setCode('');
      setOwnerType('platform');
      setSellerId('');
      setPlatformSharePct('50');
      setKind('percent');
      setPercentStr('10');
      setMaxDiscountStr('');
      setAmountStr('5.00');
      setMinSpendStr('0.00');
      setStartsAt(toDatetimeLocal(now.toISOString()));
      setEndsAt(toDatetimeLocal(nextMonth.toISOString()));
      setMaxRedemptionsStr('');
      setMaxPerBuyerStr('1');
      setBudgetStr('');
      setAppliesToSaleItems(false);
      setIsPublic(false);
    }
  }, [open, coupon]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = tErrors('nameRequired');
    if (!locked && code.trim().length < 4) errs.code = tErrors('codeRequired');
    if (!isEdit && ownerType === 'co_funded' && !sellerId)
      errs.sellerId = tErrors('sellerRequired');

    const percentNum = Number(percentStr);
    if (
      !locked &&
      kind === 'percent' &&
      (!Number.isFinite(percentNum) || percentNum <= 0 || percentNum > 100)
    ) {
      errs.percentBps = tErrors('percentRequired');
    }
    const amountMinor = inputToMinor(amountStr);
    if (!locked && kind === 'fixed' && (amountMinor === null || amountMinor <= 0)) {
      errs.amountMinor = tErrors('amountRequired');
    }
    if (new Date(endsAt) <= new Date(startsAt)) {
      errs.endsAt = tErrors('endsAfterStarts');
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setFormError(null);

    try {
      const maxRedemptions = maxRedemptionsStr.trim() ? Number(maxRedemptionsStr) : null;
      const maxPerBuyer = maxPerBuyerStr.trim() ? Number(maxPerBuyerStr) : 1;
      const budgetMinor = inputToMinor(budgetStr);
      const maxDiscountMinor = inputToMinor(maxDiscountStr);
      const minSpendMinor = inputToMinor(minSpendStr) ?? 0;

      let saved: CouponView;
      if (isEdit) {
        saved = await updateAdminCoupon(coupon.id, {
          expectedUpdatedAt: coupon.updatedAt,
          name: name.trim(),
          endsAt: toIsoFromLocal(endsAt),
          maxRedemptions,
          maxPerBuyer,
          budgetMinor,
          isPublic,
          ...(locked
            ? {}
            : {
                code: code.trim().toUpperCase(),
                kind,
                percentBps: kind === 'percent' ? Math.round(percentNum * 100) : null,
                maxDiscountMinor:
                  kind === 'percent' || kind === 'free_shipping' ? maxDiscountMinor : null,
                amountMinor: kind === 'fixed' ? amountMinor : null,
                minSpendMinor,
                appliesToSaleItems,
                startsAt: toIsoFromLocal(startsAt),
                ...(ownerType === 'co_funded'
                  ? { platformSharePct: Number(platformSharePct) }
                  : {}),
              }),
        });
      } else {
        saved = await createAdminCoupon({
          name: name.trim(),
          code: code.trim().toUpperCase(),
          ownerType: ownerType === 'co_funded' ? 'co_funded' : 'platform',
          ...(ownerType === 'co_funded'
            ? { sellerId, platformSharePct: Number(platformSharePct) }
            : {}),
          kind,
          ...(kind === 'percent' ? { percentBps: Math.round(percentNum * 100) } : {}),
          ...((kind === 'percent' || kind === 'free_shipping') && maxDiscountMinor !== null
            ? { maxDiscountMinor }
            : {}),
          ...(kind === 'fixed' && amountMinor !== null ? { amountMinor } : {}),
          minSpendMinor,
          appliesToSaleItems,
          startsAt: toIsoFromLocal(startsAt),
          endsAt: toIsoFromLocal(endsAt),
          ...(maxRedemptions !== null ? { maxRedemptions } : {}),
          maxPerBuyer,
          ...(budgetMinor !== null ? { budgetMinor } : {}),
          isPublic,
        });
      }
      onSaved(saved);
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.code === 'COUPON_CODE_CONFLICT') {
          setFieldErrors({ code: tErrors('codeConflict') });
        } else if (err.code === 'CONFLICT') {
          setFormError(tErrors('stale'));
        } else if (err.status === 422 && err.details?.field) {
          setFieldErrors({ [err.details.field]: err.details.detail ?? tErrors('save') });
        } else {
          setFormError(err.details?.detail ?? tErrors('save'));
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
          <ModalTitle>
            {isEdit ? t('editTitle', { code: coupon.code }) : t('createTitle')}
          </ModalTitle>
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-name">
                {t('name')}
              </label>
              <Input id="coupon-name" value={name} onChange={(e) => setName(e.target.value)} />
              {fieldErrors.name && <p className="text-xs text-destructive">{fieldErrors.name}</p>}
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-code">
                {t('code')}
              </label>
              <Input
                id="coupon-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                disabled={locked}
                className="uppercase"
              />
              {fieldErrors.code && <p className="text-xs text-destructive">{fieldErrors.code}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-owner-type">
                {t('ownerType')}
              </label>
              <Select
                value={ownerType}
                onValueChange={(v) => setOwnerType(v === 'co_funded' ? 'co_funded' : 'platform')}
                disabled={isEdit}
              >
                <SelectTrigger id="coupon-owner-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="platform">{tOwner('platform')}</SelectItem>
                  {isEdit && <SelectItem value="seller">{tOwner('seller')}</SelectItem>}
                  <SelectItem value="co_funded" disabled={kind === 'free_shipping'}>
                    {tOwner('co_funded')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {ownerType === 'co_funded' && (
              <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="coupon-share">
                  {t('platformSharePct')}
                </label>
                <Input
                  id="coupon-share"
                  type="number"
                  min={1}
                  max={99}
                  value={platformSharePct}
                  onChange={(e) => setPlatformSharePct(e.target.value)}
                  disabled={locked}
                />
                {fieldErrors.platformSharePct && (
                  <p className="text-xs text-destructive">{fieldErrors.platformSharePct}</p>
                )}
              </div>
            )}
          </div>

          {(ownerType === 'co_funded' || (isEdit && ownerType === 'seller')) && (
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-seller">
                {t('seller')}
              </label>
              {isEdit && coupon?.sellerName ? (
                <Input id="coupon-seller" value={coupon.sellerName} disabled />
              ) : (
                <SellerCombobox
                  id="coupon-seller"
                  value={sellerId}
                  onChange={setSellerId}
                  sellers={sellers}
                  disabled={isEdit}
                  invalid={Boolean(fieldErrors.sellerId)}
                />
              )}
              {fieldErrors.sellerId && (
                <p className="text-xs text-destructive">{fieldErrors.sellerId}</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-kind">
                {t('kind')}
              </label>
              <Select
                value={kind}
                onValueChange={(v) =>
                  setKind(
                    v === 'fixed' ? 'fixed' : v === 'free_shipping' ? 'free_shipping' : 'percent',
                  )
                }
                disabled={locked}
              >
                <SelectTrigger id="coupon-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="percent">{t('kindPercent')}</SelectItem>
                  <SelectItem value="fixed">{t('kindFixed')}</SelectItem>
                  <SelectItem value="free_shipping" disabled={ownerType === 'co_funded'}>
                    {t('kindFreeShipping')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {kind === 'percent' ? (
              <>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="coupon-percent">
                    {t('percent')}
                  </label>
                  <Input
                    id="coupon-percent"
                    type="number"
                    min={1}
                    max={100}
                    step="0.01"
                    value={percentStr}
                    onChange={(e) => setPercentStr(e.target.value)}
                    disabled={locked}
                  />
                  {fieldErrors.percentBps && (
                    <p className="text-xs text-destructive">{fieldErrors.percentBps}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="text-sm font-medium" htmlFor="coupon-max-discount">
                    {t('maxDiscount')}
                  </label>
                  <Input
                    id="coupon-max-discount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={maxDiscountStr}
                    onChange={(e) => setMaxDiscountStr(e.target.value)}
                    disabled={locked}
                  />
                </div>
              </>
            ) : kind === 'fixed' ? (
              <div className="space-y-1 sm:col-span-2">
                <label className="text-sm font-medium" htmlFor="coupon-amount">
                  {t('amount')}
                </label>
                <Input
                  id="coupon-amount"
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  disabled={locked}
                />
                {fieldErrors.amountMinor && (
                  <p className="text-xs text-destructive">{fieldErrors.amountMinor}</p>
                )}
              </div>
            ) : (
              <div className="space-y-1 sm:col-span-2">
                <label className="text-sm font-medium" htmlFor="coupon-max-discount">
                  {t('capPerParcel')}
                </label>
                <Input
                  id="coupon-max-discount"
                  type="number"
                  min={0.01}
                  step="0.01"
                  value={maxDiscountStr}
                  onChange={(e) => setMaxDiscountStr(e.target.value)}
                  disabled={locked}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-starts">
                {t('startsAt')}
              </label>
              <Input
                id="coupon-starts"
                type="datetime-local"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                disabled={locked}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-ends">
                {t('endsAt')}
              </label>
              <Input
                id="coupon-ends"
                type="datetime-local"
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
              />
              {fieldErrors.endsAt && (
                <p className="text-xs text-destructive">{fieldErrors.endsAt}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-min-spend">
                {t('minSpend')}
              </label>
              <Input
                id="coupon-min-spend"
                type="number"
                min={0}
                step="0.01"
                value={minSpendStr}
                onChange={(e) => setMinSpendStr(e.target.value)}
                disabled={locked}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-max-uses">
                {t('maxRedemptions')}
              </label>
              <Input
                id="coupon-max-uses"
                type="number"
                min={1}
                value={maxRedemptionsStr}
                onChange={(e) => setMaxRedemptionsStr(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-max-buyer">
                {t('maxPerBuyer')}
              </label>
              <Input
                id="coupon-max-buyer"
                type="number"
                min={1}
                value={maxPerBuyerStr}
                onChange={(e) => setMaxPerBuyerStr(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="coupon-budget">
                {t('budget')}
              </label>
              <Input
                id="coupon-budget"
                type="number"
                min={0}
                step="0.01"
                value={budgetStr}
                onChange={(e) => setBudgetStr(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 pt-1">
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>{t('appliesToSaleItems')}</span>
              <Switch
                wrappedInLabel
                checked={appliesToSaleItems}
                onCheckedChange={setAppliesToSaleItems}
                disabled={locked}
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>{t('isPublic')}</span>
              <Switch wrappedInLabel checked={isPublic} onCheckedChange={setIsPublic} />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {useTranslations('coupons')('cancel')}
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
