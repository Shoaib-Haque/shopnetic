'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { EffectiveTaxCode } from '@shopnetic/contracts';
import { fetchVariantTaxCode } from './api';

/**
 * Read-only "Sales tax category" line (plan/33 TX-T5). Staff set tax codes; a seller only sees
 * which one applies. Nothing to fix here, so a failed load is one quiet line.
 */
export function TaxCodeLine({ variantId }: { variantId: string | null }) {
  const t = useTranslations('offers.taxCode');
  const [state, setState] = useState<
    { kind: 'loading' } | { kind: 'ready'; code: EffectiveTaxCode } | { kind: 'error' }
  >({ kind: 'loading' });

  useEffect(() => {
    if (!variantId) return;
    let alive = true;
    setState({ kind: 'loading' });
    fetchVariantTaxCode(variantId)
      .then((code) => alive && setState({ kind: 'ready', code }))
      .catch(() => alive && setState({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [variantId]);

  if (!variantId) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="tax-code-line">
      <span className="font-medium text-foreground">{t('label')}</span>{' '}
      {state.kind === 'loading'
        ? t('loading')
        : state.kind === 'error'
          ? t('error')
          : t('value', { name: state.code.name ?? state.code.code })}
    </p>
  );
}
