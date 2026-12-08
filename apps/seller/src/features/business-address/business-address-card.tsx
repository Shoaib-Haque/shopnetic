'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { sellerWithShopSchema, type SellerWithShop } from '@shopnetic/contracts';
import { Button, Spinner, notify } from '@shopnetic/ui';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { BusinessAddressFields } from './business-address-fields';
import {
  draftFromAddress,
  isBusinessAddressField,
  validateBusinessAddress,
  type BusinessAddressDraft,
  type BusinessAddressErrorKey,
  type BusinessAddressField,
} from './business-address';

const responseSchema = sellerWithShopSchema.pick({ updatedAt: true, businessAddress: true });

interface BusinessAddressCardProps {
  seller: Pick<SellerWithShop, 'updatedAt' | 'businessAddress'>;
}

/** Shop settings: the seller's business address (plan/46 INV-D11, INV-T16). */
export function BusinessAddressCard({ seller }: BusinessAddressCardProps) {
  const t = useTranslations('businessAddress');
  const [saved, setSaved] = useState(seller);
  const [draft, setDraft] = useState<BusinessAddressDraft>(() =>
    draftFromAddress(seller.businessAddress),
  );
  const [errors, setErrors] = useState<
    Partial<Record<BusinessAddressField, BusinessAddressErrorKey>>
  >({});
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);

  function change(patch: Partial<BusinessAddressDraft>) {
    setDraft((d) => ({ ...d, ...patch }));
    // Clear the message of a field as soon as it is edited.
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) if (isBusinessAddressField(k)) delete next[k];
      return next;
    });
  }

  async function reload() {
    setBusy(true);
    try {
      const res = await fetch('/api/seller/me');
      if (!res.ok) throw new Error(String(res.status));
      const json: unknown = await res.json();
      const parsed = responseSchema.safeParse(
        typeof json === 'object' && json !== null && 'data' in json ? json.data : null,
      );
      if (!parsed.success) throw new Error('bad response');
      setSaved(parsed.data);
      setDraft(draftFromAddress(parsed.data.businessAddress));
      setErrors({});
      setConflict(false);
    } catch {
      notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
    } finally {
      setBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const checked = validateBusinessAddress(draft);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setBusy(true);
    setConflict(false);
    try {
      const res = await fetch('/api/seller/me/business-address', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          businessAddress: checked.value,
          expectedUpdatedAt: saved.updatedAt,
        }),
      });
      if (res.status === 409) {
        setConflict(true);
        return;
      }
      if (!res.ok) {
        notify.error(t('saveFailed'));
        return;
      }
      const json: unknown = await res.json();
      const parsed = responseSchema.safeParse(
        typeof json === 'object' && json !== null && 'data' in json ? json.data : null,
      );
      if (parsed.success) {
        setSaved(parsed.data);
        setDraft(draftFromAddress(parsed.data.businessAddress));
      }
      notify.saved(t('saved'));
    } catch {
      notify.error(navigator.onLine ? t('saveFailed') : t('offline'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby="business-address-title"
      data-testid="business-address-card"
      className="rounded-xl border bg-card p-6 shadow-sm"
    >
      <div className="mb-4 border-b pb-4">
        <h2 id="business-address-title" className="text-lg font-semibold tracking-tight">
          {t('title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {conflict ? (
        <div
          role="alert"
          className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
        >
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('conflict')}
          </span>
          <Button size="sm" variant="outline" onClick={() => void reload()} disabled={busy}>
            <RefreshCw className="size-3.5" aria-hidden />
            {t('reload')}
          </Button>
        </div>
      ) : null}

      <form onSubmit={(e) => void save(e)} noValidate className="space-y-4">
        <BusinessAddressFields
          idPrefix="ba"
          value={draft}
          onChange={change}
          errors={errors}
          disabled={busy}
        />
        <div className="flex justify-end">
          <Button type="submit" disabled={busy} data-testid="btn-save-business-address">
            {busy ? <Spinner className="size-4" aria-hidden /> : null}
            {busy ? t('saving') : t('save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
