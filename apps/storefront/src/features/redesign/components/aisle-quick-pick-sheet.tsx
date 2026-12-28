'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, Loader2 } from 'lucide-react';
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, Modal, ModalContent, ModalTitle, toast } from '@shopnetic/ui';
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
  /** The variant whose price the tile shows; chosen first while it is in stock. */
  variantId?: string | undefined;
  onAdded: () => void;
}

/**
 * On-demand quick-pick sheet rendered via shared `@shopnetic/ui` Modal (portal above
 * all neighboring tiles, Escape to close, focus trapped — REPORT Must-fix 4).
 */
export function AisleQuickPickSheet({
  open,
  onClose,
  slug,
  locale,
  title,
  variantId,
  onAdded,
}: AisleQuickPickSheetProps) {
  const t = useTranslations('catalog.redesign.add');
  const [product, setProduct] = useState<StorefrontProductDetail | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<'loadFailed' | 'offline' | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setAdded(false);

    fetch(`/api/catalog/products/${encodeURIComponent(slug)}`, { signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) {
          setError('loadFailed');
          return;
        }
        const json = (await res.json()) as { data?: StorefrontProductDetail };
        if (!json.data) {
          setError('loadFailed');
          return;
        }
        setProduct(json.data);
        const { variants } = json.data;
        const firstInStock =
          variants.find((v) => v.id === variantId && buyBoxOffer(v)?.inStock) ??
          variants.find((v) => buyBoxOffer(v)?.inStock) ??
          variants[0];
        setSelectedVariantId(firstInStock?.id ?? null);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(navigator.onLine ? 'loadFailed' : 'offline');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [open, slug, variantId]);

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
        body: JSON.stringify({ offerId: offer.id, qty: 1 }),
      });
      if (!res.ok) {
        toast.error(t(navigator.onLine ? 'failed' : 'offline'));
        return;
      }
      setAdded(true);
      onAdded();
      toast.success(t('addedNamed', { title }));
      setTimeout(() => {
        setAdded(false);
        onClose();
      }, 700);
    } catch {
      toast.error(t(navigator.onLine ? 'failed' : 'offline'));
    } finally {
      setAdding(false);
    }
  }

  return (
    <Modal open={open} onOpenChange={(next: boolean) => !next && onClose()}>
      <ModalContent className="max-w-md rounded-3xl p-6">
        <div className="mb-4 pr-8">
          <ModalTitle className="aisle-heading text-xl leading-tight">{title}</ModalTitle>
        </div>

        {loading ? (
          <div className="grid place-items-center py-12 text-sm text-[var(--soft)]">
            <Loader2 className="mb-2 size-6 animate-spin" aria-hidden="true" />
            {t('loading')}
          </div>
        ) : error || !product ? (
          <div className="grid gap-3 py-6 text-center">
            <p role="alert" className="text-sm text-[var(--soft)]">
              {t(error ?? 'loadFailed')}
            </p>
            <Link href={`/${locale}/p/${slug}`} className="aisle-btn">
              {t('openProduct')}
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
                  <span className="text-sm font-semibold">{t('unavailable')}</span>
                )}
                <p className="mt-1 text-xs text-[var(--soft)]">
                  {offer?.inStock
                    ? offer.sellerName
                      ? t('soldBy', { seller: offer.sellerName })
                      : t('inStock')
                    : t('outOfStock')}
                </p>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.04em] text-[var(--soft)]">
                {t('chooseOption')}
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
                    <Check className="size-5" aria-hidden="true" /> {t('addedToCart')}
                  </>
                ) : offer?.inStock ? (
                  t('addToCart')
                ) : (
                  t('outOfStock')
                )}
              </button>
              <Link
                href={`/${locale}/p/${slug}${selectedVariantId ? `?v=${encodeURIComponent(selectedVariantId)}` : ''}`}
                onClick={onClose}
                className="aisle-tx mx-auto text-sm"
              >
                {t('fullDetails')}
              </Link>
            </div>
          </div>
        )}
      </ModalContent>
    </Modal>
  );
}
