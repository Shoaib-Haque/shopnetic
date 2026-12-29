'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type {
  CatalogSearchResultItem,
  CatalogSearchResultVariant,
  Offer,
  StockLevel,
  Warehouse,
  ExportFormat,
} from '@shopnetic/contracts';
import {
  Button,
  SearchInput,
  Spinner,
  StatusBadge,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
  notify,
} from '@shopnetic/ui';
import {
  Plus,
  Tag,
  Boxes,
  Edit,
  Trash2,
  Pause,
  Play,
  Award,
  AlertTriangle,
  Package,
  Download,
  UploadCloud,
  FileText,
  KeyRound,
} from 'lucide-react';
import { minorToDecimal, offerStatusSchema } from '@shopnetic/contracts';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import { fetchMyOffers, removeOffer, updateOffer, exportOffersCsv, SellerApiError } from './api';
import { CatalogSearchDialog } from './catalog-search-dialog';
import { OfferFormModal } from './offer-form-modal';
import { StockAdjustModal } from './stock-adjust-modal';
import { BuyboxStandingDialog } from './buybox-standing-dialog';
import { ProposeProductModal } from './propose-product-modal';
import { BulkImportModal } from './bulk-import-modal';
import { fetchDigitalOffer } from '../digital/api';
import { DigitalFilesDialog } from '../digital/digital-files-dialog';
import { LicenseKeysDialog } from '../digital/license-keys-dialog';

export interface OfferListProps {
  initialOffers: Offer[];
  /** Cursor for the page after `initialOffers` (undefined = nothing more). */
  initialNextCursor?: string | undefined;
  /** The server could not read the offers: an error is shown, not the empty state. */
  initialFailed?: boolean;
  warehouses: Warehouse[];
  locale: string;
  onProposeNewProduct?: (() => void) | undefined;
  /** plan/51 DG-D4: staff allowed this shop to sell digital goods. */
  digitalAllowed?: boolean;
  /** plan/54 SR-P12: show the tile buyers will see; only while the new storefront design is on. */
  tilePreview?: boolean;
  /** plan/54 SR9: the background of a main photo is removed after it is sent. */
  removesBackground?: boolean;
  /** `?digital=<offerId>` (from the refused-file notice) opens that offer's files or keys. */
  openDigitalOfferId?: string | undefined;
  /** plan/53 SD-T21: handling time of the shop policy, the default for new offers. */
  defaultHandlingDays?: number | undefined;
}

/** The offer whose files or keys window is open. */
interface DigitalTarget {
  id: string;
  kind: 'digital_file' | 'digital_key';
  title: string;
}

function digitalTargetOf(offer: Offer): DigitalTarget | null {
  const kind = offer.productKind;
  if (!kind || kind === 'physical') return null;
  return { id: offer.id, kind, title: offer.productTitle?.en || offer.skuCode || offer.id };
}

function filterParams(status: string, q: string): { status?: string; q?: string } {
  const params: { status?: string; q?: string } = {};
  if (status) params.status = status;
  if (q.trim()) params.q = q.trim();
  return params;
}

export function OfferList({
  initialOffers,
  initialNextCursor,
  initialFailed = false,
  warehouses,
  onProposeNewProduct,
  digitalAllowed = false,
  tilePreview = false,
  removesBackground = false,
  openDigitalOfferId,
  defaultHandlingDays,
}: OfferListProps) {
  const t = useTranslations('offers');
  const tCommon = useTranslations('common');
  const can = useSellerCan();
  // plan/53 SD-T46: a digital-only member manages files and keys, not the offers themselves.
  const canEdit = can('seller:catalog:manage');
  const canDigital = can('seller:digital:manage');
  const [digitalTarget, setDigitalTarget] = useState<DigitalTarget | null>(null);
  const openedDigitalRef = useRef(false);

  const [offers, setOffers] = useState<Offer[]>(initialOffers);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState<'offline' | 'server' | null>(
    initialFailed ? 'server' : null,
  );
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialNextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  // Bumped by every first-page reload, so a late "load more" reply for an old filter is dropped.
  const listSeqRef = useRef(0);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Dialog states
  const [catalogSearchOpen, setCatalogSearchOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<CatalogSearchResultItem | null>(null);
  const [selectedVariant, setSelectedVariant] = useState<CatalogSearchResultVariant | null>(null);

  const [offerFormOpen, setOfferFormOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<Offer | null>(null);

  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [stockModalOffer, setStockModalOffer] = useState<Offer | null>(null);

  const [buyboxDialogOpen, setBuyboxDialogOpen] = useState(false);
  const [buyboxDialogOffer, setBuyboxDialogOffer] = useState<Offer | null>(null);

  const [deletingOffer, setDeletingOffer] = useState<Offer | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [proposeProductOpen, setProposeProductOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [isExporting, setIsExporting] = useState<ExportFormat | null>(null);

  const isFiltered = Boolean(searchQuery.trim() || statusFilter !== 'all');

  useEffect(() => {
    if (!openDigitalOfferId || !canDigital || openedDigitalRef.current) return;
    openedDigitalRef.current = true;
    const listed = initialOffers.find((o) => o.id === openDigitalOfferId);
    if (listed) {
      setDigitalTarget(digitalTargetOf(listed));
      return;
    }
    // Not on the first page: load just that offer.
    let cancelled = false;
    fetchDigitalOffer(openDigitalOfferId)
      .then((d) => {
        if (cancelled || d.productKind === 'physical') return;
        setDigitalTarget({
          id: d.offerId,
          kind: d.productKind,
          title: d.productTitle['en'] ?? d.skuCode,
        });
      })
      .catch(() => {
        // Gone or not this shop's offer: the list stays as it is.
      });
    return () => {
      cancelled = true;
      openedDigitalRef.current = false;
    };
  }, [openDigitalOfferId, initialOffers, canDigital]);

  /** The files or keys window changed the offer's status: show it in the row. */
  const applyDigitalStatus = (
    offerId: string,
    status: string,
    review: Offer['digitalReview'],
  ): void => {
    const parsed = offerStatusSchema.safeParse(status);
    if (!parsed.success) return;
    setOffers((list) =>
      list.map((o) =>
        o.id === offerId
          ? { ...o, status: parsed.data, ...(review ? { digitalReview: review } : {}) }
          : o,
      ),
    );
  };

  const handleOpenPropose = () => {
    setCatalogSearchOpen(false);
    if (onProposeNewProduct) {
      onProposeNewProduct();
    } else {
      setProposeProductOpen(true);
    }
  };

  // Reload offers on status or search filter change
  const reloadOffers = (status = statusFilter, q = searchQuery) => {
    const seq = ++listSeqRef.current;
    setLoading(true);
    setLoadMoreFailed(false);
    fetchMyOffers(filterParams(status, q))
      .then((res) => {
        if (seq !== listSeqRef.current) return;
        setLoadFailed(null);
        setOffers(res.items);
        setNextCursor(res.nextCursor);
      })
      .catch(() => {
        if (seq === listSeqRef.current) setLoadFailed(navigator.onLine ? 'server' : 'offline');
      })
      .finally(() => {
        if (seq === listSeqRef.current) setLoading(false);
      });
  };

  const loadMore = () => {
    if (!nextCursor || loadingMore || loading) return;
    const seq = listSeqRef.current;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    fetchMyOffers({ ...filterParams(statusFilter, searchQuery), cursor: nextCursor })
      .then((res) => {
        if (seq !== listSeqRef.current) return;
        setOffers((prev) => {
          const seen = new Set(prev.map((o) => o.id));
          return [...prev, ...res.items.filter((o) => !seen.has(o.id))];
        });
        setNextCursor(res.items.length > 0 ? res.nextCursor : undefined);
      })
      .catch(() => {
        if (seq === listSeqRef.current) setLoadMoreFailed(true);
      })
      .finally(() => setLoadingMore(false));
  };

  // Load the next page when the bottom of the list scrolls into view.
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !nextCursor || loadMoreFailed || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMoreRef.current();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [nextCursor, loadMoreFailed, loading, offers.length]);

  useEffect(() => {
    const handle = setTimeout(() => {
      reloadOffers(statusFilter, searchQuery);
    }, 250);
    return () => clearTimeout(handle);
  }, [statusFilter, searchQuery]);

  const handleOpenCatalogSearch = () => {
    setCatalogSearchOpen(true);
  };

  const handleSelectVariantFromCatalog = (
    product: CatalogSearchResultItem,
    variant: CatalogSearchResultVariant,
  ) => {
    setSelectedProduct(product);
    setSelectedVariant(variant);
    setEditingOffer(null);
    setOfferFormOpen(true);
  };

  const handleEditOffer = (off: Offer) => {
    setEditingOffer(off);
    setSelectedProduct(null);
    setSelectedVariant(null);
    setOfferFormOpen(true);
  };

  const handleOpenStockAdjust = (off: Offer) => {
    setStockModalOffer(off);
    setStockModalOpen(true);
  };

  const handleOpenBuybox = (off: Offer) => {
    setBuyboxDialogOffer(off);
    setBuyboxDialogOpen(true);
  };

  const handleTogglePause = async (off: Offer) => {
    const nextStatus = off.status === 'paused' ? 'active' : 'paused';
    try {
      const updated = await updateOffer(off.id, {
        status: nextStatus,
        expectedUpdatedAt: off.updatedAt,
      });
      setOffers((prev) => prev.map((o) => (o.id === off.id ? updated : o)));
      notify.saved(
        nextStatus === 'paused' ? t('messages.offerPaused') : t('messages.offerResumed'),
      );
    } catch (err: unknown) {
      if (err instanceof SellerApiError && err.status === 409) {
        notify.error(t('messages.conflict'));
        reloadOffers();
      } else {
        notify.error(err instanceof Error ? err.message : 'Action failed');
      }
    }
  };

  const confirmDelete = async () => {
    if (!deletingOffer) return;
    setIsDeleting(true);
    try {
      await removeOffer(deletingOffer.id);
      setOffers((prev) => prev.filter((o) => o.id !== deletingOffer.id));
      notify.saved(t('messages.offerDeleted'));
      setDeletingOffer(null);
    } catch (err: unknown) {
      notify.error(err instanceof Error ? err.message : t('messages.deleteFailed'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleStockUpdated = (offerId: string, updatedStock: StockLevel) => {
    setOffers((prev) =>
      prev.map((o) => {
        if (o.id !== offerId) return o;
        const existingStockIdx = o.stocks.findIndex(
          (s) => s.warehouseId === updatedStock.warehouseId,
        );
        const nextStocks = [...o.stocks];
        if (existingStockIdx >= 0) {
          nextStocks[existingStockIdx] = updatedStock;
        } else {
          nextStocks.push(updatedStock);
        }
        const totalOnHand = nextStocks.reduce((sum, s) => sum + s.onHand, 0);
        const totalAvailable = nextStocks.reduce((sum, s) => sum + s.available, 0);

        return {
          ...o,
          stocks: nextStocks,
          totalOnHand,
          totalAvailable,
          status: updatedStock.offerStatus ?? o.status,
          isBuyboxWinner: updatedStock.isBuyboxWinner ?? o.isBuyboxWinner,
        };
      }),
    );
  };

  const handleOfferSaved = (saved: Offer) => {
    // Keep an open edit form on the saved/reloaded offer (409 reload keeps the dialog open).
    setEditingOffer((cur) => (cur && cur.id === saved.id ? saved : cur));
    setOffers((prev) => {
      const idx = prev.findIndex((o) => o.id === saved.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [saved, ...prev];
    });
  };

  return (
    <div className="min-w-0 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b pb-5">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Tag className="h-6 w-6 shrink-0 text-primary" />
            <span>{t('title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">{t('subtitle')}</p>
        </div>

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {(['csv', 'xlsx'] as const).map((format) => (
              <Button
                key={format}
                type="button"
                variant="outline"
                disabled={isExporting !== null}
                onClick={async () => {
                  setIsExporting(format);
                  try {
                    const blob = await exportOffersCsv({
                      format,
                      ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
                    });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.setAttribute('download', `offers-${statusFilter}-${Date.now()}.${format}`);
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                  } catch (err) {
                    notify.error(err instanceof Error ? err.message : 'Could not export offers');
                  } finally {
                    setIsExporting(null);
                  }
                }}
                className="gap-2"
              >
                <Download className="h-4 w-4" />
                <span>
                  {isExporting === format
                    ? t('actions.exporting')
                    : t(format === 'csv' ? 'actions.exportOffers' : 'actions.exportOffersExcel')}
                </span>
              </Button>
            ))}

            <Button
              type="button"
              variant="outline"
              onClick={() => setBulkImportOpen(true)}
              className="gap-2"
            >
              <UploadCloud className="h-4 w-4" />
              <span>{t('actions.importOffers')}</span>
            </Button>

            <Button onClick={handleOpenCatalogSearch} className="gap-2">
              <Plus className="h-4 w-4" />
              <span>{t('actions.addOffer')}</span>
            </Button>
          </div>
        ) : null}
      </div>

      {/* Controls: Tabs & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-1">
          {(['all', 'active', 'paused', 'out_of_stock'] as const).map((tab) => {
            const isSelected = statusFilter === tab;
            const label =
              tab === 'all'
                ? t('statusTabs.all')
                : tab === 'active'
                  ? t('statusTabs.active')
                  : tab === 'paused'
                    ? t('statusTabs.paused')
                    : t('statusTabs.outOfStock');
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-medium transition-all shrink-0 whitespace-nowrap ${
                  isSelected
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="w-full lg:w-72 lg:shrink-0">
          <SearchInput
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder={t('searchPlaceholder')}
          />
        </div>
      </div>

      {/* Table / List */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-16 space-y-3">
          <Spinner className="h-6 w-6 text-primary" />
          <p className="text-xs text-muted-foreground">{t('loading')}</p>
        </div>
      ) : loadFailed ? (
        <div role="alert" className="space-y-3 rounded-xl border bg-card p-8 text-center text-sm">
          <p>{loadFailed === 'offline' ? tCommon('offlineMessage') : t('loadFailed')}</p>
          <Button type="button" variant="outline" onClick={() => reloadOffers()}>
            {t('tryAgain')}
          </Button>
        </div>
      ) : offers.length === 0 ? (
        <div className="rounded-xl border border-dashed p-12 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <Package className="h-6 w-6 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold">
              {isFiltered ? t('noMatchesTitle') : t('emptyTitle')}
            </h3>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">
              {isFiltered ? t('noMatchesDesc') : t('emptyDesc')}
            </p>
          </div>
          {isFiltered ? (
            <Button
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
              }}
              variant="outline"
            >
              {t('clearFilters')}
            </Button>
          ) : canEdit ? (
            <Button onClick={handleOpenCatalogSearch} variant="outline" className="gap-2">
              <Plus className="h-4 w-4" />
              <span>{t('actions.addOffer')}</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="min-w-0 rounded-xl border bg-card shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-muted-foreground uppercase tracking-wider text-[11px] font-semibold">
                <tr>
                  <th className="px-4 py-3">{t('columns.product')}</th>
                  <th className="px-4 py-3">{t('columns.price')}</th>
                  <th className="px-4 py-3">{t('columns.stock')}</th>
                  <th className="px-4 py-3">{t('columns.buybox')}</th>
                  <th className="px-4 py-3">{t('columns.status')}</th>
                  <th className="px-4 py-3 text-right">{t('columns.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {offers.map((off) => {
                  const priceFormatted = `${off.currency} ${minorToDecimal(off.priceMinor, off.currency)}`;
                  const salePriceFormatted = off.salePriceMinor
                    ? `${off.currency} ${minorToDecimal(off.salePriceMinor, off.currency)}`
                    : null;

                  return (
                    <tr key={off.id} className="hover:bg-muted/20 transition-colors">
                      {/* Product details */}
                      <td className="px-4 py-3.5 space-y-1 max-w-xs">
                        <p className="font-semibold text-foreground truncate">
                          {off.productTitle?.en || off.skuCode || off.variantId}
                        </p>
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground font-mono">
                          <span>SKU: {off.skuCode || 'None'}</span>
                          <span>•</span>
                          {off.productKind && off.productKind !== 'physical' ? (
                            <span>{t(`digital.kind.${off.productKind}`)}</span>
                          ) : (
                            <span className="capitalize">{off.condition.replace(/_/g, ' ')}</span>
                          )}
                        </div>
                        {off.productKind && off.productKind !== 'physical' && off.digitalReview ? (
                          <p
                            className={
                              off.digitalReview === 'not_approved'
                                ? 'text-[11px] text-destructive'
                                : 'text-[11px] text-muted-foreground'
                            }
                          >
                            {off.digitalReview === 'not_approved' && off.digitalReviewNote
                              ? t('digital.review.noteShort', { note: off.digitalReviewNote })
                              : t(
                                  `digital.review.${off.digitalReview === 'not_approved' ? 'notApproved' : off.digitalReview}`,
                                )}
                          </p>
                        ) : null}
                      </td>

                      {/* Price */}
                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {salePriceFormatted ? (
                            <div className="space-y-0.5">
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                {salePriceFormatted}
                              </span>
                              <span className="text-xs text-muted-foreground line-through block">
                                {priceFormatted}
                              </span>
                            </div>
                          ) : (
                            priceFormatted
                          )}
                        </div>
                        {off.campaign ? (
                          <p className="mt-0.5 max-w-48 text-xs text-muted-foreground">
                            {off.campaign.soldOut
                              ? t('campaignSoldOut', { name: off.campaign.name })
                              : t('inCampaign', {
                                  name: off.campaign.name,
                                  price: `${off.currency} ${minorToDecimal(off.campaign.priceMinor, off.currency)}`,
                                })}
                          </p>
                        ) : null}
                      </td>

                      {/* Stock */}
                      <td className="px-4 py-3.5 space-y-0.5">
                        {off.productKind && off.productKind !== 'physical' ? (
                          <p className="text-[11px] text-muted-foreground">
                            {t('digital.noStock')}
                          </p>
                        ) : (
                          <>
                            <div className="font-medium text-foreground">
                              {off.totalOnHand} {t('unitsOnHand')}
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {off.totalAvailable} {t('available')}
                            </p>
                          </>
                        )}
                      </td>

                      {/* Buy Box */}
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-1.5">
                          {off.isBuyboxWinner ? (
                            <StatusBadge tone="success" className="gap-1">
                              <Award className="h-3 w-3" />
                              <span>{t('buyboxWinning')}</span>
                            </StatusBadge>
                          ) : canEdit ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleOpenBuybox(off)}
                              className="h-6 text-[11px] px-2 text-muted-foreground hover:text-foreground"
                            >
                              <span>{t('viewStanding')}</span>
                            </Button>
                          ) : null}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3.5">
                        {off.isProductLive === false ? (
                          <StatusBadge tone="warning" className="gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            <span>{t('productArchived')}</span>
                          </StatusBadge>
                        ) : off.status === 'active' ? (
                          <StatusBadge tone="success">{t('statusActive')}</StatusBadge>
                        ) : off.status === 'out_of_stock' ? (
                          <StatusBadge tone="warning">{t('statusOutOfStock')}</StatusBadge>
                        ) : off.status === 'paused' ? (
                          <StatusBadge tone="neutral">{t('statusPaused')}</StatusBadge>
                        ) : off.status === 'under_review' ? (
                          <StatusBadge tone="warning">{t('statusUnderReview')}</StatusBadge>
                        ) : (
                          <StatusBadge tone="neutral">{off.status}</StatusBadge>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* Quick Pause / Resume */}
                          {canEdit ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleTogglePause(off)}
                              title={
                                off.status === 'paused' ? t('actions.resume') : t('actions.pause')
                              }
                              className="h-7 w-7 p-0"
                            >
                              {off.status === 'paused' ? (
                                <Play className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                              ) : (
                                <Pause className="h-3.5 w-3.5 text-muted-foreground" />
                              )}
                            </Button>
                          ) : null}

                          {/* Adjust Stock, or files / keys for a digital offer */}
                          {off.productKind === 'digital_file' ||
                          off.productKind === 'digital_key' ? (
                            canDigital ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDigitalTarget(digitalTargetOf(off))}
                                title={
                                  off.productKind === 'digital_file'
                                    ? t('digital.files.open')
                                    : t('digital.keys.open')
                                }
                                aria-label={
                                  off.productKind === 'digital_file'
                                    ? t('digital.files.open')
                                    : t('digital.keys.open')
                                }
                                className="h-7 w-7 p-0"
                              >
                                {off.productKind === 'digital_file' ? (
                                  <FileText className="h-3.5 w-3.5" />
                                ) : (
                                  <KeyRound className="h-3.5 w-3.5" />
                                )}
                              </Button>
                            ) : null
                          ) : !canEdit ? null : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleOpenStockAdjust(off)}
                              title={t('actions.adjustStock')}
                              className="h-7 w-7 p-0"
                            >
                              <Boxes className="h-3.5 w-3.5" />
                            </Button>
                          )}

                          {canEdit ? (
                            <>
                              {/* Edit Offer */}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleEditOffer(off)}
                                title={t('actions.edit')}
                                className="h-7 w-7 p-0"
                              >
                                <Edit className="h-3.5 w-3.5" />
                              </Button>

                              {/* Delete Offer */}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setDeletingOffer(off)}
                                title={t('actions.delete')}
                                className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {nextCursor && (
            <div ref={sentinelRef} className="flex justify-center border-t py-3">
              {loadMoreFailed ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t('loadMoreFailed')}</span>
                  <Button variant="outline" size="sm" onClick={loadMore}>
                    {t('tryAgain')}
                  </Button>
                </div>
              ) : (
                <Button variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore && <Spinner className="mr-2 h-3.5 w-3.5" />}
                  <span>{loadingMore ? t('loadingMore') : t('loadMore')}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Catalog Search & Pick Dialog */}
      <CatalogSearchDialog
        open={catalogSearchOpen}
        onOpenChange={setCatalogSearchOpen}
        onSelectVariant={handleSelectVariantFromCatalog}
        onProposeNewProduct={handleOpenPropose}
      />

      {/* Propose Brand-New Product Modal */}
      <ProposeProductModal
        open={proposeProductOpen}
        onOpenChange={setProposeProductOpen}
        digitalAllowed={digitalAllowed}
        tilePreview={tilePreview}
        removesBackground={removesBackground}
      />

      {/* plan/51: files or keys of a digital offer */}
      {digitalTarget?.kind === 'digital_file' ? (
        <DigitalFilesDialog
          open
          onOpenChange={(o) => !o && setDigitalTarget(null)}
          offerId={digitalTarget.id}
          title={digitalTarget.title}
          allowed={digitalAllowed}
          onChanged={(d) => applyDigitalStatus(d.offerId, d.status, d.review)}
        />
      ) : digitalTarget?.kind === 'digital_key' ? (
        <LicenseKeysDialog
          open
          onOpenChange={(o) => !o && setDigitalTarget(null)}
          offerId={digitalTarget.id}
          title={digitalTarget.title}
          allowed={digitalAllowed}
          onChanged={(d) => applyDigitalStatus(d.offerId, d.status, d.review)}
        />
      ) : null}

      {/* Offer Form Modal (Create or Edit) */}
      <OfferFormModal
        open={offerFormOpen}
        onOpenChange={setOfferFormOpen}
        offer={editingOffer}
        selectedProduct={selectedProduct}
        selectedVariant={selectedVariant}
        warehouses={warehouses}
        onSaved={handleOfferSaved}
        {...(defaultHandlingDays !== undefined ? { defaultHandlingDays } : {})}
      />

      {/* Stock Adjust Modal */}
      <StockAdjustModal
        open={stockModalOpen}
        onOpenChange={setStockModalOpen}
        offer={stockModalOffer}
        warehouses={warehouses}
        onStockUpdated={handleStockUpdated}
      />

      {/* Buy Box Standing Dialog */}
      <BuyboxStandingDialog
        open={buyboxDialogOpen}
        onOpenChange={setBuyboxDialogOpen}
        offer={buyboxDialogOffer}
      />

      {/* Delete Confirmation Modal */}
      {deletingOffer && (
        <Modal
          open={Boolean(deletingOffer)}
          onOpenChange={(o) => (!o ? setDeletingOffer(null) : undefined)}
        >
          <ModalContent className="max-w-md">
            <ModalHeader>
              <ModalTitle>{t('deleteConfirm.title')}</ModalTitle>
              <ModalDescription>
                {t('deleteConfirm.message', {
                  sku: deletingOffer.skuCode || deletingOffer.id.slice(0, 8),
                })}
              </ModalDescription>
            </ModalHeader>
            <ModalFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => setDeletingOffer(null)}
                disabled={isDeleting}
              >
                {t('deleteConfirm.cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={confirmDelete}
                disabled={isDeleting}
                className="gap-2"
              >
                {isDeleting && <Spinner className="h-3.5 w-3.5" />}
                <span>{isDeleting ? t('deleteConfirm.deleting') : t('deleteConfirm.confirm')}</span>
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}
      {/* Bulk CSV Import Modal */}
      <BulkImportModal
        open={bulkImportOpen}
        onOpenChange={setBulkImportOpen}
        onImportCompleted={() => reloadOffers()}
      />
    </div>
  );
}
