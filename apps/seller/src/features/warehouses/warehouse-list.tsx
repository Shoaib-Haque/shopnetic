'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { Warehouse } from '@shopnetic/contracts';
import {
  Button,
  StatusBadge,
  notify,
  Spinner,
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalFooter,
} from '@shopnetic/ui';
import { Building2, Plus, Edit, Trash2, MapPin, AlertCircle } from 'lucide-react';
import { WarehouseFormModal } from './warehouse-form-modal';
import { removeWarehouse, SellerApiError } from './api';

export interface WarehouseListProps {
  initialWarehouses: Warehouse[];
  locale: string;
}

export function WarehouseList({ initialWarehouses }: WarehouseListProps) {
  const t = useTranslations('warehouses');

  const [warehouses, setWarehouses] = useState<Warehouse[]>(initialWarehouses);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);

  // Delete confirmation
  const [deletingWarehouse, setDeletingWarehouse] = useState<Warehouse | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Blocked delete modal state (decision 4a & corner cases)
  const [blockedDeleteError, setBlockedDeleteError] = useState<string | null>(null);

  const handleOpenCreate = () => {
    setEditingWarehouse(null);
    setModalOpen(true);
  };

  const handleOpenEdit = (wh: Warehouse) => {
    setEditingWarehouse(wh);
    setModalOpen(true);
  };

  const handleSaved = (saved: Warehouse) => {
    setWarehouses((prev) => {
      const idx = prev.findIndex((w) => w.id === saved.id);
      let updated: Warehouse[];
      if (idx >= 0) {
        updated = [...prev];
        updated[idx] = saved;
      } else {
        updated = [...prev, saved];
      }
      // If the saved warehouse is default, unset isDefault on others
      if (saved.isDefault) {
        updated = updated.map((w) => (w.id === saved.id ? w : { ...w, isDefault: false }));
      }
      return updated.sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
    });
  };

  const confirmDelete = async () => {
    if (!deletingWarehouse) return;
    setIsDeleting(true);
    try {
      await removeWarehouse(deletingWarehouse.id);
      setWarehouses((prev) => prev.filter((w) => w.id !== deletingWarehouse.id));
      notify.saved(t('messages.deleted'));
      setDeletingWarehouse(null);
    } catch (err: unknown) {
      if (
        err instanceof SellerApiError &&
        (err.code === 'WAREHOUSE_HAS_STOCK' || err.status === 409)
      ) {
        setBlockedDeleteError(t('messages.deleteBlockedWithStock'));
      } else {
        const msg = err instanceof Error ? err.message : t('messages.deleteFailed');
        notify.error(msg);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Building2 className="h-6 w-6 text-primary" />
            <span>{t('title')}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">{t('subtitle')}</p>
        </div>

        <Button onClick={handleOpenCreate} className="gap-2 shrink-0">
          <Plus className="h-4 w-4" />
          <span>{t('actions.addWarehouse')}</span>
        </Button>
      </div>

      {warehouses.length === 0 ? (
        <div className="rounded-xl border border-dashed p-12 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <Building2 className="h-6 w-6 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold">{t('emptyTitle')}</h3>
            <p className="text-sm text-muted-foreground max-w-sm mx-auto">{t('emptyDesc')}</p>
          </div>
          <Button onClick={handleOpenCreate} variant="outline" className="gap-2">
            <Plus className="h-4 w-4" />
            <span>{t('actions.addWarehouse')}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {warehouses.map((wh) => (
            <div
              key={wh.id}
              className={`rounded-xl border bg-card p-5 shadow-sm space-y-4 transition-all hover:border-primary/40 flex flex-col justify-between ${
                wh.isDefault ? 'border-primary/60 ring-1 ring-primary/20' : ''
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-base text-foreground truncate">{wh.name}</h3>
                  {wh.isDefault && <StatusBadge tone="success">{t('defaultBadge')}</StatusBadge>}
                </div>

                <div className="text-xs text-muted-foreground space-y-1 flex items-start gap-1.5 pt-1">
                  <MapPin className="h-4 w-4 shrink-0 text-muted-foreground/70 mt-0.5" />
                  <div>
                    <p>{wh.address.line1}</p>
                    {wh.address.line2 && <p>{wh.address.line2}</p>}
                    <p>
                      {wh.address.city}
                      {wh.address.state ? `, ${wh.address.state}` : ''} {wh.address.postalCode}
                    </p>
                    <p className="font-medium text-foreground/80 mt-0.5">{wh.address.country}</p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => handleOpenEdit(wh)}
                  className="gap-1.5 text-xs"
                >
                  <Edit className="h-3.5 w-3.5" />
                  <span>{t('actions.edit')}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeletingWarehouse(wh)}
                  className="gap-1.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t('actions.delete')}</span>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Form Modal */}
      <WarehouseFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        warehouse={editingWarehouse}
        onSaved={handleSaved}
      />

      {/* Delete Confirmation Modal */}
      {deletingWarehouse && (
        <Modal
          open={Boolean(deletingWarehouse)}
          onOpenChange={(o) => (!o ? setDeletingWarehouse(null) : undefined)}
        >
          <ModalContent className="max-w-md">
            <ModalHeader>
              <ModalTitle>{t('deleteConfirm.title')}</ModalTitle>
              <ModalDescription>
                {t('deleteConfirm.message', { name: deletingWarehouse.name })}
              </ModalDescription>
            </ModalHeader>
            <ModalFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => setDeletingWarehouse(null)}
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

      {/* Blocked Delete Modal (warehouse has live stock) */}
      {blockedDeleteError && (
        <Modal
          open={Boolean(blockedDeleteError)}
          onOpenChange={(o) => (!o ? setBlockedDeleteError(null) : undefined)}
        >
          <ModalContent className="max-w-md border-destructive/40">
            <ModalHeader>
              <div className="flex items-center gap-2 text-destructive font-semibold">
                <AlertCircle className="h-5 w-5" />
                <ModalTitle>{t('deleteBlocked.title')}</ModalTitle>
              </div>
              <ModalDescription className="text-foreground pt-2">
                {blockedDeleteError}
              </ModalDescription>
            </ModalHeader>
            <ModalFooter>
              <Button
                variant="primary"
                onClick={() => {
                  setBlockedDeleteError(null);
                  setDeletingWarehouse(null);
                }}
              >
                {t('deleteBlocked.close')}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      )}
    </div>
  );
}
