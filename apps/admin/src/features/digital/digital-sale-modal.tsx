'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import {
  DIGITAL_STAFF_NOTE_MAX,
  DIGITAL_STAFF_NOTE_MIN,
  type AdminDigitalSaleDetail,
} from '@shopnetic/contracts';
import {
  Button,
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
  Spinner,
  notify,
} from '@shopnetic/ui';
import { addDigitalDownloads, getDigitalSale, setDigitalSaleBlocked } from './api';
import { DigitalSaleStatusBadge } from './badges';
import { digitalSaleErrorKey } from './errors';

const ALL_FILES = '__all__';
const textareaCls =
  'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

type Action = 'downloads' | 'block' | 'unblock';

export interface DigitalSaleModalProps {
  accessId: string | null;
  onOpenChange: (open: boolean) => void;
  onChanged: (sale: AdminDigitalSaleDetail) => void;
}

/** plan/51 DG5 E1 (DG-T54 to DG-T56): the access log, more downloads, block with a note. */
export function DigitalSaleModal({ accessId, onOpenChange, onChanged }: DigitalSaleModalProps) {
  const t = useTranslations('catalog.digital');
  const format = useFormatter();
  const noteId = useId();
  const fileId = useId();
  const [sale, setSale] = useState<AdminDigitalSaleDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [fileRootId, setFileRootId] = useState<string>(ALL_FILES);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestNo = useRef(0);

  const load = async (id: string): Promise<void> => {
    const no = ++requestNo.current;
    setLoadError(null);
    try {
      const fresh = await getDigitalSale(id);
      if (no === requestNo.current) setSale(fresh);
    } catch (err: unknown) {
      if (no === requestNo.current) setLoadError(t(digitalSaleErrorKey(err)));
    }
  };

  useEffect(() => {
    setSale(null);
    setAction(null);
    setNote('');
    setError(null);
    setFileRootId(ALL_FILES);
    if (accessId) void load(accessId);
  }, [accessId]);

  if (!accessId) return null;

  const date = (iso: string): string =>
    format.dateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' });

  const submit = async (): Promise<void> => {
    if (!sale || !action || busy) return;
    if (note.trim().length < DIGITAL_STAFF_NOTE_MIN) {
      setError(t('sales.detail.noteTooShort', { min: DIGITAL_STAFF_NOTE_MIN }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = { expectedUpdatedAt: sale.updatedAt, note: note.trim() };
      const updated =
        action === 'downloads'
          ? await addDigitalDownloads(sale.id, {
              ...body,
              fileRootId: fileRootId === ALL_FILES ? null : fileRootId,
            })
          : await setDigitalSaleBlocked(sale.id, action === 'block', body);
      setSale(updated);
      onChanged(updated);
      setAction(null);
      setNote('');
      notify.saved(
        t(
          action === 'downloads'
            ? 'sales.detail.added'
            : action === 'block'
              ? 'sales.detail.blocked'
              : 'sales.detail.unblocked',
        ),
      );
    } catch (err: unknown) {
      setError(t(digitalSaleErrorKey(err)));
    } finally {
      setBusy(false);
    }
  };

  const reload = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    await load(accessId);
    setBusy(false);
  };

  const confirmLabel =
    action === 'downloads'
      ? t('sales.detail.confirmAdd')
      : action === 'block'
        ? t('sales.detail.confirmBlock')
        : t('sales.detail.confirmUnblock');

  return (
    <Modal open onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl">
        <ModalHeader>
          <ModalTitle>{sale?.title ?? t('sales.title')}</ModalTitle>
          <ModalDescription>
            {sale
              ? `${t(`sales.kind.${sale.kind}`)} · ${t('sales.unit', { n: sale.unitNo })} · ${t('sales.detail.order', { number: sale.orderNumber })}`
              : null}
          </ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          {loadError ? (
            <div
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
              role="alert"
            >
              <span>{loadError}</span>
              <Button variant="outline" size="sm" onClick={() => void load(accessId)}>
                {t('sales.detail.reload')}
              </Button>
            </div>
          ) : !sale ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-5 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <DigitalSaleStatusBadge status={sale.status} />
                <span className="text-xs text-muted-foreground">
                  {t('sales.detail.seller', { name: sale.sellerName })} ·{' '}
                  {t('sales.detail.buyer', { email: sale.buyerEmail })}
                </span>
              </div>
              <dl className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                <dd>{t('sales.detail.released', { date: date(sale.releasedAt) })}</dd>
                <dd>
                  {sale.endsAt
                    ? t('sales.detail.endsAt', { date: date(sale.endsAt) })
                    : t('sales.detail.noEnd')}
                </dd>
                <dd>
                  {sale.firstUsedAt
                    ? t('sales.detail.firstUsed', { date: date(sale.firstUsedAt) })
                    : t('sales.detail.notUsed')}
                </dd>
              </dl>
              {sale.status === 'blocked' && sale.statusNote ? (
                <p className="text-xs">
                  {t('sales.detail.blockedNote', { note: sale.statusNote })}
                </p>
              ) : null}
              {sale.chargebackOpen ? (
                <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                  {t('sales.detail.chargeback')}
                </p>
              ) : null}

              {sale.kind === 'key' ? (
                <section className="space-y-1">
                  {sale.keyLast4 ? (
                    <p className="text-sm">{t('sales.detail.key', { last4: sale.keyLast4 })}</p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">{t('sales.detail.keyHidden')}</p>
                </section>
              ) : (
                <section className="space-y-2">
                  <h3 className="text-sm font-semibold">{t('sales.detail.files')}</h3>
                  <ul className="divide-y divide-border rounded-md border">
                    {sale.files.map((f) => (
                      <li
                        key={f.rootId}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <span className="truncate text-sm">{f.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {t('sales.detail.downloadsLeft', { count: f.downloadsLeft })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {action ? (
                <div className="space-y-2 rounded-md border p-3">
                  {action === 'downloads' && sale.files.length > 1 ? (
                    <div className="space-y-1">
                      <label htmlFor={fileId} className="text-sm font-medium">
                        {t('sales.detail.addDownloadsFor')}
                      </label>
                      <Select value={fileRootId} onValueChange={setFileRootId} disabled={busy}>
                        <SelectTrigger id={fileId}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={ALL_FILES}>{t('sales.detail.allFiles')}</SelectItem>
                          {sale.files.map((f) => (
                            <SelectItem key={f.rootId} value={f.rootId}>
                              {f.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                  <label htmlFor={noteId} className="text-sm font-medium">
                    {t('sales.detail.noteLabel')}
                  </label>
                  <textarea
                    id={noteId}
                    className={textareaCls}
                    rows={3}
                    maxLength={DIGITAL_STAFF_NOTE_MAX}
                    value={note}
                    disabled={busy}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t('sales.detail.notePlaceholder')}
                  />
                  <p className="text-right text-xs text-muted-foreground">
                    {note.length}/{DIGITAL_STAFF_NOTE_MAX}
                  </p>
                </div>
              ) : null}

              {error ? (
                <div
                  className="flex flex-wrap items-center gap-2 text-sm text-destructive"
                  role="alert"
                >
                  <span>{error}</span>
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => void reload()}>
                    {t('sales.detail.reload')}
                  </Button>
                </div>
              ) : null}

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{t('sales.detail.log')}</h3>
                {sale.events.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t('sales.detail.logEmpty')}</p>
                ) : (
                  <ol className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border">
                    {sale.events.map((e) => (
                      <li key={e.id} className="space-y-0.5 px-3 py-2 text-xs">
                        <p>
                          <span className="font-medium">{t(`sales.detail.event.${e.kind}`)}</span>
                          {e.fileName ? ` · ${e.fileName}` : null}
                        </p>
                        <p className="text-muted-foreground">
                          {date(e.at)} · {t(`sales.detail.by.${e.actorType}`)}
                          {e.actorEmail ? ` (${e.actorEmail})` : null}
                        </p>
                        {e.note ? <p>{e.note}</p> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('sales.detail.close')}
          </Button>
          {sale && action ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setAction(null)}>
                {t('sales.detail.cancel')}
              </Button>
              <Button
                variant={action === 'block' ? 'destructive' : 'primary'}
                disabled={busy || note.trim().length < DIGITAL_STAFF_NOTE_MIN}
                onClick={() => void submit()}
              >
                {busy ? <Spinner className="mr-1 h-3.5 w-3.5" /> : null}
                {confirmLabel}
              </Button>
            </>
          ) : sale ? (
            <>
              {sale.kind === 'file' && sale.status === 'active' ? (
                <Button variant="outline" onClick={() => setAction('downloads')}>
                  {t('sales.detail.addDownloads')}
                </Button>
              ) : null}
              {sale.status === 'active' ? (
                <Button variant="destructive" onClick={() => setAction('block')}>
                  {t('sales.detail.block')}
                </Button>
              ) : null}
              {sale.status === 'blocked' ? (
                <Button
                  disabled={sale.chargebackOpen}
                  title={sale.chargebackOpen ? t('sales.detail.chargeback') : undefined}
                  onClick={() => setAction('unblock')}
                >
                  {t('sales.detail.unblock')}
                </Button>
              ) : null}
            </>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
