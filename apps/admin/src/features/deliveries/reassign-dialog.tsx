'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AdminParcel, DeliveryStaff } from '@shopnetic/contracts';
import {
  Button,
  Field,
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
  Skeleton,
} from '@shopnetic/ui';
import { fetchDeliveryStaff } from './admin-api';
import { deliveryErrorKey, type DeliveryErrorKey } from './error-copy';
import { useParcelName } from './parcel-name';

const NOBODY = 'nobody';

export function ReassignDialog({
  parcel,
  busy,
  online,
  onReassign,
  onClose,
}: {
  parcel: AdminParcel | null;
  busy: boolean;
  online: boolean;
  onReassign: (staffAccountId: string | null) => void;
  onClose: () => void;
}) {
  const t = useTranslations('deliveries');
  const parcelName = useParcelName();
  const id = useId();
  const [staff, setStaff] = useState<DeliveryStaff[] | null>(null);
  const [loadError, setLoadError] = useState<DeliveryErrorKey | null>(null);
  const [chosen, setChosen] = useState('');
  const parcelId = parcel?.id;

  const load = useCallback(async (): Promise<void> => {
    setLoadError(null);
    try {
      setStaff(await fetchDeliveryStaff());
    } catch (err: unknown) {
      setLoadError(deliveryErrorKey(err));
    }
  }, []);

  useEffect(() => {
    setChosen('');
    if (!parcelId) return;
    setStaff(null);
    void load();
  }, [parcelId, load]);

  const others = (staff ?? []).filter((s) => s.id !== parcel?.assignedTo?.id);
  // After pickup somebody always has the box.
  const canFree = parcel?.status === 'packed' && parcel.assignedTo !== null;

  return (
    <Modal open={parcel !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="sm" closeLabel={t('close')}>
        <ModalHeader>
          <ModalTitle>{t('all.reassignTitle', { number: parcelName(parcel) })}</ModalTitle>
          <ModalDescription>
            {parcel?.assignedTo
              ? t('all.with', { name: parcel.assignedTo.email })
              : t('all.withNobody')}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-3">
          {loadError ? (
            <div role="alert" className="space-y-3 text-center">
              <p className="text-sm text-destructive">{t(`errors.${loadError}`)}</p>
              <Button variant="outline" onClick={() => void load()} className="min-h-11">
                {t('retry')}
              </Button>
            </div>
          ) : staff === null ? (
            <Skeleton className="h-11 w-full" />
          ) : others.length === 0 && !canFree ? (
            <p className="text-sm">{t('all.noStaff')}</p>
          ) : (
            <Field label={t('all.newHolder')} htmlFor={`${id}-staff`}>
              <Select value={chosen} onValueChange={setChosen} disabled={busy}>
                <SelectTrigger id={`${id}-staff`} className="min-h-11">
                  <SelectValue placeholder={t('all.choose')} />
                </SelectTrigger>
                <SelectContent>
                  {others.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.email}
                    </SelectItem>
                  ))}
                  {canFree ? <SelectItem value={NOBODY}>{t('all.backToList')}</SelectItem> : null}
                </SelectContent>
              </Select>
            </Field>
          )}
          {parcel?.status === 'picked_up' || parcel?.status === 'returning' ? (
            <p className="text-xs text-muted-foreground">{t('all.handOver')}</p>
          ) : null}
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t('pickup.notNow')}
          </Button>
          <Button
            onClick={() => onReassign(chosen === NOBODY ? null : chosen)}
            loading={busy}
            disabled={busy || !online || chosen === ''}
            className="min-h-11 flex-1"
          >
            {t('all.reassign')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
