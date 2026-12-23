'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Copy, Download, FileText, KeyRound, Loader2, Undo2 } from 'lucide-react';
import type { AccessStatus, MyDigitalItem } from '@shopnetic/contracts';
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  StatusBadge,
  triggerFileDownload,
  type StatusTone,
} from '@shopnetic/ui';
import { useOnline } from '@/features/orders/use-online';
import {
  refundDigitalItems,
  requestDownloadLink,
  revealKey,
  type DigitalError,
} from '../digital-api';

const TONE: Record<AccessStatus, StatusTone> = {
  active: 'success',
  ended: 'neutral',
  refunded: 'neutral',
  blocked: 'danger',
};

function dateOnly(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));
}

function fileSize(bytes: number, locale: string): string {
  const [value, unit] =
    bytes >= 1024 ** 3
      ? [bytes / 1024 ** 3, 'gigabyte']
      : bytes >= 1024 ** 2
        ? [bytes / 1024 ** 2, 'megabyte']
        : [Math.max(bytes / 1024, 1), 'kilobyte'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(value);
}

interface Props {
  item: MyDigitalItem;
  locale: string;
  /** "My downloads" names the order; the order page does not need to. */
  showOrder: boolean;
  onChange: (next: MyDigitalItem) => void;
}

/** plan/51 DG3: one bought file item or key, with its downloads or its key. */
export function DigitalItemCard({ item, locale, showOrder, onChange }: Props) {
  const t = useTranslations('common.digital');
  const online = useOnline();
  const [busyRoot, setBusyRoot] = useState<string | null>(null);
  const [error, setError] = useState<DigitalError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [keyValue, setKeyValue] = useState<string | null>(null);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const [refundNote, setRefundNote] = useState<'done' | 'pending' | null>(null);
  const busyRef = useRef(false);
  const usable = item.status === 'active';

  async function download(rootId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyRoot(rootId);
    setError(null);
    const result = await requestDownloadLink(item.id, rootId);
    if ('url' in result) {
      triggerFileDownload(result.url);
      onChange({
        ...item,
        firstUsedAt: item.firstUsedAt ?? new Date().toISOString(),
        // First use ends the refund right (DG-T15); the server already says so.
        canRefund: false,
        files: item.files.map((f) =>
          f.rootId === rootId ? { ...f, downloadsLeft: result.downloadsLeft } : f,
        ),
      });
    } else {
      setError(result.error);
    }
    busyRef.current = false;
    setBusyRoot(null);
  }

  async function show() {
    if (busyRef.current) return;
    busyRef.current = true;
    setRevealing(true);
    setError(null);
    const result = await revealKey(item.id);
    if ('value' in result) {
      setKeyValue(result.value);
      setConfirming(false);
      if (!item.keyShown) {
        onChange({
          ...item,
          keyShown: true,
          firstUsedAt: new Date().toISOString(),
          canRefund: false,
        });
      }
    } else {
      setError(result.error);
    }
    busyRef.current = false;
    setRevealing(false);
  }

  async function refund() {
    if (busyRef.current) return;
    busyRef.current = true;
    setRefunding(true);
    setError(null);
    const result = await refundDigitalItems([item.id]);
    if ('refundId' in result) {
      const next = result.items.find((i) => i.id === item.id);
      onChange(next ?? { ...item, status: 'refunded', canRefund: false });
      setRefundNote(result.status === 'succeeded' ? 'done' : 'pending');
      setRefundOpen(false);
    } else {
      setError(result.error);
      if (result.error === 'refundNotAllowed') onChange({ ...item, canRefund: false });
    }
    busyRef.current = false;
    setRefunding(false);
  }

  async function copy() {
    if (!keyValue) return;
    try {
      await navigator.clipboard.writeText(keyValue);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }

  return (
    <div className="rounded-control border border-border p-4 space-y-3" data-testid="digital-item">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-body font-medium text-foreground">{item.title}</p>
          <p className="text-caption text-muted-foreground">
            {t('soldBy', { seller: item.sellerName })}
            {showOrder ? (
              <>
                {' · '}
                <Link
                  href={`/${locale}/account/orders/${encodeURIComponent(item.orderNumber)}`}
                  className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {t('order', { number: item.orderNumber })}
                </Link>
              </>
            ) : null}
          </p>
          <p className="text-caption text-muted-foreground">
            {item.kind === 'key'
              ? t('keyNeverEnds')
              : item.endsAt
                ? t(item.status === 'ended' ? 'endedOn' : 'availableUntil', {
                    date: dateOnly(item.endsAt, locale),
                  })
                : null}
          </p>
        </div>
        <StatusBadge tone={TONE[item.status]}>{t(`status.${item.status}`)}</StatusBadge>
      </div>

      {usable && item.firstUsedAt === null ? (
        <p className="text-caption text-muted-foreground">{t('firstUseNote')}</p>
      ) : null}
      {item.canRefund ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-muted-foreground">
            {t('refund.until', { date: dateOnly(item.refundEndsAt, locale) })}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11"
            disabled={!online || refunding || busyRoot !== null || revealing}
            onClick={() => {
              setError(null);
              setRefundOpen(true);
            }}
          >
            <Undo2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            {t('refund.button')}
          </Button>
        </div>
      ) : null}
      {refundNote ? (
        <p className="text-caption text-foreground" role="status">
          {t(`refund.${refundNote}`)}
        </p>
      ) : null}

      {item.kind === 'file' ? (
        item.files.length === 0 ? (
          <p className="text-caption text-muted-foreground">{t('noFiles')}</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {item.files.map((f) => (
              <li
                key={f.rootId}
                className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <div className="flex min-w-0 items-center gap-2 text-caption">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-medium text-foreground">{f.name}</span>
                  <span className="text-muted-foreground">{fileSize(f.sizeBytes, locale)}</span>
                  <span className="text-muted-foreground">
                    {t('downloadsLeft', { count: f.downloadsLeft })}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  disabled={!usable || !online || busyRoot !== null || f.downloadsLeft === 0}
                  onClick={() => void download(f.rootId)}
                >
                  {busyRoot === f.rootId ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                      {t('downloading')}
                    </>
                  ) : (
                    <>
                      <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                      {t('download')}
                    </>
                  )}
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : keyValue ? (
        <div className="space-y-2">
          <p className="text-caption font-semibold text-foreground">{t('keyLabel')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code
              className="select-all break-all rounded-control bg-muted px-3 py-2 font-mono text-body text-foreground"
              data-testid="license-key"
            >
              {keyValue}
            </code>
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={copy}>
              <Copy className="mr-1.5 h-3.5 w-3.5" aria-hidden />
              {copied === 'yes' ? t('copied') : t('copy')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11"
              onClick={() => {
                setKeyValue(null);
                setCopied(null);
              }}
            >
              {t('hideKey')}
            </Button>
          </div>
          {copied === 'failed' ? (
            <p className="text-caption text-destructive" role="alert">
              {t('copyFailed')}
            </p>
          ) : null}
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          disabled={!usable || !online || revealing}
          onClick={() => (item.keyShown ? void show() : setConfirming(true))}
        >
          {revealing && !confirming ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <KeyRound className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          )}
          {revealing && !confirming ? t('showingKey') : t('showKey')}
        </Button>
      )}

      {error && !confirming && !refundOpen ? (
        <p className="text-caption text-destructive" role="alert">
          {t(`errors.${error}`)}
        </p>
      ) : null}

      <Modal
        open={confirming}
        onOpenChange={(open) => (!open && !revealing ? setConfirming(false) : undefined)}
      >
        <ModalContent size="sm" closeLabel={t('confirm.close')}>
          <ModalHeader>
            <ModalTitle>{t('confirm.title')}</ModalTitle>
            <ModalDescription>{t('confirm.body')}</ModalDescription>
          </ModalHeader>
          <ModalBody>
            {error ? (
              <p className="text-caption text-destructive" role="alert">
                {t(`errors.${error}`)}
              </p>
            ) : !online ? (
              <p className="text-caption text-muted-foreground" role="status">
                {t('errors.offline')}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={revealing}
              onClick={() => setConfirming(false)}
            >
              {t('confirm.cancel')}
            </Button>
            <Button
              className="min-h-11"
              disabled={revealing || !online}
              onClick={() => void show()}
            >
              {revealing ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : null}
              {revealing ? t('showingKey') : t('confirm.confirm')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <Modal
        open={refundOpen}
        onOpenChange={(open) => (!open && !refunding ? setRefundOpen(false) : undefined)}
      >
        <ModalContent size="sm" closeLabel={t('confirm.close')}>
          <ModalHeader>
            <ModalTitle>{t('refund.title')}</ModalTitle>
            <ModalDescription>{t('refund.body')}</ModalDescription>
          </ModalHeader>
          <ModalBody>
            {error ? (
              <p className="text-caption text-destructive" role="alert">
                {t(`errors.${error}`)}
              </p>
            ) : !online ? (
              <p className="text-caption text-muted-foreground" role="status">
                {t('errors.offline')}
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              disabled={refunding}
              onClick={() => setRefundOpen(false)}
            >
              {t('refund.cancel')}
            </Button>
            <Button
              className="min-h-11"
              disabled={refunding || !online || error === 'refundNotAllowed'}
              onClick={() => void refund()}
            >
              {refunding ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : null}
              {refunding ? t('refund.refunding') : t('refund.confirm')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}
