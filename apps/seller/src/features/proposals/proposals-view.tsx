'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { Product } from '@shopnetic/contracts';
import { Button, StatusBadge, formatCategoryBreadcrumb, type StatusTone } from '@shopnetic/ui';
import { FileText, PackagePlus, RotateCcw } from 'lucide-react';
import {
  fetchCatalogCategories,
  fetchProposedProducts,
  type CatalogCategoryOption,
} from '@/features/offers/api';
import { ProposeProductModal } from '@/features/offers/propose-product-modal';
import { LocalTime } from '@/features/orders/local-time';
import { PhotoBackground } from './photo-background';

const LOOK_EVERY_MS = 5_000;
const LOOK_FOR_MS = 60_000;

export interface ProposalsViewProps {
  initialProposals: Product[];
  /** plan/51 DG-D4: staff allowed this shop to sell digital goods. */
  digitalAllowed?: boolean;
  /** plan/54 SR-P12: show the tile buyers will see; only while the new storefront design is on. */
  tilePreview?: boolean;
  /** plan/54 SR9: the background of a main photo is removed after it is sent. */
  removesBackground?: boolean;
}

type ProposalState = 'pending' | 'approved' | 'rejected' | 'draft' | 'archived';

/** A seller proposal's review state. Admin rejection moves it to `draft` with a note. */
export function proposalState(p: Product): ProposalState {
  if (p.status === 'pending') return 'pending';
  if (p.status === 'active') return 'approved';
  if (p.status === 'archived') return 'archived';
  return p.lastReviewNote ? 'rejected' : 'draft';
}

/** Q36: without these staff cannot approve it; newer proposals always have both. */
const missingOf = (p: Product): ('missingPhoto' | 'missingPrice')[] => [
  ...(p.photos?.length ? [] : ['missingPhoto' as const]),
  ...(p.basePriceMinor ? [] : ['missingPrice' as const]),
];

const TONE: Record<ProposalState, StatusTone> = {
  pending: 'warning',
  approved: 'success',
  rejected: 'danger',
  draft: 'neutral',
  archived: 'neutral',
};

export function ProposalsView({
  initialProposals,
  digitalAllowed = false,
  tilePreview = false,
  removesBackground = false,
}: ProposalsViewProps) {
  const t = useTranslations('proposals');
  const locale = useLocale();
  const [proposals, setProposals] = useState<Product[]>(initialProposals);
  const [categories, setCategories] = useState<CatalogCategoryOption[]>([]);
  const [editing, setEditing] = useState<Product | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);
  // A photo just sent has no answer yet; look for one until this time.
  const [lookUntil, setLookUntil] = useState(0);

  useEffect(() => {
    // Names for the category column only; the list still renders if this fails.
    fetchCatalogCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  const categoryLabel = useMemo(() => {
    const map = new Map(categories.map((c) => [c.id, c]));
    return (id: string): string => {
      const c = map.get(id);
      return c ? formatCategoryBreadcrumb(c, map) : '—';
    };
  }, [categories]);

  const isWaiting = proposals.some((p) => p.photos?.[0]?.background?.state === 'waiting');
  useEffect(() => {
    if (!isWaiting && Date.now() >= lookUntil) return;
    const timer = setInterval(() => {
      if (!isWaiting && Date.now() >= lookUntil) {
        clearInterval(timer);
        return;
      }
      fetchProposedProducts()
        .then(setProposals)
        .catch(() => undefined);
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [isWaiting, lookUntil]);

  const proposed = (saved: Product) => {
    upsert(saved);
    if (removesBackground && saved.photos?.length) setLookUntil(Date.now() + LOOK_FOR_MS);
  };
  const replace = (saved: Product) =>
    setProposals((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));

  const upsert = (saved: Product) => {
    setProposals((prev) => {
      const rest = prev.filter((p) => p.id !== saved.id);
      return [saved, ...rest];
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <FileText className="h-6 w-6 text-primary" />
            <span>{t('title')}</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button onClick={() => setProposeOpen(true)} className="gap-2">
          <PackagePlus className="h-4 w-4" />
          <span>{t('propose')}</span>
        </Button>
      </div>

      {proposals.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-dashed p-12 text-center">
          <h3 className="text-base font-semibold">{t('emptyTitle')}</h3>
          <p className="mx-auto max-w-sm text-sm text-muted-foreground">{t('emptyDesc')}</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">{t('columns.product')}</th>
                  <th className="px-4 py-3">{t('columns.category')}</th>
                  <th className="px-4 py-3">{t('columns.status')}</th>
                  <th className="px-4 py-3">{t('columns.note')}</th>
                  <th className="px-4 py-3">{t('columns.updated')}</th>
                  <th className="px-4 py-3 text-right">{t('columns.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {proposals.map((p) => {
                  const state = proposalState(p);
                  const canResubmit = state === 'rejected' || state === 'draft';
                  return (
                    <tr key={p.id} className="align-top hover:bg-muted/20">
                      <td className="max-w-xs px-4 py-3.5 font-semibold text-foreground">
                        <div className="flex items-start gap-2.5">
                          {p.photos?.[0] ? (
                            <img
                              src={p.photos[0].url}
                              alt=""
                              loading="lazy"
                              className="size-10 shrink-0 rounded border bg-white object-contain"
                            />
                          ) : null}
                          <div className="min-w-0">
                            <span className="line-clamp-2">{p.title['en'] ?? p.slug}</span>
                            {p.photos?.[0] ? (
                              <PhotoBackground
                                product={p}
                                photo={p.photos[0]}
                                canChange={state !== 'approved' && state !== 'archived'}
                                onChanged={replace}
                              />
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">
                        {categoryLabel(p.categoryId)}
                        {p.effectiveTaxCode ? (
                          <span className="mt-0.5 block text-xs" data-testid="proposal-tax-code">
                            {t('taxCode', {
                              name: p.effectiveTaxCode.name ?? p.effectiveTaxCode.code,
                            })}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusBadge tone={TONE[state]}>{t(`status.${state}`)}</StatusBadge>
                      </td>
                      <td className="max-w-sm px-4 py-3.5 text-muted-foreground">
                        {(state === 'pending' || canResubmit) && missingOf(p).length > 0 ? (
                          <span className="block">
                            {t('missing', {
                              what: missingOf(p)
                                .map((key) => t(key))
                                .join(', '),
                            })}
                          </span>
                        ) : null}
                        {p.lastReviewNote ? (
                          <span className="whitespace-pre-wrap">{p.lastReviewNote}</span>
                        ) : state === 'approved' ? (
                          <>
                            {t(
                              (p.kind ?? 'physical') === 'physical'
                                ? 'approvedHint'
                                : 'approvedHintDigital',
                            )}{' '}
                            <Link
                              href={`/${locale}/offers`}
                              className="font-medium text-primary underline"
                            >
                              {t('toOffers')}
                            </Link>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-muted-foreground">
                        <LocalTime iso={p.updatedAt} locale={locale} />
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {canResubmit && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            onClick={() => setEditing(p)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>{t('editResubmit')}</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ProposeProductModal
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onProposed={proposed}
        digitalAllowed={digitalAllowed}
        tilePreview={tilePreview}
        removesBackground={removesBackground}
      />
      <ProposeProductModal
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        product={editing}
        tilePreview={tilePreview}
        removesBackground={removesBackground}
        onProposed={proposed}
      />
    </div>
  );
}
