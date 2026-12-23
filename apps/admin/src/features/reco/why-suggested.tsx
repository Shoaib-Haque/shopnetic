'use client';

import { useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type {
  AdminRecoLookupRail,
  AdminRecoLookupResponse,
  LocalizedText,
} from '@shopnetic/contracts';
import { Field, Skeleton, StatusBadge, type AsyncMultiSelectOption } from '@shopnetic/ui';
import { lookupProduct } from './api';
import { recoErrorKey } from './errors';
import { ProductPick } from './product-pick';

/** Sources whose number is a count of people or units (RC-P16). */
const EVIDENCE_SOURCES = new Set([
  'bought_together',
  'also_bought',
  'also_viewed',
  'best_in_category',
  'best_in_parent_category',
]);

/**
 * plan/52 RC-P16: pick a product, see each product-page rail as a buyer with no history would:
 * every step with its counts, the step used (own list or fallback) and the reason per product.
 */
export function WhySuggested() {
  const t = useTranslations('suggestions');
  const pickId = useId();
  const [product, setProduct] = useState<AsyncMultiSelectOption | null>(null);
  const [result, setResult] = useState<AdminRecoLookupResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef<string | null>(null);

  const ask = async (p: AsyncMultiSelectOption | null): Promise<void> => {
    setProduct(p);
    setResult(null);
    setError(null);
    asked.current = p?.id ?? null;
    if (!p) return;
    setLoading(true);
    try {
      const out = await lookupProduct(p.id);
      if (asked.current === p.id) setResult(out);
    } catch (err) {
      if (asked.current === p.id) setError(recoErrorKey(err));
    } finally {
      if (asked.current === p.id) setLoading(false);
    }
  };

  return (
    <section aria-labelledby="reco-why-title" className="space-y-3">
      <div>
        <h2 id="reco-why-title" className="text-lg font-semibold">
          {t('why.title')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('why.intro')}</p>
      </div>
      <Field label={t('why.product')} htmlFor={pickId}>
        <ProductPick id={pickId} value={product} onChange={(p) => void ask(p)} />
      </Field>

      {loading ? (
        <div className="space-y-2" aria-busy="true" aria-label={t('why.loading')}>
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error === 'gone' ? 'productGone' : error}`)}
        </p>
      ) : result ? (
        <div className="space-y-3">
          {result.hidden && (
            <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-sm">
              {t('why.productHidden')}
            </p>
          )}
          {result.rails.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('why.noRails')}</p>
          ) : (
            <ul className="space-y-3">
              {result.rails.map((rail) => (
                <RailExplained key={rail.rail} rail={rail} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}

function RailExplained({ rail }: { rail: AdminRecoLookupRail }) {
  const t = useTranslations('suggestions');
  const params = paramsOf(rail.titleParams);
  return (
    <li className="space-y-2 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{t(`rail.${rail.rail}.name`)}</h3>
        {!rail.enabled ? (
          <StatusBadge tone="neutral">{t('why.off')}</StatusBadge>
        ) : rail.used === null ? (
          <StatusBadge tone="warning">{t('why.notShown')}</StatusBadge>
        ) : (
          <StatusBadge tone="success">
            {rail.fallback
              ? t('why.shownFallback', { source: t(`source.${rail.used}`, params) })
              : t('why.shown')}
          </StatusBadge>
        )}
      </div>
      <ol className="space-y-0.5 text-xs text-muted-foreground">
        {rail.steps.map((step, i) => (
          <li key={`${step.source}-${i}`}>
            {t('why.step', {
              n: i + 1,
              source: t(`source.${step.source}`, paramsOf(step.titleParams)),
              candidates: step.candidates,
              usable: step.usable,
            })}
          </li>
        ))}
      </ol>
      {rail.products.length > 0 && (
        <ol className="divide-y rounded-md border">
          {rail.products.map((p) => (
            <li key={p.productId} className="flex flex-wrap justify-between gap-2 p-2 text-sm">
              <span className="min-w-0 break-words">{p.title}</span>
              <span className="text-xs text-muted-foreground">
                {rail.used && EVIDENCE_SOURCES.has(rail.used) && p.evidence !== null
                  ? t(`reason.${rail.used}`, { n: p.evidence })
                  : t(`reasonPlain.${rail.used ?? 'similar'}`)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

function textOf(value: string | LocalizedText): string {
  return typeof value === 'string' ? value : (value.en ?? '');
}

function paramsOf(titleParams: Record<string, string | LocalizedText>): Record<string, string> {
  return Object.fromEntries(Object.entries(titleParams).map(([k, v]) => [k, textOf(v)]));
}
