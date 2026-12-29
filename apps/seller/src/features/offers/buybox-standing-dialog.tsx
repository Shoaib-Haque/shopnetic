'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Offer, SellerBuyboxStanding } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Spinner,
  StatusBadge,
} from '@shopnetic/ui';
import { Award, AlertCircle, Clock, DollarSign, PackageX, CheckCircle2 } from 'lucide-react';
import { fetchOfferBuyboxStanding } from './api';

export interface BuyboxStandingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offer: Offer | null;
}

export function BuyboxStandingDialog({ open, onOpenChange, offer }: BuyboxStandingDialogProps) {
  const t = useTranslations('offers.buybox');

  const [loading, setLoading] = useState(false);
  const [standing, setStanding] = useState<SellerBuyboxStanding | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !offer) {
      setStanding(null);
      setError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);

    fetchOfferBuyboxStanding(offer.id)
      .then((res) => {
        if (active) setStanding(res);
      })
      .catch((err: unknown) => {
        if (active)
          setError(err instanceof Error ? err.message : 'Failed to load Buy Box standing');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, offer]);

  if (!offer) return null;

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-md">
        <ModalHeader>
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-primary" />
            <ModalTitle>{t('title')}</ModalTitle>
          </div>
          <ModalDescription>
            {t('subtitle', { sku: offer.skuCode || offer.id.slice(0, 8) })}
          </ModalDescription>
        </ModalHeader>

        <ModalBody className="py-4 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-8 space-y-3">
              <Spinner className="h-6 w-6 text-primary" />
              <p className="text-xs text-muted-foreground">{t('loading')}</p>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : standing ? (
            <div className="space-y-4">
              {standing.isWinning ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2 text-emerald-950 dark:text-emerald-200">
                  <div className="flex items-center gap-2 font-semibold text-sm text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-5 w-5 shrink-0" />
                    <span>{t('winningTitle')}</span>
                  </div>
                  <p className="text-xs text-muted-foreground dark:text-emerald-300">
                    {t('winningBody')}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-3 text-amber-950 dark:text-amber-200">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      {t('notWinningTitle')}
                    </span>
                    <StatusBadge tone="warning">{t('notWinningBadge')}</StatusBadge>
                  </div>

                  <div className="border-t border-amber-500/20 pt-3 space-y-2 text-xs">
                    <div className="font-medium text-foreground flex items-center gap-1.5">
                      {standing.blockedBy === 'price' && (
                        <>
                          <DollarSign className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                          <span>{t('factorPriceTitle')}</span>
                        </>
                      )}
                      {standing.blockedBy === 'handlingTime' && (
                        <>
                          <Clock className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                          <span>{t('factorHandlingTitle')}</span>
                        </>
                      )}
                      {standing.blockedBy === 'stock' && (
                        <>
                          <PackageX className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                          <span>{t('factorStockTitle')}</span>
                        </>
                      )}
                      {standing.blockedBy === 'offerNotActive' && (
                        <span>{t('factorNotActiveTitle')}</span>
                      )}
                      {!standing.blockedBy && <span>{t('factorGeneralTitle')}</span>}
                    </div>

                    <p className="text-muted-foreground text-xs leading-relaxed">
                      {standing.blockedBy === 'price' && t('factorPriceDesc')}
                      {standing.blockedBy === 'handlingTime' && t('factorHandlingDesc')}
                      {standing.blockedBy === 'stock' && t('factorStockDesc')}
                      {standing.blockedBy === 'offerNotActive' &&
                        (standing.offerStatus === 'paused'
                          ? t('factorNotActivePaused')
                          : standing.offerStatus === 'under_review'
                            ? t('factorNotActiveReview')
                            : t('factorNotActiveSuppressed'))}
                      {!standing.blockedBy && t('factorGeneralDesc')}
                    </p>
                  </div>
                </div>
              )}

              <div className="text-[11px] text-muted-foreground bg-muted/40 p-3 rounded-lg border">
                {t('privacyNote')}
              </div>
            </div>
          ) : null}
        </ModalBody>

        <ModalFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('close')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
