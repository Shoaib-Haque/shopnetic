'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, Loader2, X } from 'lucide-react';
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, toast } from '@shopnetic/ui';
import {
  buyBoxOffer,
  compareAtPriceMinor,
  effectivePriceMinor,
  resolveGallery,
} from '@/features/catalog/pdp/variant-model';
import { AislePrice } from './aisle-price';

interface AisleQuickPickSheetProps {
  open: boolean;
  onClose: () => void;
  slug: string;
  locale: string;
  title: string;
  onAdded: () => void;
}

/**
 * On-demand quick-pick sheet for multi-variant products (plan/54 SR-P17, SR-T16).
 * Loads variants & offers only when opened so listing grids stay lightweight,
 * and keeps the buyer's exact scroll position on close.
 */
export function AisleQuickPickSheet({
  open,
  onClose,
  slug,
  locale,
  title,
  onAdded,
}: AisleQuickPickSheetProps) {
  const [product, setProduct] = useState<StorefrontProductDetail | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(false);
    setAdded(false);

    fetch(`/api/catalog/products/${encodeURIComponent(slug)}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) {
          setError(true);
          return;
        }
        const json = (await res.json()) as { data?: StorefrontProductDetail };
        if (!json.data) {
          setError(true);
          return;
        }
        setProduct(json.data);
        const firstInStock =
          json.data.variants.find((v) => buyBoxOffer(v)?.inStock) ?? json.data.variants[0];
        setSelectedVariantId(firstInStock?.id ?? null);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [open, slug]);

  if (!open) return null;

  const variant: StorefrontVariant | undefined = product?.variants.find(
    (v) => v.id === selectedVariantId,
  );
  const offer = variant ? buyBoxOffer(variant) : undefined;
  const imgUrl =
    (product && resolveGallery(product.media, variant).find((m) => m.kind === 'image')?.url) ??
    DUMMY_MEDIA_PLACEHOLDER;

  async function addSelected() {
    if (!offer || !offer.inStock || adding) return;
    setAdding(true);
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId: offer.id, quantity: 1 }),
      });
      if (!res.ok) {
        toast.error(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'You appear to be offline.'
            : 'Could not add this option right now.',
        );
        return;
      }
      setAdded(true);
      onAdded();
      toast.success(`Added ${title} to cart`);
      setTimeout(() => {
        setAdded(false);
        onClose();
      }, 700);
    } catch {
      toast.error('Could not add this option right now.');
    } finally {
      setAdding(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Choose options for ${title}`}
      className="fixed inset-0 z-50 grid place-items-end bg-[rgb(9_22_31/0.55)] p-0 sm:place-items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-t-3xl bg-[var(--paper)] p-6 text-[var(--ink)] shadow-2xl sm:rounded-3xl">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="aisle-heading text-xl leading-tight">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close options"
            className="aisle-ic shrink-0"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className="grid place-items-center py-12 text-sm text-[var(--soft)]">
            <Loader2 className="mb-2 size-6 animate-spin" aria-hidden="true" />
            Loading options…
          </div>
        ) : error || !product ? (
          <div className="grid gap-3 py-6 text-center">
            <p className="text-sm text-[var(--soft)]">Could not load options right now.</p>
            <Link href={`/${locale}/p/${slug}`} className="aisle-btn">
              Open product page
            </Link>
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="flex items-center gap-4">
              <img
                src={imgUrl}
                alt={title}
                className="size-20 rounded-xl bg-[var(--mist)] object-contain p-2"
              />
              <div>
                {offer ? (
                  <AislePrice
                    amountMinor={effectivePriceMinor(offer)}
                    currency={offer.currency}
                    compareAtMinor={compareAtPriceMinor(offer)}
                    locale={locale}
                    size="md"
                  />
                ) : (
                  <span className="text-sm font-semibold">Unavailable</span>
                )}
                <p className="mt-1 text-xs text-[var(--soft)]">
                  {offer?.inStock
                    ? offer.sellerName
                      ? `Sold by ${offer.sellerName}`
                      : 'In stock'
                    : 'Out of stock'}
                </p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.04em] text-[var(--soft)]">
                Choose option
              </p>
              <div className="flex flex-wrap gap-2">
                {product.variants.map((v) => {
                  const vOffer = buyBoxOffer(v);
                  const active = v.id === selectedVariantId;
                  const label =
                    v.optionValues && v.optionValues.length > 0
                      ? v.optionValues
                          .map(
                            (ov) =>
                              ov.optionValueName[locale] ??
                              ov.optionValueName['en'] ??
                              ov.optionValueCode,
                          )
                          .join(' / ')
                      : v.sku;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      disabled={!vOffer?.inStock}
                      aria-pressed={active}
                      onClick={() => setSelectedVariantId(v.id)}
                      className={`h-10 rounded-full px-4 text-sm font-semibold transition ${
                        active
                          ? 'bg-[var(--ink)] text-[var(--paper)]'
                          : 'shadow-[inset_0_0_0_1.5px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]'
                      } ${!vOffer?.inStock ? 'cursor-not-allowed line-through opacity-40' : ''}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-2 grid gap-2.5">
              <button
                type="button"
                disabled={!offer?.inStock || adding}
                onClick={() => void addSelected()}
                className="aisle-btn w-full"
              >
                {adding ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                ) : added ? (
                  <>
                    <Check className="size-5" aria-hidden="true" /> Added to cart
                  </>
                ) : offer?.inStock ? (
                  'Add to cart'
                ) : (
                  'Out of stock'
                )}
              </button>
              <Link
                href={`/${locale}/p/${slug}${selectedVariantId ? `?v=${encodeURIComponent(selectedVariantId)}` : ''}`}
                onClick={onClose}
                className="aisle-tx mx-auto text-sm"
              >
                Full details
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
