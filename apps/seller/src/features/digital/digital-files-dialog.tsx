'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  DIGITAL_FILE_TYPES,
  DIGITAL_MAX_FILES_PER_OFFER,
  digitalFileProblem,
  type DigitalFile,
  type DigitalOffer,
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
import { FileUp, RefreshCw, Trash2, X } from 'lucide-react';
import { DigitalApiError, fetchDigitalOffer, removeDigitalFile, uploadDigitalFile } from './api';
import { DigitalReviewLine } from './digital-review-line';
import { digitalErrorKey } from './errors';

const ACCEPT = Object.keys(DIGITAL_FILE_TYPES)
  .map((ext) => `.${ext}`)
  .join(',');
/** While a file is being checked, look again this often. */
const POLL_MS = 10_000;

interface Upload {
  id: string;
  file: File;
  replacesFileId?: string;
  progress: number;
  error: string | null;
  controller: AbortController | null;
}

export interface DigitalFilesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offerId: string;
  title: string;
  /** Staff switch (DG-D4): without it the seller can look but not change. */
  allowed: boolean;
  onChanged?: (offer: DigitalOffer) => void;
}

function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** plan/51 DG1 A2/A3: upload, replace and remove the files of a digital offer. */
export function DigitalFilesDialog({
  open,
  onOpenChange,
  offerId,
  title,
  allowed,
  onChanged,
}: DigitalFilesDialogProps) {
  const t = useTranslations('offers.digital');
  const [offer, setOffer] = useState<DigitalOffer | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const addInput = useRef<HTMLInputElement | null>(null);
  const replaceInput = useRef<HTMLInputElement | null>(null);
  const replaceTarget = useRef<string | null>(null);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoadError(null);
      try {
        const next = await fetchDigitalOffer(offerId);
        setOffer(next);
        setLoadError(null);
        onChangedRef.current?.(next);
      } catch (err) {
        if (!quiet) setLoadError(digitalErrorKey(err));
      }
    },
    [offerId],
  );

  useEffect(() => {
    if (!open) return;
    setOffer(null);
    setUploads([]);
    void load();
  }, [open, load]);

  const checking = offer?.files.some((f) => f.scanStatus === 'waiting') ?? false;
  useEffect(() => {
    if (!open || !checking) return;
    const timer = setInterval(() => void load(true), POLL_MS);
    return () => clearInterval(timer);
  }, [open, checking, load]);

  const patch = (id: string, change: Partial<Upload>): void =>
    setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...change } : u)));

  const run = async (upload: Upload): Promise<void> => {
    const controller = new AbortController();
    patch(upload.id, { controller, error: null, progress: 0 });
    try {
      await uploadDigitalFile(offerId, upload.file, {
        ...(upload.replacesFileId ? { replacesFileId: upload.replacesFileId } : {}),
        onProgress: (progress) => patch(upload.id, { progress }),
        signal: controller.signal,
      });
      setUploads((list) => list.filter((u) => u.id !== upload.id));
      notify.saved(t('files.uploaded', { name: upload.file.name }));
      await load(true);
    } catch (err) {
      const aborted = err instanceof DigitalApiError && err.code === 'ABORTED';
      patch(upload.id, {
        controller: null,
        error: aborted ? t('files.cancelled') : t(digitalErrorKey(err)),
      });
    }
  };

  const start = (files: FileList | null, replacesFileId?: string): void => {
    if (!files || files.length === 0) return;
    const live = offer?.files.length ?? 0;
    const room = replacesFileId ? 1 : DIGITAL_MAX_FILES_PER_OFFER - live - uploads.length;
    const picked = [...files];
    if (picked.length > room) {
      notify.error(t('errors.DIGITAL_FILE_LIMIT', { max: DIGITAL_MAX_FILES_PER_OFFER }));
    }
    for (const file of picked.slice(0, Math.max(0, room))) {
      const problem = digitalFileProblem({
        name: file.name,
        mime: file.type || 'application/octet-stream',
        sizeBytes: file.size,
      });
      if (problem) {
        notify.error(
          t(problem === 'type' ? 'files.badType' : 'files.badSize', { name: file.name }),
        );
        continue;
      }
      const upload: Upload = {
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        file,
        ...(replacesFileId ? { replacesFileId } : {}),
        progress: 0,
        error: null,
        controller: null,
      };
      setUploads((list) => [...list, upload]);
      void run(upload);
    }
  };

  const remove = async (file: DigitalFile): Promise<void> => {
    if (removing) return;
    setRemoving(file.id);
    try {
      await removeDigitalFile(offerId, file.id);
      notify.saved(t('files.removed', { name: file.name }));
      await load(true);
    } catch (err) {
      notify.error(t(digitalErrorKey(err)));
    } finally {
      setRemoving(null);
    }
  };

  const statusBadge = (file: DigitalFile) =>
    file.scanStatus === 'clean' ? (
      <StatusBadge tone="success">{t('files.ready')}</StatusBadge>
    ) : file.scanStatus === 'refused' ? (
      <StatusBadge tone="danger">{t('files.refused')}</StatusBadge>
    ) : (
      <StatusBadge tone="warning" className="gap-1">
        <Spinner className="h-3 w-3" />
        {t('files.checking')}
      </StatusBadge>
    );

  const uploading = uploads.some((u) => u.controller !== null);

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl">
        <ModalHeader>
          <ModalTitle>{t('files.title')}</ModalTitle>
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
          ) : !offer ? (
            <div className="space-y-2" aria-busy="true" aria-label={t('loading')}>
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <>
              <DigitalReviewLine offer={offer} />
              {!allowed ? (
                <p className="text-xs text-muted-foreground">{t('notAllowedLine')}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t('files.rules', { max: DIGITAL_MAX_FILES_PER_OFFER })}
              </p>
              {offer.files.length === 0 && uploads.length === 0 ? (
                <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                  {t('files.empty')}
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-md border">
                  {offer.files.map((file) => (
                    <li key={file.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{file.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {sizeText(file.sizeBytes)} · {t('files.version', { n: file.version })}
                        </p>
                      </div>
                      {statusBadge(file)}
                      {allowed ? (
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 gap-1 px-2"
                            disabled={uploading}
                            onClick={() => {
                              replaceTarget.current = file.id;
                              replaceInput.current?.click();
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            {t('files.replace')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 gap-1 px-2 text-destructive"
                            disabled={removing !== null}
                            aria-busy={removing === file.id}
                            onClick={() => void remove(file)}
                          >
                            {removing === file.id ? (
                              <Spinner className="h-3.5 w-3.5" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                            {t('files.remove')}
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                  {uploads.map((u) => (
                    <li key={u.id} className="space-y-1.5 px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm">{u.file.name}</p>
                        {u.controller ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 px-2"
                            onClick={() => u.controller?.abort()}
                          >
                            <X className="h-3.5 w-3.5" />
                            {t('files.cancel')}
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7"
                              onClick={() => void run(u)}
                            >
                              {t('tryAgain')}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7"
                              onClick={() => setUploads((l) => l.filter((x) => x.id !== u.id))}
                            >
                              {t('files.dismiss')}
                            </Button>
                          </>
                        )}
                      </div>
                      {u.error ? (
                        <p className="text-xs text-destructive">{u.error}</p>
                      ) : (
                        <div
                          className="h-1.5 overflow-hidden rounded bg-muted"
                          role="progressbar"
                          aria-valuenow={u.progress}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={t('files.uploading', { name: u.file.name })}
                        >
                          <div
                            className="h-full bg-primary transition-all"
                            style={{ width: `${u.progress}%` }}
                          />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <input
            ref={addInput}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            data-testid="digital-file-input"
            onChange={(e) => {
              start(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={replaceInput}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              start(e.target.files, replaceTarget.current ?? undefined);
              e.target.value = '';
            }}
          />
        </ModalBody>
        <ModalFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('close')}
          </Button>
          {allowed && offer ? (
            <Button
              className="gap-2"
              disabled={offer.files.length + uploads.length >= DIGITAL_MAX_FILES_PER_OFFER}
              onClick={() => addInput.current?.click()}
            >
              <FileUp className="h-4 w-4" />
              {t('files.add')}
            </Button>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
