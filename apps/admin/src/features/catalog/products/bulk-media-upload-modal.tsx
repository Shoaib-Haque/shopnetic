'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import {
  UploadCloud,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  X,
  FileImage,
  FileVideo,
  Loader2,
  Plus,
} from 'lucide-react';
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
  Button,
  cn,
} from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import {
  detectMediaFileType,
  isValidMediaFileType,
  MEDIA_MAX_COUNT_PER_PRODUCT,
  MEDIA_MAX_FILE_SIZE_BYTES,
  MEDIA_VIDEO_MAX_DURATION_SECONDS,
  MEDIA_VIDEO_MAX_DIMENSION,
  type MediaAsset,
} from '@shopnetic/contracts';
import {
  createProductMedia,
  generatePosterCandidatesApi,
  requestUploadUrl,
  uploadFileToPresignedUrl,
} from './api';
import { SmallPhotoNote, type PhotoSize } from './small-photo-note';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { readVideoMetadata } from './product-media-dialog';

const MAX_BATCH_SIZE = 20;
const CONCURRENT_UPLOADS = 3;

export function deriveAltFromFilename(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  const raw = dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
  const clean = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export type BulkItemStatus = 'queued' | 'uploading' | 'saving' | 'success' | 'failed';

export interface BulkUploadQueueItem {
  id: string;
  file: File;
  previewUrl: string | null;
  kind: 'image' | 'video';
  mimeType: string;
  sizeBytes: number;
  status: BulkItemStatus;
  progressPercent: number;
  errorMessage?: string | undefined;
  /** Known once the preview has loaded. */
  photoSize?: PhotoSize | undefined;
  createdAsset?: MediaAsset | undefined;
}

export interface BulkMediaUploadModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string;
  currentMediaCount: number;
  onAssetCreated: (asset: MediaAsset) => void;
}

export function BulkMediaUploadModal({
  open,
  onOpenChange,
  productId,
  currentMediaCount,
  onAssetCreated,
}: BulkMediaUploadModalProps) {
  const t = useTranslations('catalog');
  const [items, setItems] = useState<BulkUploadQueueItem[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [batchWarning, setBatchWarning] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<BulkUploadQueueItem[]>([]);
  itemsRef.current = items;

  const remainingSlots = Math.max(0, MEDIA_MAX_COUNT_PER_PRODUCT - currentMediaCount);
  const maxAllowed = Math.min(MAX_BATCH_SIZE, remainingSlots);

  // Clean up object URLs on unmount or item cleanup
  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) {
        if (item.previewUrl && typeof window !== 'undefined' && URL.revokeObjectURL) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
    };
  }, []);

  // Reset when dialog opens fresh
  useEffect(() => {
    if (open) {
      setItems([]);
      setBatchWarning(null);
      setDragActive(false);
    }
  }, [open]);

  const updateItem = useCallback((id: string, patch: Partial<BulkUploadQueueItem>) => {
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  // Process a single file in the queue
  const processItem = useCallback(
    async (item: BulkUploadQueueItem) => {
      try {
        updateItem(item.id, { status: 'uploading', progressPercent: 0, errorMessage: undefined });

        // 1. Preflight size check
        if (item.file.size > MEDIA_MAX_FILE_SIZE_BYTES) {
          throw new AdminApiError('MEDIA_FILE_TOO_LARGE', 413);
        }

        // 2. Preflight magic bytes check
        const headerBuffer = await item.file.slice(0, 64).arrayBuffer();
        const headerSlice = new Uint8Array(headerBuffer);
        const detected = detectMediaFileType(headerSlice);
        if (!detected || !isValidMediaFileType(headerSlice, detected.kind)) {
          throw new AdminApiError('MEDIA_TYPE_INVALID', 415);
        }

        // 3. Preflight video duration & resolution check
        let durationS: number | undefined;
        if (detected.kind === 'video') {
          try {
            const meta = await readVideoMetadata(item.file);
            if (meta.duration > MEDIA_VIDEO_MAX_DURATION_SECONDS) {
              throw new AdminApiError('MEDIA_VIDEO_DURATION_EXCEEDED', 422);
            }
            if (
              meta.width > 0 &&
              meta.height > 0 &&
              Math.max(meta.width, meta.height) > MEDIA_VIDEO_MAX_DIMENSION
            ) {
              throw new AdminApiError('MEDIA_VIDEO_RESOLUTION_EXCEEDED', 422);
            }
            if (meta.duration > 0) {
              durationS = Math.round(meta.duration);
            }
          } catch (err) {
            if (err instanceof AdminApiError) throw err;
            // Otherwise let server/worker probe
          }
        }

        // 4. Request presigned upload URL
        const presigned = await requestUploadUrl({
          fileName: item.file.name,
          contentType: detected.mimeType,
          ownerType: 'product',
          ownerId: productId,
        });

        // 5. Upload file to presigned URL
        await uploadFileToPresignedUrl(presigned.uploadUrl, item.file, (percent) => {
          updateItem(item.id, { progressPercent: percent });
        });

        // 6. Transition to saving
        updateItem(item.id, { status: 'saving', progressPercent: 100 });

        // Try candidate posters for video
        let posterKey: string | undefined;
        let posterCandidates: string[] | undefined;
        if (detected.kind === 'video') {
          try {
            const candidatesRes = await generatePosterCandidatesApi(presigned.fileKey);
            if (candidatesRes?.candidates?.[0]) {
              posterKey = candidatesRes.candidates[0].key;
              posterCandidates = candidatesRes.candidates.map((c) => c.key);
            }
          } catch {
            // Worker validation will auto-generate candidates if omitted
          }
        }

        // 7. Create catalog media asset
        const altText = deriveAltFromFilename(item.file.name);
        const created = await createProductMedia(productId, {
          kind: detected.kind,
          fileKey: presigned.fileKey,
          posterKey,
          posterCandidates,
          alt: altText ? { en: altText } : undefined,
          durationS,
          ...itemsRef.current.find((i) => i.id === item.id)?.photoSize,
          status: detected.kind === 'video' ? 'pending' : 'active',
        });

        updateItem(item.id, {
          status: 'success',
          progressPercent: 100,
          createdAsset: created,
        });
        onAssetCreated(created);
      } catch (err) {
        const code = err instanceof AdminApiError ? err.code : undefined;
        const msg = t(catalogErrorKey(code));
        updateItem(item.id, {
          status: 'failed',
          errorMessage: msg,
        });
      }
    },
    [onAssetCreated, productId, t, updateItem],
  );

  // Queue runner with concurrency limit
  useEffect(() => {
    const uploadingCount = items.filter(
      (i) => i.status === 'uploading' || i.status === 'saving',
    ).length;
    if (uploadingCount >= CONCURRENT_UPLOADS) return;

    const availableSlots = CONCURRENT_UPLOADS - uploadingCount;
    const queuedItems = items.filter((i) => i.status === 'queued').slice(0, availableSlots);

    for (const item of queuedItems) {
      void processItem(item);
    }
  }, [items, processItem]);

  const addFilesToQueue = (fileList: FileList | File[]) => {
    setBatchWarning(null);
    const rawFiles = Array.from(fileList);
    if (rawFiles.length === 0) return;

    const currentNonFailed = items.filter((i) => i.status !== 'failed').length;
    const availableToQueue = Math.max(0, maxAllowed - currentNonFailed);

    if (availableToQueue <= 0) {
      setBatchWarning(t('products.media.bulk.batchCappedWarning', { count: maxAllowed }));
      return;
    }

    const filesToQueue = rawFiles.slice(0, availableToQueue);
    if (rawFiles.length > availableToQueue) {
      setBatchWarning(t('products.media.bulk.batchCappedWarning', { count: availableToQueue }));
    }

    const newItems: BulkUploadQueueItem[] = filesToQueue.map((file, idx) => {
      const isVid = file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name);
      const isImg =
        file.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|gif)$/i.test(file.name);
      let previewUrl: string | null = null;
      if (isImg && typeof window !== 'undefined' && URL.createObjectURL) {
        try {
          previewUrl = URL.createObjectURL(file);
        } catch {
          // ignore preview error
        }
      }

      return {
        id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl,
        kind: isVid ? 'video' : 'image',
        mimeType: file.type || (isVid ? 'video/mp4' : 'image/jpeg'),
        sizeBytes: file.size,
        status: 'queued',
        progressPercent: 0,
      };
    });

    setItems((prev) => [...prev, ...newItems]);
  };

  const handleRetryItem = (id: string) => {
    updateItem(id, { status: 'queued', errorMessage: undefined, progressPercent: 0 });
  };

  const handleRetryAllFailed = () => {
    setItems((prev) =>
      prev.map((item) =>
        item.status === 'failed'
          ? { ...item, status: 'queued', errorMessage: undefined, progressPercent: 0 }
          : item,
      ),
    );
  };

  const handleRemoveItem = (id: string) => {
    const item = items.find((i) => i.id === id);
    if (item?.previewUrl && typeof window !== 'undefined' && URL.revokeObjectURL) {
      URL.revokeObjectURL(item.previewUrl);
    }
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleClose = () => {
    const isActivelyUploading = items.some(
      (i) => i.status === 'uploading' || i.status === 'saving',
    );
    if (isActivelyUploading) {
      setConfirmClose(true);
      return;
    }
    onOpenChange(false);
  };

  const completedCount = items.filter((i) => i.status === 'success').length;
  const failedCount = items.filter((i) => i.status === 'failed').length;
  const activeCount = items.filter((i) => i.status === 'uploading' || i.status === 'saving').length;
  const queuedCount = items.filter((i) => i.status === 'queued').length;
  const isAllSettled = items.length > 0 && activeCount === 0 && queuedCount === 0;

  return (
    <>
      <Modal
        open={open}
        onOpenChange={(next: boolean) => (next ? onOpenChange(true) : handleClose())}
      >
        <ModalContent className="max-w-2xl max-h-[88vh] flex flex-col">
          <ModalHeader>
            <ModalTitle>{t('products.media.bulk.title')}</ModalTitle>
            <ModalDescription>{t('products.media.bulk.description')}</ModalDescription>
          </ModalHeader>

          <ModalBody className="flex-1 overflow-y-auto space-y-4 pr-1">
            {batchWarning && (
              <div
                className="rounded-md border border-amber-500/20 bg-amber-500/10 p-2.5 text-xs font-medium text-amber-600 dark:text-amber-400"
                role="alert"
              >
                {batchWarning}
              </div>
            )}

            {/* Dropzone */}
            {items.length === 0 ? (
              <div
                role="button"
                tabIndex={0}
                data-testid="bulk-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragActive(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragActive(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setDragActive(false);
                  if (e.dataTransfer.files) {
                    addFilesToQueue(e.dataTransfer.files);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={cn(
                  'flex flex-col items-center justify-center p-8 border-2 border-dashed rounded-lg transition-colors cursor-pointer text-center',
                  dragActive
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50 bg-muted/20 hover:bg-muted/30',
                )}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp,image/avif,image/gif,video/mp4,video/webm"
                  data-testid="bulk-file-input"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      addFilesToQueue(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <div className="size-12 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-3">
                  <UploadCloud className="size-6" />
                </div>
                <p className="text-sm font-semibold">{t('products.media.bulk.dropzoneTitle')}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  {t('products.media.bulk.dropzoneHint', { max: maxAllowed })}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Compact Add-More Bar if below cap */}
                {items.length < maxAllowed && (
                  <div className="flex items-center justify-between p-2.5 rounded-lg border border-dashed border-border bg-muted/20">
                    <p className="text-xs text-muted-foreground">
                      {items.length} / {maxAllowed} files selected
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="gap-1.5 h-8 text-xs"
                    >
                      <Plus className="size-3.5" />
                      Add more files
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept="image/png,image/jpeg,image/webp,image/avif,image/gif,video/mp4,video/webm"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) {
                          addFilesToQueue(e.target.files);
                        }
                        e.target.value = '';
                      }}
                    />
                  </div>
                )}

                {/* Queue Summary & Overall Status */}
                <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
                  <span>
                    {t('products.media.bulk.queueSummary', {
                      completed: completedCount,
                      total: items.length,
                    })}
                  </span>
                  {failedCount > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleRetryAllFailed}
                      className="h-6 text-xs text-destructive hover:text-destructive gap-1 px-1.5"
                    >
                      <RotateCw className="size-3" />
                      {t('products.media.bulk.retryAll')}
                    </Button>
                  )}
                </div>

                {/* Queue List Items */}
                <div className="space-y-2">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      data-testid={`bulk-item-${item.id}`}
                      className={cn(
                        'flex items-center gap-3 p-2.5 rounded-md border text-sm transition-colors',
                        item.status === 'failed'
                          ? 'border-destructive/30 bg-destructive/5'
                          : item.status === 'success'
                            ? 'border-border bg-card'
                            : 'border-border bg-muted/20',
                      )}
                    >
                      {/* Thumbnail / Icon */}
                      <div className="size-11 rounded border border-border bg-muted/40 shrink-0 overflow-hidden flex items-center justify-center">
                        {item.previewUrl ? (
                          <img
                            src={item.previewUrl}
                            alt=""
                            className="size-full object-cover"
                            onLoad={({ currentTarget: img }) =>
                              updateItem(item.id, {
                                photoSize: { width: img.naturalWidth, height: img.naturalHeight },
                              })
                            }
                          />
                        ) : item.kind === 'video' ? (
                          <FileVideo className="size-5 text-muted-foreground" />
                        ) : (
                          <FileImage className="size-5 text-muted-foreground" />
                        )}
                      </div>

                      {/* Info & Progress */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-xs truncate" title={item.file.name}>
                            {item.file.name}
                          </p>
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border border-border bg-muted/40 uppercase shrink-0">
                            {item.kind}
                          </span>
                          <span className="text-[11px] text-muted-foreground shrink-0">
                            {formatBytes(item.sizeBytes)}
                          </span>
                        </div>

                        <SmallPhotoNote {...item.photoSize} />

                        {/* Status feedback & progress bar */}
                        {item.status === 'uploading' && (
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-primary transition-all duration-150"
                                style={{ width: `${item.progressPercent}%` }}
                              />
                            </div>
                            <span className="text-[10px] font-mono text-muted-foreground">
                              {item.progressPercent}%
                            </span>
                          </div>
                        )}

                        {item.status === 'saving' && (
                          <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Loader2 className="size-3 animate-spin text-primary" />
                            <span>{t('products.media.bulk.statusSaving')}…</span>
                          </div>
                        )}

                        {item.status === 'failed' && (
                          <p className="mt-1 text-xs text-destructive flex items-center gap-1 font-medium">
                            <AlertCircle className="size-3 shrink-0" />
                            <span className="truncate">
                              {item.errorMessage || t('products.media.form.uploadFailed')}
                            </span>
                          </p>
                        )}
                      </div>

                      {/* Right Action / Status Badge */}
                      <div className="shrink-0 flex items-center gap-1.5">
                        {item.status === 'queued' && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-muted text-muted-foreground">
                            {t('products.media.bulk.statusQueued')}
                          </span>
                        )}
                        {item.status === 'uploading' && (
                          <Loader2 className="size-4 animate-spin text-primary" />
                        )}
                        {item.status === 'success' && (
                          <span className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                            <CheckCircle2 className="size-4" />
                            {t('products.media.bulk.statusDone')}
                          </span>
                        )}
                        {item.status === 'failed' && (
                          <>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRetryItem(item.id)}
                              className="size-7 p-0 text-muted-foreground hover:text-foreground"
                              title={t('products.media.bulk.retry')}
                            >
                              <RotateCw className="size-3.5" />
                              <span className="sr-only">{t('products.media.bulk.retry')}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRemoveItem(item.id)}
                              className="size-7 p-0 text-muted-foreground hover:text-destructive"
                            >
                              <X className="size-3.5" />
                              <span className="sr-only">Remove</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </ModalBody>

          <ModalFooter className="flex items-center justify-between border-t border-border pt-3">
            <div className="text-xs text-muted-foreground">
              {isAllSettled && failedCount === 0 && (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  {t('products.media.bulk.allCompleted', { count: completedCount })}
                </span>
              )}
              {isAllSettled && failedCount > 0 && (
                <span>
                  {t('products.media.bulk.partialCompleted', {
                    success: completedCount,
                    failed: failedCount,
                  })}
                </span>
              )}
            </div>

            <Button
              type="button"
              variant={isAllSettled ? 'primary' : 'outline'}
              onClick={handleClose}
            >
              {isAllSettled ? t('products.media.bulk.done') : t('products.media.bulk.close')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <ConfirmDialog
        open={confirmClose}
        onOpenChange={setConfirmClose}
        title={t('products.media.bulk.confirmCloseTitle')}
        message={t('products.media.bulk.confirmCloseDesc')}
        confirmLabel={t('products.media.bulk.confirmCloseAction')}
        cancelLabel={t('products.media.bulk.cancel')}
        tone="danger"
        onConfirm={() => {
          setConfirmClose(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
