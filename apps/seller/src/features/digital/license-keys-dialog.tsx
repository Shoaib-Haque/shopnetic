'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import {
  DIGITAL_KEYS_PER_ADD,
  parseLicenseKeyLines,
  type AddLicenseKeysResult,
  type DigitalOffer,
  type LicenseKeyList,
  type LicenseKeyRow,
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
  Skeleton,
  Spinner,
  StatusBadge,
  notify,
} from '@shopnetic/ui';
import { FileText, KeyRound } from 'lucide-react';
import { addLicenseKeys, fetchDigitalOffer, fetchLicenseKeys, withdrawLicenseKey } from './api';
import { DigitalReviewLine } from './digital-review-line';
import { digitalErrorKey } from './errors';

/** Imported key files are read in the browser; larger files are refused. */
const MAX_IMPORT_BYTES = 512 * 1024;

export interface LicenseKeysDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offerId: string;
  title: string;
  allowed: boolean;
  onChanged?: (offer: DigitalOffer) => void;
}

/** plan/51 DG1 A4: paste or import keys; the list shows only their last 4 characters. */
export function LicenseKeysDialog({
  open,
  onOpenChange,
  offerId,
  title,
  allowed,
  onChanged,
}: LicenseKeysDialogProps) {
  const t = useTranslations('offers.digital');
  const locale = useLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const [offer, setOffer] = useState<DigitalOffer | null>(null);
  const [keys, setKeys] = useState<LicenseKeyList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [result, setResult] = useState<AddLicenseKeysResult | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const importInput = useRef<HTMLInputElement | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [o, k] = await Promise.all([fetchDigitalOffer(offerId), fetchLicenseKeys(offerId)]);
      setOffer(o);
      setKeys(k);
      onChangedRef.current?.(o);
    } catch (err) {
      setLoadError(digitalErrorKey(err));
    }
  }, [offerId]);

  useEffect(() => {
    if (!open) return;
    setOffer(null);
    setKeys(null);
    setText('');
    setResult(null);
    void load();
  }, [open, load]);

  const preview = text.trim() ? parseLicenseKeyLines(text) : null;
  const canAdd = allowed && !adding && preview !== null && preview.ok && preview.keys.length > 0;

  const add = async (): Promise<void> => {
    if (!canAdd) return;
    setAdding(true);
    setResult(null);
    try {
      const res = await addLicenseKeys(offerId, text);
      setResult(res);
      setText('');
      notify.saved(t('keys.added', { count: res.added }));
      await load();
    } catch (err) {
      notify.error(t(digitalErrorKey(err)));
    } finally {
      setAdding(false);
    }
  };

  const importFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES || !/\.(txt|csv)$/i.test(file.name)) {
      notify.error(t('keys.importBad'));
      return;
    }
    setText(await file.text());
    setResult(null);
  };

  const withdraw = async (key: LicenseKeyRow): Promise<void> => {
    if (withdrawing) return;
    setWithdrawing(key.id);
    try {
      await withdrawLicenseKey(offerId, key.id);
      notify.saved(t('keys.withdrawn', { last4: key.last4 }));
      await load();
    } catch (err) {
      notify.error(t(digitalErrorKey(err)));
    } finally {
      setWithdrawing(null);
    }
  };

  const more = async (): Promise<void> => {
    if (!keys?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await fetchLicenseKeys(offerId, { cursor: keys.nextCursor });
      setKeys({ ...next, items: [...keys.items, ...next.items] });
    } catch (err) {
      notify.error(t(digitalErrorKey(err)));
    } finally {
      setLoadingMore(false);
    }
  };

  const tone = (status: LicenseKeyRow['status']) =>
    status === 'free' ? 'success' : status === 'withdrawn' ? 'neutral' : 'warning';

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl">
        <ModalHeader>
          <ModalTitle>{t('keys.title')}</ModalTitle>
          <ModalDescription>{title}</ModalDescription>
        </ModalHeader>
        <ModalBody className="space-y-4">
          {loadError ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
              <p>{t(loadError)}</p>
              <Button variant="outline" size="sm" className="mt-2" onClick={() => void load()}>
                {t('tryAgain')}
              </Button>
            </div>
          ) : !offer || !keys ? (
            <div className="space-y-2" aria-busy="true" aria-label={t('loading')}>
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              <DigitalReviewLine offer={offer} />
              <div className="flex flex-wrap gap-2 text-xs">
                {(['free', 'held', 'sold', 'withdrawn'] as const).map((s) => (
                  <StatusBadge key={s} tone={tone(s)}>
                    {t(`keys.count.${s}`, { count: keys.counts[s] })}
                  </StatusBadge>
                ))}
              </div>
              {allowed ? (
                <div className="space-y-2">
                  <label htmlFor="digital-keys" className="text-sm font-medium">
                    {t('keys.pasteLabel')}
                  </label>
                  <textarea
                    id="digital-keys"
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      setResult(null);
                    }}
                    rows={5}
                    disabled={adding}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder={t('keys.pastePlaceholder')}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="flex-1 text-xs text-muted-foreground">
                      {preview === null
                        ? t('keys.rules', { max: DIGITAL_KEYS_PER_ADD })
                        : preview.ok
                          ? t('keys.preview', {
                              count: preview.keys.length,
                              tooLong: preview.tooLong.length,
                            })
                          : t(preview.reason === 'too_many' ? 'keys.tooMany' : 'keys.none', {
                              max: DIGITAL_KEYS_PER_ADD,
                            })}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1"
                      disabled={adding}
                      onClick={() => importInput.current?.click()}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      {t('keys.import')}
                    </Button>
                    <Button
                      size="sm"
                      className="gap-1"
                      disabled={!canAdd}
                      onClick={() => void add()}
                    >
                      {adding ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <KeyRound className="h-3.5 w-3.5" />
                      )}
                      {t('keys.add')}
                    </Button>
                  </div>
                  <input
                    ref={importInput}
                    type="file"
                    accept=".txt,.csv,text/plain,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      void importFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t('notAllowedLine')}</p>
              )}
              {result ? (
                <div
                  className="space-y-1 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs"
                  role="status"
                >
                  <p>{t('keys.added', { count: result.added })}</p>
                  {result.duplicates.length > 0 ? (
                    <p>
                      {t('keys.duplicates', {
                        list: result.duplicates
                          .map((d) => t('keys.lineKey', { line: d.line, last4: d.last4 }))
                          .join(', '),
                      })}
                    </p>
                  ) : null}
                  {result.tooLong.length > 0 ? (
                    <p>{t('keys.tooLongLines', { lines: result.tooLong.join(', ') })}</p>
                  ) : null}
                </div>
              ) : null}
              {keys.items.length === 0 ? (
                <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {t('keys.empty')}
                </p>
              ) : (
                <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border">
                  {keys.items.map((key) => (
                    <li key={key.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <span className="flex-1 font-mono">•••• {key.last4}</span>
                      <span className="hidden text-xs text-muted-foreground sm:inline">
                        {dateFormat.format(new Date(key.createdAt))}
                      </span>
                      <StatusBadge tone={tone(key.status)}>
                        {t(`keys.status.${key.status}`)}
                      </StatusBadge>
                      {allowed && key.status === 'free' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2"
                          disabled={withdrawing !== null}
                          aria-busy={withdrawing === key.id}
                          onClick={() => void withdraw(key)}
                        >
                          {withdrawing === key.id ? <Spinner className="h-3.5 w-3.5" /> : null}
                          {t('keys.withdraw')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {keys.nextCursor ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void more()}
                >
                  {loadingMore ? <Spinner className="h-3.5 w-3.5" /> : null}
                  {t('keys.more')}
                </Button>
              ) : null}
            </>
          )}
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
