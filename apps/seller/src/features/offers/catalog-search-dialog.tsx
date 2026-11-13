'use client';

import { useState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import type { CatalogSearchResultItem, CatalogSearchResultVariant } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalHeader,
  ModalTitle,
  SearchInput,
  Spinner,
} from '@shopnetic/ui';
import { Search, Tag, Package, Check } from 'lucide-react';
import { fetchCatalogSearch } from './api';

export interface CatalogSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectVariant: (product: CatalogSearchResultItem, variant: CatalogSearchResultVariant) => void;
  onProposeNewProduct?: (() => void) | undefined;
}

export function CatalogSearchDialog({
  open,
  onOpenChange,
  onSelectVariant,
  onProposeNewProduct,
}: CatalogSearchDialogProps) {
  const t = useTranslations('offers.catalogSearch');

  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<CatalogSearchResultItem[]>([]);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults([]);
      setLoading(false);
      return;
    }

    const trimmed = query.trim();
    const seq = ++searchSeqRef.current;
    const delay = trimmed === '' ? 0 : 300;

    const handle = setTimeout(() => {
      setLoading(true);
      fetchCatalogSearch(trimmed)
        .then((res) => {
          if (seq === searchSeqRef.current) {
            setResults(res);
          }
        })
        .catch(() => {
          if (seq === searchSeqRef.current) {
            setResults([]);
          }
        })
        .finally(() => {
          if (seq === searchSeqRef.current) {
            setLoading(false);
          }
        });
    }, delay);

    return () => clearTimeout(handle);
  }, [query, open]);

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl max-h-[85vh] flex flex-col p-0">
        <ModalHeader className="border-b p-4 sm:p-6 pb-4 shrink-0">
          <div className="flex items-center gap-2">
            <Search className="h-5 w-5 text-primary" />
            <ModalTitle>{t('title')}</ModalTitle>
          </div>
          <ModalDescription>{t('subtitle')}</ModalDescription>

          <div className="pt-3">
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder={t('searchPlaceholder')}
              autoFocus
            />
          </div>
        </ModalHeader>

        <ModalBody className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 space-y-2">
              <Spinner className="h-6 w-6 text-primary" />
              <p className="text-xs text-muted-foreground">{t('searching')}</p>
            </div>
          ) : results.length === 0 ? (
            <div className="text-center py-12 space-y-4 border border-dashed rounded-xl p-6">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Package className="h-6 w-6 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold">{t('noResultsTitle')}</p>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  {t('noResultsDesc')}
                </p>
              </div>

              {onProposeNewProduct && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onProposeNewProduct();
                  }}
                  className="gap-1.5"
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span>{t('proposeProductAction')}</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {results.map((product) => (
                <div key={product.id} className="rounded-xl border bg-card p-4 shadow-sm space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b pb-2">
                    <div>
                      <h4 className="font-semibold text-sm text-foreground">
                        {product.title?.en ?? product.slug}
                      </h4>
                      <p className="text-xs text-muted-foreground font-mono mt-0.5">
                        slug: {product.slug}
                      </p>
                    </div>
                  </div>

                  {product.variants.length === 0 ? (
                    <p className="text-xs text-muted-foreground italic">
                      {t('noVariantsAvailable')}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-muted-foreground">
                        {t('selectVariantLabel')}:
                      </p>
                      <div className="grid grid-cols-1 gap-2">
                        {product.variants.map((v) => (
                          <div
                            key={v.id}
                            className="flex items-center justify-between p-2.5 rounded-lg border bg-background hover:border-primary/50 transition-colors"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-xs font-semibold">
                                  {v.skuCode || 'Standard Variant'}
                                </span>
                              </div>

                              {v.selections.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {v.selections.map((s) => (
                                    <span
                                      key={`${s.optionTypeId}-${s.optionValueId}`}
                                      className="inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                    >
                                      {s.optionTypeName?.en ?? s.optionTypeCode}:{' '}
                                      <strong className="ml-1 text-foreground">
                                        {s.optionValueLabel?.en ?? s.optionValueCode}
                                      </strong>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <Button
                              size="sm"
                              onClick={() => {
                                onSelectVariant(product, v);
                                onOpenChange(false);
                              }}
                              className="shrink-0 gap-1.5 text-xs"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>{t('selectAction')}</span>
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
