'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BOX_LATER_PACK_DAYS, type SellerOrderSplitRequest } from '@shopnetic/contracts';
import {
  Button,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from '@shopnetic/ui';
import type { SplitTarget } from './use-order-actions';

/** Whole units between none and all; `null` for anything else. */
function unitsOf(text: string, max: number): number | null {
  if (text.trim() === '') return 0;
  const units = Number(text);
  return Number.isInteger(units) && units >= 0 && units <= max ? units : null;
}

/** "Send some items later": they get a box of their own (plan/50 SH-P6). */
export function SplitBoxDialog({
  target,
  busy,
  onClose,
  onSplit,
}: {
  target: SplitTarget | null;
  busy: boolean;
  onClose: () => void;
  onSplit: (target: SplitTarget, items: SellerOrderSplitRequest['items']) => void;
}) {
  const t = useTranslations('orders.splitDialog');
  const tOrders = useTranslations('orders');
  const id = useId();
  const [later, setLater] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const boxId = target?.box.id;

  useEffect(() => {
    setLater({});
    setTried(false);
  }, [boxId]);

  const items = target?.box.items ?? [];
  const rows = items.map((item) => ({
    item,
    text: later[item.lineId] ?? '0',
    units: unitsOf(later[item.lineId] ?? '', item.qty),
  }));
  const inBox = items.reduce((n, i) => n + i.qty, 0);
  const chosen = rows.reduce((n, r) => n + (r.units ?? 0), 0);
  const error = rows.some((r) => r.units === null)
    ? t('wrongNumber')
    : chosen === 0
      ? t('none')
      : chosen >= inBox
        ? t('all')
        : null;

  function submit() {
    setTried(true);
    if (!target || error || busy) return;
    onSplit(
      target,
      rows.flatMap((r) => (r.units ? [{ lineId: r.item.lineId, qty: r.units }] : [])),
    );
  }

  return (
    <Modal open={target !== null} onOpenChange={(open) => (!open && !busy ? onClose() : undefined)}>
      <ModalContent size="md" closeLabel={tOrders('close')}>
        <ModalHeader>
          <ModalTitle>{t('title')}</ModalTitle>
          <ModalDescription>{t('body', { days: BOX_LATER_PACK_DAYS })}</ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-3">
          <ul className="divide-y rounded-md border">
            {rows.map(({ item, text, units }) => (
              <li key={item.lineId} className="flex items-center justify-between gap-4 p-3">
                <label htmlFor={`${id}-${item.lineId}`} className="min-w-0 flex-1 text-sm">
                  <span className="block break-words font-medium">{item.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {t('inBox', { count: item.qty })}
                  </span>
                </label>
                <Input
                  id={`${id}-${item.lineId}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={item.qty}
                  step={1}
                  value={text}
                  onChange={(e) => {
                    const { value } = e.target;
                    setLater((prev) => ({ ...prev, [item.lineId]: value }));
                  }}
                  disabled={busy}
                  aria-invalid={tried && units === null}
                  className="min-h-11 w-20 shrink-0 text-right"
                />
              </li>
            ))}
          </ul>
          {tried && error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('buyerTold')}</p>
        </ModalBody>
        <ModalFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy} className="min-h-11">
            {t('cancel')}
          </Button>
          <Button onClick={submit} loading={busy} disabled={busy} className="min-h-11">
            {t('confirm')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
