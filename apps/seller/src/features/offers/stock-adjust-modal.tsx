'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Offer, StockLevel, Warehouse } from '@shopnetic/contracts';
import {
  Button,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  notify,
} from '@shopnetic/ui';
import { Boxes, Warehouse as WarehouseIcon } from 'lucide-react';
import { integerKeyDownHandler, integerPasteHandler } from '@/lib/numeric-input';
import { updateOfferStock, SellerApiError } from './api';

export interface StockAdjustModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offer: Offer | null;
  warehouses: Warehouse[];
  onStockUpdated: (offerId: string, updatedStock: StockLevel) => void;
}

export function StockAdjustModal({
  open,
  onOpenChange,
  offer,
  warehouses,
  onStockUpdated,
}: StockAdjustModalProps) {
  const t = useTranslations('offers.stockModal');

  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  const [onHand, setOnHand] = useState<string>('0');
  const [safetyStock, setSafetyStock] = useState<string>('0');
  const [backorder, setBackorder] = useState<boolean>(false);
  const [restockEta, setRestockEta] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // When offer or open changes, select initial warehouse and sync fields
  useEffect(() => {
    if (!open || !offer) return;

    // Pick first warehouse that has a stock row, or default warehouse, or first available warehouse
    const firstStockWh = offer.stocks[0]?.warehouseId;
    const defaultWh = warehouses.find((w) => w.isDefault)?.id;
    const targetWhId = firstStockWh ?? defaultWh ?? warehouses[0]?.id ?? '';

    setSelectedWarehouseId(targetWhId);
  }, [open, offer, warehouses]);

  // When selected warehouse changes, sync fields from existing stock row if present
  useEffect(() => {
    if (!offer || !selectedWarehouseId) return;

    const existingStock = offer.stocks.find((s) => s.warehouseId === selectedWarehouseId);
    if (existingStock) {
      setOnHand(String(existingStock.onHand));
      setSafetyStock(String(existingStock.safetyStock));
      setBackorder(existingStock.backorder);
      setRestockEta(existingStock.restockEta ? existingStock.restockEta.slice(0, 10) : '');
    } else {
      setOnHand('0');
      setSafetyStock('0');
      setBackorder(false);
      setRestockEta('');
    }
  }, [selectedWarehouseId, offer]);

  if (!offer) return null;

  const currentStock = offer.stocks?.find((s) => s.warehouseId === selectedWarehouseId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWarehouseId) {
      notify.error(t('errSelectWarehouse'));
      return;
    }

    const onHandNum = parseInt(onHand, 10);
    const safetyStockNum = parseInt(safetyStock || '0', 10);

    if (isNaN(onHandNum) || onHandNum < 0) {
      notify.error(t('errOnHandInvalid'));
      return;
    }

    setIsSubmitting(true);
    try {
      const updated = await updateOfferStock(offer.id, selectedWarehouseId, {
        onHand: onHandNum,
        safetyStock: isNaN(safetyStockNum) ? 0 : safetyStockNum,
        backorder,
        restockEta: restockEta ? new Date(restockEta).toISOString() : null,
        expectedUpdatedAt: currentStock?.updatedAt,
      });

      notify.saved(t('messages.stockUpdated'));
      onStockUpdated(offer.id, updated);
      onOpenChange(false);
    } catch (err: unknown) {
      if (err instanceof SellerApiError && err.status === 409) {
        notify.error(t('messages.conflict'));
      } else {
        const msg = err instanceof Error ? err.message : t('messages.saveFailed');
        notify.error(msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-lg">
        <ModalHeader>
          <div className="flex items-center gap-2">
            <Boxes className="h-5 w-5 text-primary" />
            <ModalTitle>{t('title')}</ModalTitle>
          </div>
          <ModalDescription>
            {t('subtitle', { sku: offer.skuCode || offer.id.slice(0, 8) })}
          </ModalDescription>
        </ModalHeader>

        <form onSubmit={handleSubmit}>
          <ModalBody className="space-y-4 py-4">
            {/* Warehouse Selector */}
            <Field label={t('warehouseLabel')} htmlFor="stock-wh">
              {warehouses.length === 0 ? (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-300">
                  {t('noWarehousesFound')}
                </div>
              ) : (
                <Select value={selectedWarehouseId} onValueChange={setSelectedWarehouseId}>
                  <SelectTrigger id="stock-wh" className="w-full">
                    <SelectValue placeholder={t('selectWarehouse')} />
                  </SelectTrigger>
                  <SelectContent>
                    {warehouses.map((wh) => (
                      <SelectItem key={wh.id} value={wh.id}>
                        <div className="flex items-center gap-2">
                          <WarehouseIcon className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>{wh.name}</span>
                          {wh.isDefault && (
                            <span className="text-[10px] text-muted-foreground">
                              ({t('defaultBadge')})
                            </span>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>

            {/* Current Level Readout */}
            {currentStock && (
              <div className="grid grid-cols-3 gap-2 bg-muted/40 p-3 rounded-lg border text-xs">
                <div>
                  <span className="text-muted-foreground">{t('metricOnHand')}:</span>{' '}
                  <span className="font-semibold text-foreground">{currentStock.onHand}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('metricReserved')}:</span>{' '}
                  <span className="font-semibold text-foreground">{currentStock.reserved}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('metricAvailable')}:</span>{' '}
                  <span className="font-semibold text-foreground">{currentStock.available}</span>
                </div>
              </div>
            )}

            {/* Target On-Hand */}
            <Field label={t('onHandLabel')} htmlFor="stock-on-hand">
              <Input
                id="stock-on-hand"
                value={onHand}
                onChange={(e) => setOnHand(e.target.value)}
                onKeyDown={integerKeyDownHandler}
                onPaste={(e) => integerPasteHandler(e, setOnHand)}
                disabled={isSubmitting || warehouses.length === 0}
                required
              />
            </Field>

            {/* Safety Stock */}
            <Field label={t('safetyStockLabel')} htmlFor="stock-safety">
              <Input
                id="stock-safety"
                value={safetyStock}
                onChange={(e) => setSafetyStock(e.target.value)}
                onKeyDown={integerKeyDownHandler}
                onPaste={(e) => integerPasteHandler(e, setSafetyStock)}
                disabled={isSubmitting || warehouses.length === 0}
              />
            </Field>

            {/* Backorder Toggle */}
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div className="space-y-0.5">
                <label htmlFor="stock-backorder" className="text-xs font-medium cursor-pointer">
                  {t('backorderLabel')}
                </label>
                <p className="text-[11px] text-muted-foreground">{t('backorderHint')}</p>
              </div>
              <Switch
                id="stock-backorder"
                aria-label={t('backorderLabel')}
                checked={backorder}
                onCheckedChange={setBackorder}
                disabled={isSubmitting || warehouses.length === 0}
              />
            </div>

            {/* Restock ETA */}
            <Field label={t('restockEtaLabel')} htmlFor="stock-eta">
              <Input
                id="stock-eta"
                type="date"
                value={restockEta}
                onChange={(e) => setRestockEta(e.target.value)}
                disabled={isSubmitting || warehouses.length === 0}
              />
            </Field>
          </ModalBody>

          <ModalFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={isSubmitting || warehouses.length === 0}>
              {isSubmitting ? t('saving') : t('save')}
            </Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  );
}
