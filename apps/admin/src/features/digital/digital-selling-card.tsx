'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerWithShop } from '@shopnetic/contracts';
import { Spinner, Switch, notify } from '@shopnetic/ui';
import { setSellerDigital } from './api';
import { digitalErrorKey } from './errors';

/** plan/51 DG-D4: staff switch that lets one shop sell digital goods (audited). */
export function DigitalSellingCard({
  sellerId,
  digitalAllowedAt,
  onUpdated,
}: {
  sellerId: string;
  digitalAllowedAt: string | null | undefined;
  onUpdated: (updated: SellerWithShop) => void;
}) {
  const t = useTranslations('catalog.digital.selling');
  const tRoot = useTranslations('catalog.digital');
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowed = Boolean(digitalAllowedAt);

  const toggle = async (next: boolean): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await setSellerDigital(sellerId, next);
      onUpdated(updated);
      notify.saved(next ? t('turnedOn') : t('turnedOff'));
    } catch (err) {
      setError(tRoot(digitalErrorKey(err)));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-1 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {t('label')}
        </label>
        <div className="flex items-center gap-2">
          {saving ? <Spinner className="h-3.5 w-3.5" /> : null}
          <Switch
            id={id}
            aria-label={t('label')}
            checked={allowed}
            disabled={saving}
            onCheckedChange={(v) => void toggle(v)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {allowed
          ? t('onSince', { date: new Date(digitalAllowedAt ?? '').toLocaleDateString() })
          : t('off')}
      </p>
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
