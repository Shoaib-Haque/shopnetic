'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Controller, useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit2,
  ExternalLink,
  FileCheck,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize,
  Pencil,
  Play,
  Plus,
  Star,
  Tag,
  Trash2,
  Upload,
  UploadCloud,
  X,
  ZoomIn,
} from 'lucide-react';
import { ImageMagnifier } from './image-magnifier';
import { OptionValueCombobox } from './option-value-combobox';
import { BulkMediaUploadModal } from './bulk-media-upload-modal';
import { MediaBackgroundControl } from './media-background-control';
import { SmallPhotoNote, type PhotoSize } from './small-photo-note';
import {
  deriveProductCoverMedia,
  deriveVariantLeadMediaMap,
  detectMediaFileType,
  getMediaKindFromKey,
  objectKeySchema,
  resolveMediaUrl,
  MEDIA_VIDEO_MAX_DURATION_SECONDS,
  MEDIA_VIDEO_MAX_DIMENSION,
  MEDIA_MAX_COUNT_PER_PRODUCT,
  isInternalStorageKey,
  type CategoryMediaRules,
  type CreateMediaRequest,
  type MediaAsset,
  type OptionType,
  type Product,
  type ProductOption,
  type UpdateMediaRequest,
} from '@shopnetic/contracts';
import {
  Button,
  Checkbox,
  cn,
  Field,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  notify,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  StatusBadge,
  ResponsiveImage,
  DUMMY_MEDIA_PLACEHOLDER,
} from '@shopnetic/ui';
import { ConfirmDialog } from '@/components/crud/confirm-dialog';
import { copyToClipboard } from '@/lib/clipboard';
import { AdminApiError } from '@/features/admin-api/client';
import { catalogErrorKey } from '@/features/catalog/error-copy';
import { integerKeyDownHandler, integerPasteHandler } from '@/lib/numeric-input';
import { listOptionTypesPage } from '@/features/catalog/option-types/api';
import {
  abortUpload,
  createProductMedia,
  deleteMedia,
  deleteMediaTag,
  generatePosterCandidatesApi,
  getCategoryMediaRules,
  getMedia,
  listProductMedia,
  listProductOptions,
  putMediaTag,
  reorderProductMedia,
  requestUploadUrl,
  updateMedia,
  uploadFileToPresignedUrl,
} from './api';

// ── Sub-modal: Media Form Modal (Add / Edit) ──────────────────────────────────

const STORAGE_PUBLIC_BASE_URL = process.env.NEXT_PUBLIC_STORAGE_PUBLIC_BASE_URL;

export function getFriendlyMediaLabel(fileKey?: string | null): string {
  if (!fileKey) return '';
  let path = fileKey;
  if (/^https?:\/\//i.test(path)) {
    try {
      const parsed = new URL(path);
      try {
        path = decodeURIComponent(parsed.pathname);
      } catch {
        path = parsed.pathname;
      }
    } catch {
      // Keep path as is
    }
  }
  const segments = path.split('/').filter(Boolean);
  const last = segments[segments.length - 1] ?? path;
  const match = /^\d+-[a-f0-9]+-(.+)$/i.exec(last);
  return match?.[1] ?? last;
}

interface MediaFormModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  productId: string;
  asset: MediaAsset | null;
  onSaved: (asset: MediaAsset) => void;
  readOnly?: boolean;
  onConflict?: () => void;
}

export function buildMediaFormSchema(initialAsset?: MediaAsset | null) {
  return z
    .object({
      kind: z.enum(['image', 'video']),
      fileKey: z
        .string()
        .trim()
        .min(1, 'products.media.form.err.fileKeyRequired')
        .max(1024, 'products.media.form.err.fileKeyInvalid')
        .refine(
          (v) =>
            Boolean(initialAsset && v.trim() === initialAsset.fileKey.trim()) ||
            objectKeySchema.safeParse(v).success,
          'products.media.form.err.fileKeyInvalid',
        ),
      posterKey: z
        .string()
        .trim()
        .max(1024, 'products.media.form.err.posterKeyInvalid')
        .refine(
          (v) =>
            !v.trim() ||
            Boolean(initialAsset && v.trim() === (initialAsset.posterKey ?? '').trim()) ||
            objectKeySchema.safeParse(v).success,
          'products.media.form.err.posterKeyInvalid',
        )
        .optional()
        .or(z.literal('')),
      alt: z
        .string()
        .trim()
        .max(200, 'products.media.form.err.altTooLong')
        .optional()
        .or(z.literal('')),
      imageType: z.enum(['main', 'infographic', 'lifestyle', 'size_chart', 'none']).optional(),
      durationS: z
        .string()
        .trim()
        .refine(
          (v) =>
            v === '' ||
            (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= MEDIA_VIDEO_MAX_DURATION_SECONDS),
          'products.media.form.err.durationInvalid',
        )
        .optional()
        .or(z.literal('')),
      status: z.enum(['active', 'pending', 'rejected']),
    })
    .superRefine((data, ctx) => {
      if (data.kind === 'video' && (!data.posterKey || !data.posterKey.trim())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'products.media.form.err.posterKeyRequired',
          path: ['posterKey'],
        });
      }
      if (data.imageType === 'main' && data.status !== 'active') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'products.media.form.err.mainRequiresActive',
          path: ['imageType'],
        });
      }
    });
}

export const mediaFormSchema = buildMediaFormSchema();
export type MediaFormValues = z.infer<typeof mediaFormSchema>;

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
}

export function readVideoMetadata(file: File): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('URL' in window) || !URL.createObjectURL) {
      resolve({ duration: 0, width: 0, height: 0 });
      return;
    }
    const video = document.createElement('video');
    video.preload = 'metadata';
    let objectUrl = '';
    try {
      objectUrl = URL.createObjectURL(file);
    } catch (err) {
      reject(err);
      return;
    }
    video.src = objectUrl;

    const cleanup = () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      video.removeAttribute('src');
      video.load();
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const width = video.videoWidth || 0;
      const height = video.videoHeight || 0;
      cleanup();
      resolve({ duration, width, height });
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Failed to load video metadata'));
    };
  });
}

export async function readVideoDuration(file: File): Promise<number> {
  const meta = await readVideoMetadata(file);
  return meta.duration;
}

function MediaFormModal({
  open,
  onOpenChange,
  productId,
  asset,
  onSaved,
  readOnly = false,
  onConflict,
}: MediaFormModalProps) {
  const t = useTranslations('catalog');
  const tAdmin = useTranslations('admin');
  const isEdit = asset !== null;

  const schema = useMemo(() => buildMediaFormSchema(asset), [asset]);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    watch,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<MediaFormValues>({
    resolver: zodResolver(schema),
    mode: 'onSubmit',
    reValidateMode: 'onSubmit',
    defaultValues: {
      kind: 'image',
      fileKey: '',
      posterKey: '',
      alt: '',
      imageType: 'none',
      durationS: '',
      status: 'active',
    },
  });

  const watchKind = watch('kind');
  const selectedKind = watchKind;
  const watchFileKey = watch('fileKey');
  const isInternalKey = isInternalStorageKey(watchFileKey);
  const watchPosterKey = watch('posterKey');
  const watchAlt = watch('alt') ?? '';

  function fieldError(field: Path<MediaFormValues>): string | undefined {
    const err = errors[field];
    if (!err) return undefined;
    return err.message?.startsWith('products.') ? t(err.message) : err.message;
  }

  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [currentUpdatedAt, setCurrentUpdatedAt] = useState<string | undefined>(asset?.updatedAt);
  const [copiedKey, setCopiedKey] = useState(false);
  const uploadedTempKeyRef = useRef<string | null>(null);
  const uncommittedKeysRef = useRef<Set<string>>(new Set());
  const candidateKeysRef = useRef<Set<string>>(new Set());
  const autoClearedImageTypeRef = useRef<
    'main' | 'infographic' | 'lifestyle' | 'size_chart' | null
  >(null);
  const clearedVideoFieldsRef = useRef<{
    fileKey: string;
    posterKey: string;
    durationS: string;
  } | null>(null);
  const clearedImageFieldsRef = useRef<{
    fileKey: string;
  } | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [photoSize, setPhotoSize] = useState<PhotoSize | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [isFileUploaded, setIsFileUploaded] = useState(false);
  const [isPosterUploaded, setIsPosterUploaded] = useState(false);
  const [posterCandidates, setPosterCandidates] = useState<Array<{ key: string; url: string }>>([]);
  const [isGeneratingCandidates, setIsGeneratingCandidates] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isAutomatedRejection =
    isEdit && asset?.status === 'rejected' && asset?.rejectionReason !== 'admin_manual';

  const isReplacementFileRequired = isAutomatedRejection && !isFileUploaded;

  const abortAllUncommitted = useCallback(() => {
    const keysToAbort = [
      ...Array.from(uncommittedKeysRef.current),
      ...Array.from(candidateKeysRef.current),
    ];
    uncommittedKeysRef.current.clear();
    candidateKeysRef.current.clear();
    if (uploadedTempKeyRef.current) {
      if (!keysToAbort.includes(uploadedTempKeyRef.current)) {
        keysToAbort.push(uploadedTempKeyRef.current);
      }
      uploadedTempKeyRef.current = null;
    }
    if (keysToAbort.length > 0) {
      Promise.allSettled(keysToAbort.map((k) => abortUpload(k))).catch(() => {});
    }
  }, []);

  const clearStagedFile = useCallback(
    (options?: { resetToSaved?: boolean; abortPrevious?: boolean }) => {
      if (options?.abortPrevious) {
        abortAllUncommitted();
      }
      setSelectedFile(null);
      setFilePreview(null);
      setPhotoSize(null);
      setUploadProgress(null);
      setUploadError(null);
      setFormError(null);
      setIsFileUploaded(false);
      setIsGeneratingCandidates(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      clearedVideoFieldsRef.current = null;
      clearedImageFieldsRef.current = null;

      if (options?.resetToSaved && isEdit && asset) {
        setValue('kind', asset.kind, { shouldValidate: false, shouldDirty: false });
        setValue('fileKey', asset.fileKey, { shouldValidate: false, shouldDirty: false });
        setValue('posterKey', asset.posterKey || '', { shouldValidate: false, shouldDirty: false });
        setValue('durationS', asset.durationS != null ? String(asset.durationS) : '', {
          shouldValidate: false,
          shouldDirty: false,
        });
        if (asset.kind === 'video' && asset.posterCandidates && asset.posterCandidates.length > 0) {
          setPosterCandidates(
            asset.posterCandidates.map((key, i) => ({
              key,
              url: asset.posterCandidateUrls?.[i] || resolveMediaUrl(key, STORAGE_PUBLIC_BASE_URL),
            })),
          );
        } else {
          setPosterCandidates([]);
        }
      } else {
        setPosterCandidates([]);
        setValue('fileKey', '', { shouldValidate: false, shouldDirty: true });
        setValue('posterKey', '', { shouldValidate: false, shouldDirty: true });
        setValue('durationS', '', { shouldValidate: false, shouldDirty: true });
      }
    },
    [abortAllUncommitted, isEdit, asset, setValue],
  );

  const handleFileUpload = async (file: File) => {
    // Clean up any previously staged uncommitted uploads/candidates and reset staged fields
    clearStagedFile({ resetToSaved: isEdit, abortPrevious: true });

    if (file.size > 50 * 1024 * 1024) {
      setUploadError(t('products.media.form.fileTooBig'));
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFile(null);
      return;
    }

    const buffer = await file.slice(0, 64).arrayBuffer();
    const detected = detectMediaFileType(new Uint8Array(buffer));
    if (!detected) {
      setUploadError(t('products.media.form.invalidFileType'));
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFile(null);
      return;
    }

    if (detected.kind === 'video') {
      try {
        const meta = await readVideoMetadata(file);
        if (meta.duration > MEDIA_VIDEO_MAX_DURATION_SECONDS) {
          setUploadError(
            t('products.media.form.videoDurationExceeded', {
              duration: Math.round(meta.duration),
            }),
          );
          if (fileInputRef.current) fileInputRef.current.value = '';
          setSelectedFile(null);
          return;
        }
        if (
          meta.width > 0 &&
          meta.height > 0 &&
          Math.max(meta.width, meta.height) > MEDIA_VIDEO_MAX_DIMENSION
        ) {
          setUploadError(t('errors.mediaVideoResolutionExceeded'));
          if (fileInputRef.current) fileInputRef.current.value = '';
          setSelectedFile(null);
          return;
        }
        if (meta.duration > 0) {
          setValue('durationS', String(Math.round(meta.duration)), {
            shouldValidate: true,
            shouldDirty: true,
          });
        }
      } catch {
        // If client-side metadata extraction fails, proceed and let server validate
      }
    }

    setSelectedFile(file);
    setValue('kind', detected.kind, { shouldValidate: true });

    if (detected.kind === 'image') {
      if (typeof window !== 'undefined' && 'URL' in window && URL.createObjectURL) {
        try {
          const previewUrl = URL.createObjectURL(file);
          setFilePreview(previewUrl);
        } catch {
          // ignore in environments without object URL
        }
      }
    } else {
      setFilePreview(null);
    }

    setIsUploading(true);
    setUploadProgress(0);
    try {
      const presigned = await requestUploadUrl({
        fileName: file.name,
        contentType: detected.mimeType,
        ownerType: 'product',
        ownerId: productId,
      });

      await uploadFileToPresignedUrl(presigned.uploadUrl, file, (percent) => {
        setUploadProgress(percent);
      });

      uploadedTempKeyRef.current = presigned.fileKey;
      uncommittedKeysRef.current.add(presigned.fileKey);
      setValue('fileKey', presigned.fileKey, { shouldValidate: true, shouldDirty: true });
      setIsFileUploaded(true);
      setUploadProgress(100);
      notify.saved(t('products.media.form.uploadSuccess'));

      if (detected.kind === 'video') {
        setIsGeneratingCandidates(true);
        generatePosterCandidatesApi(presigned.fileKey)
          ?.then((res) => {
            if (res.candidates && res.candidates.length > 0) {
              setPosterCandidates(res.candidates);
              for (const c of res.candidates) {
                candidateKeysRef.current.add(c.key);
              }
              const currentPoster = watch('posterKey');
              if (!currentPoster) {
                setValue('posterKey', res.candidates[0]!.key, {
                  shouldValidate: true,
                  shouldDirty: true,
                });
              }
            }
          })
          .catch(() => {
            // Non-blocking: admin can still enter manual poster URL
          })
          .finally(() => {
            setIsGeneratingCandidates(false);
          });
      }
    } catch (err) {
      if (err instanceof AdminApiError) {
        setUploadError(t(catalogErrorKey(err.code)));
      } else {
        setUploadError(t('products.media.form.uploadFailed'));
      }
      setUploadProgress(null);
    } finally {
      setIsUploading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (filePreview && typeof window !== 'undefined' && 'URL' in window && URL.revokeObjectURL) {
        URL.revokeObjectURL(filePreview);
      }
    };
  }, [filePreview]);

  function requestClose(next: boolean): void {
    if (!next && isDirty && !isSubmitting && !readOnly) {
      setConfirmDiscard(true);
      return;
    }
    if (!next) {
      abortAllUncommitted();
    }
    onOpenChange(next);
  }

  useEffect(() => {
    setSelectedFile(null);
    setFilePreview(null);
    setUploadProgress(null);
    setUploadError(null);
    setIsUploading(false);
    setDragActive(false);
    setIsFileUploaded(false);
    setIsPosterUploaded(false);
    setCurrentUpdatedAt(asset?.updatedAt);
    autoClearedImageTypeRef.current = null;
    clearedVideoFieldsRef.current = null;
    clearedImageFieldsRef.current = null;

    if (!open) {
      setPosterCandidates([]);
      setIsGeneratingCandidates(false);
      reset({
        kind: 'image',
        fileKey: '',
        posterKey: '',
        alt: '',
        imageType: 'none',
        durationS: '',
        status: 'active',
      });
      setFormError(null);
      setConfirmDiscard(false);
      return;
    }

    if (asset) {
      reset({
        kind: asset.kind,
        fileKey: asset.fileKey,
        posterKey: asset.posterKey || '',
        alt: asset.alt?.en ?? '',
        imageType: asset.imageType ?? 'none',
        durationS: asset.durationS != null ? String(asset.durationS) : '',
        status: asset.status,
      });

      if (asset.kind === 'video') {
        if (asset.posterCandidates && asset.posterCandidates.length > 0) {
          setPosterCandidates(
            asset.posterCandidates.map((key, i) => ({
              key,
              url: asset.posterCandidateUrls?.[i] || resolveMediaUrl(key, STORAGE_PUBLIC_BASE_URL),
            })),
          );
        } else if (
          asset.fileKey &&
          !asset.fileKey.startsWith('http://') &&
          !asset.fileKey.startsWith('https://')
        ) {
          setIsGeneratingCandidates(true);
          generatePosterCandidatesApi(asset.fileKey)
            ?.then((res) => {
              if (res.candidates && res.candidates.length > 0) {
                setPosterCandidates(res.candidates);
              }
            })
            .catch(() => {})
            .finally(() => {
              setIsGeneratingCandidates(false);
            });
        } else {
          setPosterCandidates([]);
        }
      } else {
        setPosterCandidates([]);
        setIsGeneratingCandidates(false);
      }
    } else {
      setPosterCandidates([]);
      setIsGeneratingCandidates(false);
      reset({
        kind: 'image',
        fileKey: '',
        posterKey: '',
        alt: '',
        imageType: 'none',
        durationS: '',
        status: 'active',
      });
    }
    setFormError(null);
    setConfirmDiscard(false);
  }, [open, asset, reset]);

  const onValidSubmit = async (data: MediaFormValues) => {
    if (uploadError) {
      return;
    }

    if (isReplacementFileRequired) {
      return;
    }

    if (readOnly) {
      onOpenChange(false);
      return;
    }

    if (isEdit && !isDirty) {
      onOpenChange(false);
      return;
    }

    setFormError(null);

    const cleanFileKey = data.fileKey.trim();
    const cleanPosterKey = data.posterKey?.trim() || '';
    const imageTypeVal =
      data.kind === 'image' && data.imageType && data.imageType !== 'none' ? data.imageType : null;

    // Only of the file uploaded here, not of a key typed by hand.
    const uploadedSize = cleanFileKey === uploadedTempKeyRef.current ? photoSize : null;

    try {
      if (isEdit && asset) {
        const req: UpdateMediaRequest = {
          ...uploadedSize,
          ...(cleanFileKey !== asset.fileKey.trim() ? { fileKey: cleanFileKey } : {}),
          ...(cleanPosterKey !== (asset.posterKey ?? '').trim()
            ? { posterKey: cleanPosterKey || null }
            : {}),
          ...(posterCandidates.length > 0
            ? { posterCandidates: posterCandidates.map((c) => c.key) }
            : {}),
          alt: data.alt?.trim() ? { en: data.alt.trim() } : null,
          imageType: imageTypeVal,
          durationS: data.durationS ? Number(data.durationS) : null,
          status: data.status,
          expectedUpdatedAt: currentUpdatedAt,
        };
        const updated = await updateMedia(asset.id, req);
        uncommittedKeysRef.current.clear();
        candidateKeysRef.current.clear();
        uploadedTempKeyRef.current = null;
        onSaved(updated);
        notify.saved(t('products.media.toast.updated'));
        onOpenChange(false);
      } else {
        const req: CreateMediaRequest = {
          ...uploadedSize,
          kind: data.kind,
          fileKey: cleanFileKey,
          posterKey: cleanPosterKey || null,
          ...(posterCandidates.length > 0
            ? { posterCandidates: posterCandidates.map((c) => c.key) }
            : {}),
          alt: data.alt?.trim() ? { en: data.alt.trim() } : undefined,
          imageType: imageTypeVal ?? undefined,
          durationS: data.durationS ? Number(data.durationS) : undefined,
          status: data.kind === 'video' ? 'pending' : 'active',
        };
        const created = await createProductMedia(productId, req);
        uncommittedKeysRef.current.clear();
        candidateKeysRef.current.clear();
        uploadedTempKeyRef.current = null;
        onSaved(created);
        notify.saved(t('products.media.toast.added'));
        onOpenChange(false);
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'CONFLICT') {
        onConflict?.();
        if (isEdit && asset) {
          try {
            const fresh = await getMedia(asset.id);
            if (fresh) {
              setCurrentUpdatedAt(fresh.updatedAt);
              if (fresh.status === 'rejected') {
                setValue('status', 'rejected');
                setFormError(t('products.media.form.assetRejectedNotice'));
                return;
              }
              notify.error(t('products.media.toast.conflictRefreshed'));
              return;
            }
          } catch {
            // fall through to error banner
          }
        }
      }
      if (
        err instanceof AdminApiError &&
        err.code === 'VALIDATION_ERROR' &&
        err.details?.errors?.length
      ) {
        let hasFieldErrors = false;
        for (const issue of err.details.errors) {
          const fieldName = issue.field as Path<MediaFormValues>;
          if (
            fieldName === 'fileKey' ||
            fieldName === 'posterKey' ||
            fieldName === 'alt' ||
            fieldName === 'durationS' ||
            fieldName === 'imageType' ||
            fieldName === 'status'
          ) {
            hasFieldErrors = true;
            let msg = issue.message;
            if (issue.field === 'fileKey') {
              msg = t('products.media.form.err.fileKeyInvalid');
            } else if (issue.field === 'posterKey') {
              msg = t('products.media.form.err.posterKeyInvalid');
            } else if (issue.field === 'alt') {
              msg = t('products.media.form.err.altTooLong');
            } else if (issue.field === 'durationS') {
              msg = t('products.media.form.err.durationInvalid');
            }
            setError(fieldName, {
              type: 'server',
              message: msg,
            });
          }
        }
        if (hasFieldErrors) {
          setFormError(t(catalogErrorKey('VALIDATION_ERROR')));
          return;
        }
      }
      setFormError(t(catalogErrorKey(err instanceof AdminApiError ? err.code : undefined)));
    }
  };

  const isDropzoneError =
    Boolean(uploadError) ||
    Boolean(
      formError &&
        (formError.includes('Invalid or unsupported') ||
          formError.includes('exceeds the maximum duration') ||
          formError.includes('exceeds the 1080p limit') ||
          formError.includes('resolution exceeds') ||
          formError.includes('file key already exists') ||
          formError.includes('media file not found') ||
          formError.includes('file content does not match') ||
          formError.includes('file extension does not match') ||
          formError.includes('prohibited or inappropriate') ||
          formError.includes('50MB')),
    );

  return (
    <>
      <Modal open={open} onOpenChange={requestClose}>
        <ModalContent className="max-w-md max-h-[85vh] flex flex-col">
          <form
            onSubmit={handleSubmit(onValidSubmit)}
            noValidate
            className="flex min-h-0 flex-1 flex-col"
          >
            <ModalHeader className="shrink-0 border-b border-border pb-4">
              <ModalTitle>
                {isEdit ? t('products.media.form.editTitle') : t('products.media.form.addTitle')}
              </ModalTitle>
              <ModalDescription>{t('products.media.dialogSubtitle')}</ModalDescription>
            </ModalHeader>

            <ModalBody className="min-h-0 flex-1 overflow-y-auto py-4">
              {(watch('status') === 'rejected' || isReplacementFileRequired) && (
                <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive flex items-start gap-2.5">
                  <AlertCircle className="size-5 shrink-0 text-destructive mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold">{t('products.media.form.statusRejected')}</p>
                    <p className="text-xs mt-0.5 text-destructive/90">
                      {asset?.rejectionReason === 'admin_manual' ||
                      (asset?.status !== 'rejected' && watch('status') === 'rejected')
                        ? t('products.media.form.assetRejectedManualNotice')
                        : asset?.rejectionReason === 'content_moderation'
                          ? t('products.media.form.assetRejectedContentNotice')
                          : t('products.media.form.assetRejectedNotice')}
                    </p>
                  </div>
                </div>
              )}

              <fieldset
                disabled={isSubmitting || isUploading || readOnly}
                className="flex flex-col gap-4 border-0 p-0 m-0 min-w-0"
              >
                {/* Kind Selector */}
                {!isEdit && (
                  <Field label={t('products.media.form.kind')} htmlFor="media-kind">
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant={selectedKind === 'image' ? 'primary' : 'outline'}
                        size="sm"
                        disabled={
                          readOnly || isFileUploaded || Boolean(selectedFile) || isUploading
                        }
                        onClick={() => {
                          setUploadError(null);
                          setFormError(null);
                          setPosterCandidates([]);
                          if (watchKind !== 'image') {
                            setValue('kind', 'image', { shouldValidate: true, shouldDirty: true });
                            const currentFileKey = watch('fileKey') || '';
                            const inferred = getMediaKindFromKey(currentFileKey);
                            if (inferred === 'video') {
                              clearedVideoFieldsRef.current = {
                                fileKey: currentFileKey,
                                posterKey: watch('posterKey') || '',
                                durationS: watch('durationS') || '',
                              };
                              setValue('fileKey', '', { shouldValidate: false });
                              setValue('posterKey', '', { shouldValidate: false });
                              setValue('durationS', '', { shouldValidate: false });
                            } else if (clearedImageFieldsRef.current && !currentFileKey) {
                              setValue('fileKey', clearedImageFieldsRef.current.fileKey, {
                                shouldValidate: true,
                                shouldDirty: true,
                              });
                              clearedImageFieldsRef.current = null;
                            }
                          }
                        }}
                        className="flex-1 gap-1.5"
                      >
                        <ImageIcon className="size-4" />
                        {t('products.media.kindImage')}
                      </Button>
                      <Button
                        type="button"
                        variant={selectedKind === 'video' ? 'primary' : 'outline'}
                        size="sm"
                        disabled={
                          readOnly || isFileUploaded || Boolean(selectedFile) || isUploading
                        }
                        onClick={() => {
                          setUploadError(null);
                          setFormError(null);
                          setPosterCandidates([]);
                          if (watchKind !== 'video') {
                            setValue('kind', 'video', { shouldValidate: true, shouldDirty: true });
                            const currentFileKey = watch('fileKey') || '';
                            const inferred = getMediaKindFromKey(currentFileKey);
                            if (inferred === 'image') {
                              clearedImageFieldsRef.current = {
                                fileKey: currentFileKey,
                              };
                              setValue('fileKey', '', { shouldValidate: false });
                            } else if (clearedVideoFieldsRef.current && !currentFileKey) {
                              setValue('fileKey', clearedVideoFieldsRef.current.fileKey, {
                                shouldValidate: true,
                                shouldDirty: true,
                              });
                              setValue('posterKey', clearedVideoFieldsRef.current.posterKey, {
                                shouldValidate: true,
                                shouldDirty: true,
                              });
                              setValue('durationS', clearedVideoFieldsRef.current.durationS, {
                                shouldValidate: true,
                                shouldDirty: true,
                              });
                              clearedVideoFieldsRef.current = null;
                            }
                          }
                        }}
                        className="flex-1 gap-1.5"
                      >
                        <Film className="size-4" />
                        {t('products.media.kindVideo')}
                      </Button>
                    </div>
                    {(isFileUploaded || Boolean(selectedFile)) && (
                      <p className="text-xs text-muted-foreground mt-1">
                        {t('products.media.form.kindLockedHint')}
                      </p>
                    )}
                  </Field>
                )}

                {/* Direct File Upload Dropzone */}
                {!readOnly && (
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">
                      {t('products.media.form.uploadMode')}
                    </label>
                    <div
                      data-testid="media-file-dropzone"
                      onDragEnter={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragActive(true);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragActive(false);
                        const files = e.dataTransfer.files;
                        if (files && files.length > 1) {
                          clearStagedFile({ resetToSaved: isEdit, abortPrevious: true });
                          setUploadError(t('products.media.form.singleFileOnly'));
                          return;
                        }
                        const file = files?.[0];
                        if (file) void handleFileUpload(file);
                      }}
                      onClick={() => {
                        if (!isUploading) fileInputRef.current?.click();
                      }}
                      className={cn(
                        'relative flex flex-col items-center justify-center p-4 border-2 border-dashed rounded-lg transition-colors cursor-pointer text-center',
                        uploadError || (formError && isDropzoneError)
                          ? 'border-destructive bg-destructive/5'
                          : dragActive
                            ? 'border-primary bg-primary/5'
                            : 'border-border hover:border-primary/50 bg-muted/20 hover:bg-muted/30',
                        isUploading && 'pointer-events-none opacity-80',
                      )}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        data-testid="media-file-input"
                        accept={
                          watchKind === 'video'
                            ? 'video/mp4,video/webm'
                            : 'image/png,image/jpeg,image/webp,image/avif,image/gif'
                        }
                        className="sr-only"
                        onChange={(e) => {
                          const files = e.target.files;
                          if (files && files.length > 1) {
                            clearStagedFile({ resetToSaved: isEdit, abortPrevious: true });
                            setUploadError(t('products.media.form.singleFileOnly'));
                            e.target.value = '';
                            return;
                          }
                          const file = files?.[0];
                          if (file) void handleFileUpload(file);
                          e.target.value = '';
                        }}
                      />
                      {selectedFile ? (
                        <div className="flex items-center gap-3 w-full">
                          {filePreview ? (
                            <img
                              src={filePreview}
                              alt="Upload preview"
                              onLoad={({ currentTarget: img }) =>
                                setPhotoSize({ width: img.naturalWidth, height: img.naturalHeight })
                              }
                              className="size-10 rounded object-cover border border-border shrink-0"
                            />
                          ) : (
                            <div className="size-10 rounded bg-muted flex items-center justify-center shrink-0">
                              <FileCheck className="size-5 text-primary" />
                            </div>
                          )}
                          <div className="flex-1 min-w-0 text-left">
                            <p className="text-xs font-medium text-foreground truncate">
                              {selectedFile.name}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {(selectedFile.size / 1024 / 1024).toFixed(2)} MB
                            </p>
                            <SmallPhotoNote {...photoSize} />
                            {uploadProgress !== null && (
                              <div className="mt-1 flex items-center gap-2">
                                <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                  <div
                                    className="h-full bg-primary transition-all duration-200"
                                    style={{ width: `${uploadProgress}%` }}
                                  />
                                </div>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  {uploadProgress}%
                                </span>
                              </div>
                            )}
                          </div>
                          {!isUploading && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="size-7 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                              onClick={(e) => {
                                e.stopPropagation();
                                clearStagedFile({ resetToSaved: isEdit, abortPrevious: true });
                              }}
                              title={t('products.media.form.removeFile')}
                              aria-label={t('products.media.form.removeFile')}
                            >
                              <X className="size-4" />
                            </Button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-1.5 py-1">
                          <Upload className="size-6 text-muted-foreground" />
                          <p className="text-xs font-medium text-foreground">
                            {t('products.media.form.dropzoneTitle')}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {watchKind === 'video'
                              ? t('products.media.form.dropzoneHintVideo')
                              : t('products.media.form.dropzoneHintImage')}
                          </p>
                        </div>
                      )}
                    </div>
                    {uploadError && (
                      <p className="text-xs text-destructive font-medium mt-1.5" role="alert">
                        {uploadError}
                      </p>
                    )}
                    {!uploadError && formError && isDropzoneError && (
                      <p className="text-xs text-destructive font-medium mt-1.5" role="alert">
                        {formError}
                      </p>
                    )}
                  </div>
                )}

                {!readOnly && (
                  <div className="relative flex py-1 items-center">
                    <div className="flex-grow border-t border-border/60" />
                    <span className="shrink mx-2 text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                      or
                    </span>
                    <div className="flex-grow border-t border-border/60" />
                  </div>
                )}

                {/* File Key / URL */}
                <Field
                  label={t('products.media.form.fileKey')}
                  action={
                    isInternalKey && !readOnly ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          if (watchFileKey) {
                            const inputEl = document.getElementById(
                              'media-file-key',
                            ) as HTMLInputElement | null;
                            if (inputEl) {
                              inputEl.focus();
                              inputEl.select();
                            }
                            const ok = await copyToClipboard(watchFileKey);
                            if (ok) {
                              setCopiedKey(true);
                              notify.saved(t('products.media.form.copiedKey'));
                              setTimeout(() => setCopiedKey(false), 2000);
                            } else {
                              if (inputEl) {
                                inputEl.focus();
                                inputEl.select();
                              }
                              notify.error(t('products.media.form.copyManualPrompt'));
                            }
                          }
                        }}
                        className="size-5 p-0 text-muted-foreground hover:text-foreground"
                        title={
                          copiedKey
                            ? t('products.media.form.copiedShort')
                            : t('products.media.form.copyKey')
                        }
                        aria-label={
                          copiedKey
                            ? t('products.media.form.copiedShort')
                            : t('products.media.form.copyKey')
                        }
                      >
                        {copiedKey ? (
                          <Check className="size-3.5 text-success" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                      </Button>
                    ) : undefined
                  }
                  htmlFor="media-file-key"
                  hint={
                    isInternalKey
                      ? t('products.media.form.readOnlyInternalKeyHint')
                      : isFileUploaded
                        ? t('products.media.form.fileKeyLockedHint')
                        : undefined
                  }
                  error={fieldError('fileKey')}
                >
                  <Input
                    id="media-file-key"
                    {...register('fileKey', {
                      onChange: () => {
                        clearedVideoFieldsRef.current = null;
                        clearedImageFieldsRef.current = null;
                      },
                    })}
                    placeholder={t('products.media.form.fileKeyPlaceholder')}
                    invalid={Boolean(errors.fileKey)}
                    readOnly={readOnly || isFileUploaded || isInternalKey}
                    tabIndex={isFileUploaded || isInternalKey ? -1 : undefined}
                    className={cn(
                      (readOnly || isFileUploaded || isInternalKey) &&
                        'bg-muted/50 text-muted-foreground cursor-not-allowed select-all',
                    )}
                  />
                </Field>

                {/* Suggested Poster Candidates & Poster Key (Videos only) */}
                {selectedKind === 'video' && (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-sm font-medium">
                          {t('products.media.form.posterCandidatesTitle')}
                        </label>
                        {isGeneratingCandidates && (
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground animate-pulse">
                            <Loader2 className="size-3 animate-spin" />
                            {t('products.media.form.posterCandidatesGenerating')}
                          </span>
                        )}
                      </div>

                      {posterCandidates.length > 0 && (
                        <div
                          className="grid grid-cols-3 gap-2"
                          data-testid="poster-candidates-grid"
                        >
                          {posterCandidates.map((cand, idx) => {
                            const isSelected = watchPosterKey === cand.key;
                            return (
                              <button
                                key={cand.key}
                                type="button"
                                disabled={readOnly}
                                onClick={() => {
                                  setValue('posterKey', cand.key, {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  });
                                }}
                                className={cn(
                                  'group relative aspect-video w-full rounded-md overflow-hidden border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-ring bg-muted/40 text-left cursor-pointer',
                                  isSelected
                                    ? 'border-primary ring-2 ring-primary/30 shadow-sm'
                                    : 'border-border/60 hover:border-primary/50',
                                )}
                                title={
                                  isSelected
                                    ? t('products.media.form.posterCandidatesSelected')
                                    : t('products.media.form.posterCandidatesSelect')
                                }
                                aria-label={`Poster frame candidate ${idx + 1}`}
                              >
                                <img
                                  src={cand.url}
                                  alt={`Candidate frame ${idx + 1}`}
                                  className="size-full object-cover"
                                  loading="lazy"
                                  decoding="async"
                                  onError={(e) => {
                                    e.currentTarget.src = DUMMY_MEDIA_PLACEHOLDER;
                                  }}
                                />
                                {isSelected && (
                                  <div className="absolute top-1 right-1 size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                                    <Check className="size-3 stroke-[3]" />
                                  </div>
                                )}
                                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/60 to-transparent p-1 text-[10px] text-white font-medium flex items-center justify-between opacity-80 group-hover:opacity-100">
                                  <span>Frame {idx + 1}</span>
                                  {isSelected && (
                                    <span className="text-[9px] bg-primary/90 px-1 rounded font-semibold">
                                      {t('products.media.form.posterCandidatesSelected')}
                                    </span>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {posterCandidates.length > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {t('products.media.form.customPosterPrompt')}
                        </p>
                      )}
                    </div>

                    <Field
                      label={t('products.media.form.posterKey')}
                      htmlFor="media-poster-key"
                      hint={
                        isPosterUploaded
                          ? t('products.media.form.posterKeyLockedHint')
                          : t('products.media.form.posterKeyHint')
                      }
                      error={fieldError('posterKey')}
                    >
                      <Input
                        id="media-poster-key"
                        {...register('posterKey', {
                          onChange: () => {
                            clearedVideoFieldsRef.current = null;
                            clearedImageFieldsRef.current = null;
                          },
                        })}
                        placeholder={t('products.media.form.posterKeyPlaceholder')}
                        invalid={Boolean(errors.posterKey)}
                        readOnly={readOnly || isPosterUploaded}
                        tabIndex={isPosterUploaded ? -1 : undefined}
                        className={cn(
                          (readOnly || isPosterUploaded) &&
                            'bg-muted/50 text-muted-foreground cursor-not-allowed select-all',
                        )}
                      />
                      {watchPosterKey && (
                        <div className="mt-2 flex items-center gap-2 rounded border border-border/60 bg-muted/20 p-2">
                          <img
                            src={resolveMediaUrl(watchPosterKey, STORAGE_PUBLIC_BASE_URL)}
                            alt="Poster preview"
                            className="size-12 rounded object-cover border border-border shrink-0"
                            loading="lazy"
                            decoding="async"
                            onError={(e) => {
                              e.currentTarget.src = DUMMY_MEDIA_PLACEHOLDER;
                            }}
                          />
                          <div className="min-w-0 flex-1 text-xs">
                            <p className="font-medium text-foreground truncate">{watchPosterKey}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {t('products.media.form.posterCandidatesSelected')}
                            </p>
                          </div>
                        </div>
                      )}
                    </Field>
                  </div>
                )}

                {/* Alt Text */}
                <Field
                  label={
                    <span className="flex items-center justify-between w-full">
                      <span>{t('products.media.form.alt')}</span>
                      <span
                        className={`text-[11px] tabular-nums font-normal ${
                          watchAlt.length > 200
                            ? 'font-medium text-destructive'
                            : watchAlt.length > 180
                              ? 'font-medium text-amber-600 dark:text-amber-400'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {watchAlt.length}/200
                      </span>
                    </span>
                  }
                  htmlFor="media-alt"
                  error={fieldError('alt')}
                >
                  <Input
                    id="media-alt"
                    {...register('alt')}
                    placeholder={t('products.media.form.altPlaceholder')}
                    invalid={Boolean(errors.alt)}
                    disabled={readOnly}
                    maxLength={200}
                  />
                </Field>

                {/* Image Type (Images only) */}
                {selectedKind === 'image' && (
                  <Field
                    label={t('products.media.form.imageType')}
                    htmlFor="media-image-type"
                    error={fieldError('imageType')}
                  >
                    <Controller
                      control={control}
                      name="imageType"
                      render={({ field }) => (
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(val) => {
                            autoClearedImageTypeRef.current = null;
                            field.onChange(val === 'none' ? undefined : val);
                          }}
                          disabled={readOnly}
                        >
                          <SelectTrigger id="media-image-type">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem
                              value="none"
                              onClick={() => {
                                autoClearedImageTypeRef.current = null;
                              }}
                            >
                              {t('products.media.form.imageTypeNone')}
                            </SelectItem>
                            <SelectItem value="main" disabled={watch('status') !== 'active'}>
                              {t('products.media.form.imageTypeMain')}
                            </SelectItem>
                            <SelectItem value="infographic" disabled={watch('status') !== 'active'}>
                              {t('products.media.form.imageTypeInfographic')}
                            </SelectItem>
                            <SelectItem value="lifestyle" disabled={watch('status') !== 'active'}>
                              {t('products.media.form.imageTypeLifestyle')}
                            </SelectItem>
                            <SelectItem value="size_chart" disabled={watch('status') !== 'active'}>
                              {t('products.media.form.imageTypeSizeChart')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>
                )}

                {/* Duration (Videos only) */}
                {selectedKind === 'video' && (
                  <Field
                    label={t('products.media.form.durationS')}
                    htmlFor="media-duration"
                    error={fieldError('durationS')}
                  >
                    <Input
                      id="media-duration"
                      type="number"
                      {...register('durationS', {
                        onChange: () => {
                          clearedVideoFieldsRef.current = null;
                          clearedImageFieldsRef.current = null;
                        },
                      })}
                      placeholder={t('products.media.form.durationPlaceholder')}
                      invalid={Boolean(errors.durationS)}
                      disabled={readOnly}
                      onKeyDown={integerKeyDownHandler}
                      onPaste={(e) =>
                        integerPasteHandler(e, (val) => {
                          clearedVideoFieldsRef.current = null;
                          clearedImageFieldsRef.current = null;
                          setValue('durationS', val, { shouldValidate: false, shouldDirty: true });
                        })
                      }
                    />
                  </Field>
                )}

                {/* Status (active / pending / rejected) - only for editing existing assets */}
                {isEdit && (
                  <Field label={t('products.media.form.status')} htmlFor="media-status">
                    <Controller
                      control={control}
                      name="status"
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={(val) => {
                            field.onChange(val);
                            const currentImgType = watch('imageType');
                            if (val !== 'active' && currentImgType && currentImgType !== 'none') {
                              autoClearedImageTypeRef.current = currentImgType as
                                | 'main'
                                | 'infographic'
                                | 'lifestyle'
                                | 'size_chart';
                              setValue('imageType', 'none', {
                                shouldDirty: true,
                                shouldValidate: true,
                              });
                            } else if (val === 'active' && autoClearedImageTypeRef.current) {
                              setValue('imageType', autoClearedImageTypeRef.current, {
                                shouldDirty: true,
                                shouldValidate: true,
                              });
                              autoClearedImageTypeRef.current = null;
                            }
                          }}
                          disabled={readOnly}
                        >
                          <SelectTrigger id="media-status">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="active">
                              {t('products.media.form.statusActive')}
                            </SelectItem>
                            {watch('kind') === 'video' && (
                              <SelectItem value="pending">
                                {t('products.media.form.statusPending')}
                              </SelectItem>
                            )}
                            <SelectItem value="rejected">
                              {t('products.media.form.statusRejected')}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </Field>
                )}
              </fieldset>

              {formError && !isDropzoneError && (
                <div className="mt-4 rounded-md border border-destructive/20 bg-destructive/10 p-2.5 text-sm font-medium text-destructive">
                  {formError}
                </div>
              )}
            </ModalBody>

            <ModalFooter className="shrink-0 border-t border-border pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting || isUploading}
                onClick={() => requestClose(false)}
              >
                {t(readOnly ? 'products.media.close' : 'products.media.form.cancel')}
              </Button>
              {!readOnly && (
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={isSubmitting || isUploading}
                  disabled={
                    isSubmitting || isUploading || Boolean(uploadError) || isReplacementFileRequired
                  }
                >
                  {isEdit ? t('products.media.form.save') : t('products.media.form.add')}
                </Button>
              )}
            </ModalFooter>
          </form>
        </ModalContent>
      </Modal>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={tAdmin('form.discardTitle')}
        message={tAdmin('form.discardMessage')}
        confirmLabel={tAdmin('form.discardConfirm')}
        cancelLabel={tAdmin('actions.cancel')}
        onConfirm={() => {
          abortAllUncommitted();
          setConfirmDiscard(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}

// ── Sub-modal: Hard Delete Confirmation Modal ─────────────────────────────────

interface DeleteConfirmModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asset: MediaAsset | null;
  onConfirm: () => Promise<void>;
  deleting: boolean;
}

function DeleteConfirmModal({
  open,
  onOpenChange,
  asset,
  onConfirm,
  deleting,
}: DeleteConfirmModalProps) {
  const t = useTranslations('catalog');

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-md">
        <ModalHeader>
          <ModalTitle className="text-destructive">
            {t('products.media.deleteConfirmTitle')}
          </ModalTitle>
          <ModalDescription>{t('products.media.deleteConfirmDesc')}</ModalDescription>
        </ModalHeader>
        {asset && (
          <ModalBody>
            <div className="rounded-md border border-border bg-muted/30 p-3 text-xs font-mono text-muted-foreground break-all">
              {asset.fileKey}
            </div>
          </ModalBody>
        )}
        <ModalFooter>
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={() => onOpenChange(false)}
          >
            {t('products.media.form.cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={deleting} onClick={onConfirm}>
            {deleting ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
            {t('products.media.delete')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

interface BulkDeleteConfirmModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  onConfirm: () => Promise<void>;
  deleting: boolean;
}

function BulkDeleteConfirmModal({
  open,
  onOpenChange,
  count,
  onConfirm,
  deleting,
}: BulkDeleteConfirmModalProps) {
  const t = useTranslations('catalog');

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-md">
        <ModalHeader>
          <ModalTitle className="text-destructive">
            {t('products.media.bulkDeleteConfirmTitle', { count })}
          </ModalTitle>
          <ModalDescription>
            {t('products.media.bulkDeleteConfirmDesc', { count })}
          </ModalDescription>
        </ModalHeader>
        <ModalFooter>
          <Button
            type="button"
            variant="outline"
            disabled={deleting}
            onClick={() => onOpenChange(false)}
          >
            {t('products.media.form.cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={deleting} onClick={onConfirm}>
            {deleting ? <Spinner className="size-4" /> : <Trash2 className="size-4" />}
            {t('products.media.bulkDeleteConfirmButton')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// ── Sub-modal: Video Preview Modal (B10) ─────────────────────────────────────

interface VideoPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asset: MediaAsset | null;
  videoAssets?: MediaAsset[];
  readOnly?: boolean;
  onSelectAsset?: (asset: MediaAsset) => void;
  onEditAsset?: (asset: MediaAsset) => void;
}

function VideoPreviewModal({
  open,
  onOpenChange,
  asset,
  videoAssets = [],
  readOnly = false,
  onSelectAsset,
  onEditAsset,
}: VideoPreviewModalProps) {
  const t = useTranslations('catalog');
  const [loadError, setLoadError] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (open) {
      setLoadError(false);
      setPlaybackRate(1);
      if (videoRef.current) {
        videoRef.current.playbackRate = 1;
      }
    }
  }, [open, asset?.id]);

  const currentIndex = useMemo(() => {
    if (!asset || videoAssets.length === 0) return -1;
    return videoAssets.findIndex((a) => a.id === asset.id);
  }, [asset, videoAssets]);

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < videoAssets.length - 1;

  const handlePrev = useCallback(() => {
    if (hasPrev && onSelectAsset) {
      onSelectAsset(videoAssets[currentIndex - 1]!);
    }
  }, [hasPrev, onSelectAsset, videoAssets, currentIndex]);

  const handleNext = useCallback(() => {
    if (hasNext && onSelectAsset) {
      onSelectAsset(videoAssets[currentIndex + 1]!);
    }
  }, [hasNext, onSelectAsset, videoAssets, currentIndex]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, handlePrev, handleNext]);

  const handleSetSpeed = (speed: number) => {
    setPlaybackRate(speed);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  };

  const handleFullscreen = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.requestFullscreen) {
      void video.requestFullscreen();
    } else if ('webkitRequestFullscreen' in video) {
      void (
        video as HTMLVideoElement & { webkitRequestFullscreen?: () => Promise<void> }
      ).webkitRequestFullscreen?.();
    }
  };

  if (!asset) return null;

  const title = asset.alt?.en?.trim() || t('products.media.videoPreviewTitle');

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 overflow-hidden">
        <ModalHeader className="p-4 pr-12 border-b border-border shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-col min-w-0 pr-4">
            <ModalTitle className="truncate pr-4">{title}</ModalTitle>
            <ModalDescription
              title={asset.fileKey}
              className="text-xs font-mono text-muted-foreground truncate"
            >
              {asset.durationS != null ? `${asset.durationS}s • ` : ''}
              {asset.streamingManifests?.hls ? 'HLS/DASH • ' : ''}
              <span className="cursor-help" title={asset.fileKey}>
                {getFriendlyMediaLabel(asset.fileKey)}
              </span>
            </ModalDescription>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {videoAssets.length > 1 && currentIndex >= 0 && (
              <div className="flex items-center gap-1 bg-muted/60 px-2 py-0.5 rounded text-xs text-muted-foreground">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!hasPrev}
                  onClick={handlePrev}
                  className="h-6 w-6 p-0"
                  aria-label={t('products.media.prevAsset')}
                  title={t('products.media.prevAsset')}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="font-mono text-[11px] px-1">
                  {currentIndex + 1} / {videoAssets.length}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!hasNext}
                  onClick={handleNext}
                  className="h-6 w-6 p-0"
                  aria-label={t('products.media.nextAsset')}
                  title={t('products.media.nextAsset')}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleFullscreen}
              className="h-8 px-2 text-xs"
              title={t('products.media.fullscreen')}
              aria-label={t('products.media.fullscreen')}
            >
              <Maximize className="size-3.5" />
              <span className="hidden sm:inline">{t('products.media.fullscreen')}</span>
            </Button>
            {!readOnly && onEditAsset && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenChange(false);
                  onEditAsset(asset);
                }}
                className="h-8 px-2 text-xs"
                title={t('products.media.editAsset')}
                aria-label={t('products.media.editAsset')}
              >
                <Pencil className="size-3.5" />
                <span className="hidden sm:inline">{t('products.media.editAsset')}</span>
              </Button>
            )}
            <a
              href={asset.url || resolveMediaUrl(asset.fileKey, STORAGE_PUBLIC_BASE_URL)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs font-medium hover:bg-muted text-foreground transition-colors"
              title={t('products.media.openOriginal')}
            >
              <ExternalLink className="size-3.5" />
              <span className="hidden sm:inline">{t('products.media.openOriginal')}</span>
            </a>
          </div>
        </ModalHeader>

        <ModalBody className="p-0 bg-black flex items-center justify-center min-h-[300px] flex-1 overflow-hidden relative">
          {loadError ? (
            <div
              data-testid="video-load-error"
              className="flex flex-col items-center justify-center p-8 text-center text-white/80 gap-2"
            >
              <AlertCircle className="size-8 text-destructive shrink-0" />
              <p className="text-sm font-medium">{t('products.media.videoLoadError')}</p>
              <p
                title={asset.fileKey}
                className="font-mono text-xs text-white/50 break-all max-w-md cursor-help"
              >
                {getFriendlyMediaLabel(asset.fileKey)}
              </p>
            </div>
          ) : (
            <video
              ref={videoRef}
              data-testid="video-preview-player"
              src={
                asset.streamingManifests?.hls ||
                asset.url ||
                resolveMediaUrl(asset.fileKey, STORAGE_PUBLIC_BASE_URL)
              }
              poster={
                asset.posterUrl ||
                (asset.posterKey
                  ? resolveMediaUrl(asset.posterKey, STORAGE_PUBLIC_BASE_URL)
                  : undefined)
              }
              controls
              autoPlay
              muted
              className="max-h-[70vh] w-full"
              onError={() => setLoadError(true)}
              onRateChange={(e) => setPlaybackRate(e.currentTarget.playbackRate)}
            >
              {asset.streamingManifests?.hls && (
                <source src={asset.streamingManifests.hls} type="application/x-mpegURL" />
              )}
              {asset.streamingManifests?.dash && (
                <source src={asset.streamingManifests.dash} type="application/dash+xml" />
              )}
              <source
                src={asset.url || resolveMediaUrl(asset.fileKey, STORAGE_PUBLIC_BASE_URL)}
                type="video/mp4"
              />
            </video>
          )}
        </ModalBody>

        <ModalFooter className="p-3 border-t border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0 bg-background">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground mr-1">
                {t('products.media.speedLabel')}:
              </span>
              {[0.5, 1, 1.25, 1.5, 2].map((speed) => (
                <button
                  key={speed}
                  type="button"
                  onClick={() => handleSetSpeed(speed)}
                  className={cn(
                    'px-2 py-0.5 rounded text-xs font-mono font-medium transition-colors',
                    playbackRate === speed
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted hover:bg-muted/80 text-foreground',
                  )}
                >
                  {speed}x
                </button>
              ))}
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => onOpenChange(false)}
          >
            {t('products.media.close')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// ── Sub-modal: Image Inspection Modal (with Amazon-Style Magnifier) ───────────

interface ImageInspectionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asset: MediaAsset | null;
  imageAssets: MediaAsset[];
  onSelectAsset: (asset: MediaAsset) => void;
  onEditAsset?: (asset: MediaAsset) => void;
  readOnly?: boolean;
}

function ImageInspectionModal({
  open,
  onOpenChange,
  asset,
  imageAssets,
  onSelectAsset,
  onEditAsset,
  readOnly = false,
}: ImageInspectionModalProps) {
  const t = useTranslations('catalog');
  const [zoomLevel, setZoomLevel] = useState<number>(2.5);
  const [magnifierMode, setMagnifierMode] = useState<'flyout' | 'loupe'>('flyout');
  const [loadError, setLoadError] = useState(false);
  const modalBodyRef = useRef<HTMLDivElement>(null);

  const currentIndex = imageAssets.findIndex((a) => a.id === asset?.id);
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < imageAssets.length - 1;

  const handlePrev = useCallback(() => {
    if (hasPrev) {
      const prev = imageAssets[currentIndex - 1];
      if (prev) {
        onSelectAsset(prev);
        setLoadError(false);
      }
    }
  }, [hasPrev, imageAssets, currentIndex, onSelectAsset]);

  const handleNext = useCallback(() => {
    if (hasNext) {
      const next = imageAssets[currentIndex + 1];
      if (next) {
        onSelectAsset(next);
        setLoadError(false);
      }
    }
  }, [hasNext, imageAssets, currentIndex, onSelectAsset]);

  const handleFullscreen = () => {
    if (modalBodyRef.current) {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        void modalBodyRef.current.requestFullscreen();
      }
    }
  };

  useEffect(() => {
    setLoadError(false);
  }, [asset?.id]);

  if (!asset) return null;

  const title = asset.alt?.en?.trim() || t('products.media.imageInspectionTitle');
  const resolvedUrl = asset.url || resolveMediaUrl(asset.fileKey, STORAGE_PUBLIC_BASE_URL);

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent className="max-w-5xl xl:max-w-6xl w-[96vw] max-h-[92vh] flex flex-col p-0 overflow-hidden">
        <ModalHeader className="p-4 pr-12 border-b border-border shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex flex-col min-w-0 pr-4">
            <ModalTitle className="truncate pr-4">{title}</ModalTitle>
            <ModalDescription
              title={asset.fileKey}
              className="text-xs font-mono text-muted-foreground truncate"
            >
              {asset.width && asset.height ? `${asset.width}×${asset.height} • ` : ''}
              <span className="cursor-help" title={asset.fileKey}>
                {getFriendlyMediaLabel(asset.fileKey)}
              </span>
            </ModalDescription>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {imageAssets.length > 1 && currentIndex >= 0 && (
              <div className="flex items-center gap-1 bg-muted/60 px-2 py-0.5 rounded text-xs text-muted-foreground">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!hasPrev}
                  onClick={handlePrev}
                  className="h-6 w-6 p-0"
                  aria-label={t('products.media.prevImageAsset')}
                  title={t('products.media.prevImageAsset')}
                >
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="font-mono text-[11px] px-1">
                  {currentIndex + 1} / {imageAssets.length}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!hasNext}
                  onClick={handleNext}
                  className="h-6 w-6 p-0"
                  aria-label={t('products.media.nextImageAsset')}
                  title={t('products.media.nextImageAsset')}
                >
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleFullscreen}
              className="h-8 px-2 text-xs"
              title={t('products.media.fullscreen')}
              aria-label={t('products.media.fullscreen')}
            >
              <Maximize className="size-3.5" />
              <span className="hidden sm:inline">{t('products.media.fullscreen')}</span>
            </Button>
            {!readOnly && onEditAsset && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenChange(false);
                  onEditAsset(asset);
                }}
                className="h-8 px-2 text-xs"
                title={t('products.media.editAsset')}
                aria-label={t('products.media.editAsset')}
              >
                <Pencil className="size-3.5" />
                <span className="hidden sm:inline">{t('products.media.editAsset')}</span>
              </Button>
            )}
            <a
              href={resolvedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs font-medium hover:bg-muted text-foreground transition-colors"
              title={t('products.media.openOriginal')}
            >
              <ExternalLink className="size-3.5" />
              <span className="hidden sm:inline">{t('products.media.openOriginal')}</span>
            </a>
          </div>
        </ModalHeader>

        <ModalBody className="p-4 sm:p-6 bg-muted/10 flex items-center justify-center min-h-[360px] sm:min-h-[420px] flex-1 overflow-y-auto overflow-x-hidden relative">
          <div ref={modalBodyRef} className="size-full flex items-center justify-center">
            {loadError ? (
              <div
                data-testid="image-load-error"
                className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground gap-2"
              >
                <AlertCircle className="size-8 text-destructive shrink-0" />
                <p className="text-sm font-medium">{t('products.media.imageLoadError')}</p>
                <p
                  title={asset.fileKey}
                  className="font-mono text-xs text-muted-foreground break-all max-w-md cursor-help"
                >
                  {getFriendlyMediaLabel(asset.fileKey)}
                </p>
              </div>
            ) : (
              <div className="flex flex-col lg:flex-row items-center justify-center gap-6 max-w-full">
                <ImageMagnifier
                  src={resolvedUrl}
                  variants={asset.variants}
                  blurhash={asset.blurhash}
                  sizes="(max-width: 1024px) 90vw, 600px"
                  publicBaseUrl={STORAGE_PUBLIC_BASE_URL}
                  alt={title}
                  zoomLevel={zoomLevel}
                  mode={magnifierMode}
                  onError={() => setLoadError(true)}
                />

                {/* Desktop inspection guide placeholder (only shown in flyout mode on wide screens) */}
                {magnifierMode === 'flyout' && (
                  <div
                    aria-hidden="true"
                    className="hidden lg:flex flex-col items-center justify-center text-center p-6 w-80 h-80 xl:w-96 xl:h-96 rounded-md border border-dashed border-border/80 bg-background/50 text-muted-foreground gap-3 shrink-0 pointer-events-none select-none"
                  >
                    <div className="size-12 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                      <ZoomIn className="size-6" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-foreground">
                        {t('products.media.magnifierGuideTitle')}
                      </p>
                      <p className="text-xs text-muted-foreground max-w-[240px]">
                        {t('products.media.magnifierGuideDesc', { level: zoomLevel })}
                      </p>
                    </div>
                    <p className="text-[11px] font-mono text-muted-foreground/80 mt-1">
                      {asset.width && asset.height ? `${asset.width}×${asset.height} px` : ''}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </ModalBody>

        <ModalFooter className="p-3 border-t border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0 bg-background">
          <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground mr-1">
                {t('products.media.zoomLevel', { level: zoomLevel })}:
              </span>
              {[1.5, 2.5, 4].map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setZoomLevel(level)}
                  className={cn(
                    'px-2 py-0.5 rounded text-xs font-mono font-medium transition-colors',
                    zoomLevel === level
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted hover:bg-muted/80 text-foreground',
                  )}
                >
                  {level}x
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 sm:border-l sm:border-border sm:pl-3">
              <span className="text-xs text-muted-foreground mr-1">
                {t('products.media.magnifierMode')}:
              </span>
              <button
                type="button"
                onClick={() => setMagnifierMode('flyout')}
                className={cn(
                  'px-2 py-0.5 rounded text-xs font-medium transition-colors',
                  magnifierMode === 'flyout'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80 text-foreground',
                )}
              >
                {t('products.media.magnifierModeFlyout')}
              </button>
              <button
                type="button"
                onClick={() => setMagnifierMode('loupe')}
                className={cn(
                  'px-2 py-0.5 rounded text-xs font-medium transition-colors',
                  magnifierMode === 'loupe'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted hover:bg-muted/80 text-foreground',
                )}
              >
                {t('products.media.magnifierModeLoupe')}
              </button>
            </div>

            <div className="hidden md:flex items-center gap-1 text-[11px] text-muted-foreground md:border-l md:border-border md:pl-3">
              <span>{t('products.media.magnifierHint')}</span>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            onClick={() => onOpenChange(false)}
          >
            {t('products.media.close')}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

// ── Main Dialog: ProductMediaDialog ───────────────────────────────────────────

export interface ProductMediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product | null;
  targetAssetId?: string | null;
  onManageVariants?: (product: Product) => void;
  onConfigureOptions?: (product: Product) => void;
}

export function ProductMediaDialog({
  open,
  onOpenChange,
  product,
  targetAssetId,
  onManageVariants,
  onConfigureOptions,
}: ProductMediaDialogProps) {
  const t = useTranslations('catalog');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [optionTypes, setOptionTypes] = useState<OptionType[]>([]);
  const [categoryMediaRules, setCategoryMediaRules] = useState<CategoryMediaRules | null>(null);

  // Filter state: 'all' | 'general' | 'variant'
  const [activeFilter, setActiveFilter] = useState<'all' | 'general' | 'variant'>('all');

  // Form modal state
  const [formModalState, setFormModalState] = useState<{
    open: boolean;
    asset: MediaAsset | null;
  }>({ open: false, asset: null });

  // Bulk upload modal state
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<MediaAsset | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Video preview modal state (B10)
  const [previewVideoAsset, setPreviewVideoAsset] = useState<MediaAsset | null>(null);

  // Image inspection modal state (Amazon magnifier)
  const [inspectImageAsset, setInspectImageAsset] = useState<MediaAsset | null>(null);

  // Reordering state
  const [reordering, setReordering] = useState(false);

  // Drag-and-drop state
  const [draggedAssetId, setDraggedAssetId] = useState<string | null>(null);
  const [dragOverAssetId, setDragOverAssetId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after' | null>(null);

  // Bulk actions selection state
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkClearingTags, setBulkClearingTags] = useState(false);

  // Tagging in-progress state
  const [taggingId, setTaggingId] = useState<string | null>(null);

  const hadConflictRef = useRef(false);
  const mounted = useRef(true);
  const pollingTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const timer of pollingTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pollingTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!open) {
      for (const timer of pollingTimersRef.current.values()) {
        clearTimeout(timer);
      }
      pollingTimersRef.current.clear();
    }
  }, [open]);

  const isArchived = product?.status === 'archived' || Boolean(product?.archivedAt);
  const isPending = product?.status === 'pending';
  const isReadOnly = isArchived || isPending;

  const loadData = useCallback(
    async ({ background = false }: { background?: boolean } = {}) => {
      if (!product) return;
      const pId = product.id;
      if (!background) {
        setLoading(true);
        setLoadError(null);
      }
      setActionError(null);
      try {
        const [mediaList, optList, otLive, otArch, catRules] = await Promise.all([
          listProductMedia(pId),
          listProductOptions(pId),
          listOptionTypesPage({ limit: 100 }),
          listOptionTypesPage({ archived: true, limit: 100 }).catch(() => ({ optionTypes: [] })),
          product.categoryId
            ? getCategoryMediaRules(product.categoryId).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (mounted.current && product.id === pId) {
          setMediaAssets(mediaList);
          setProductOptions(optList);
          setCategoryMediaRules(catRules);
          const map = new Map<string, OptionType>();
          for (const ot of otLive.optionTypes) map.set(ot.id, ot);
          for (const ot of otArch.optionTypes) {
            if (!map.has(ot.id)) map.set(ot.id, ot);
          }
          setOptionTypes(Array.from(map.values()));
        }
      } catch (e) {
        if (mounted.current && product.id === pId) {
          setLoadError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
        }
      } finally {
        if (mounted.current && product.id === pId) {
          if (!background) {
            setLoading(false);
          }
        }
      }
    },
    [product, t],
  );

  useEffect(() => {
    if (!open || !product) {
      setMediaAssets([]);
      setProductOptions([]);
      setOptionTypes([]);
      setCategoryMediaRules(null);
      setActiveFilter('all');
      setFormModalState({ open: false, asset: null });
      setDeleteTarget(null);
      setActionError(null);
      setLoadError(null);
      return;
    }
    void loadData();
  }, [open, product, loadData]);

  // Option Type Map
  const optionTypeMap = useMemo(() => {
    const map = new Map<string, OptionType>();
    for (const ot of optionTypes) map.set(ot.id, ot);
    return map;
  }, [optionTypes]);

  // Cover & Lead Image Analysis (per plan/26 §5, centralized in contracts)
  const productCoverId = useMemo(() => deriveProductCoverMedia(mediaAssets)?.id, [mediaAssets]);

  const variantLeadIds = useMemo(
    () => new Set(deriveVariantLeadMediaMap(mediaAssets).values()),
    [mediaAssets],
  );

  // Filtered Assets
  const filteredAssets = useMemo(() => {
    if (activeFilter === 'general') {
      return mediaAssets.filter((m) => m.tags.length === 0);
    }
    if (activeFilter === 'variant') {
      return mediaAssets.filter((m) => m.tags.length > 0);
    }
    return mediaAssets;
  }, [mediaAssets, activeFilter]);

  // Counts for filter pills
  const generalCount = useMemo(
    () => mediaAssets.filter((m) => m.tags.length === 0).length,
    [mediaAssets],
  );
  const variantCount = useMemo(
    () => mediaAssets.filter((m) => m.tags.length > 0).length,
    [mediaAssets],
  );

  const hasActiveRules = useMemo(() => {
    if (!categoryMediaRules) return false;
    return (
      categoryMediaRules.minImages !== undefined ||
      categoryMediaRules.maxImages !== undefined ||
      categoryMediaRules.allowVideo !== undefined ||
      categoryMediaRules.maxVideos !== undefined ||
      categoryMediaRules.requireSizeChart !== undefined ||
      categoryMediaRules.maxVideoDurationS !== undefined
    );
  }, [categoryMediaRules]);

  interface CategoryRuleIssue {
    key: string;
    label: string;
  }

  const ruleIssues = useMemo<CategoryRuleIssue[]>(() => {
    if (!categoryMediaRules) return [];
    const issues: CategoryRuleIssue[] = [];
    const images = mediaAssets.filter((m) => m.kind === 'image');
    const videos = mediaAssets.filter((m) => m.kind === 'video');
    const hasSizeChart = mediaAssets.some((m) => m.imageType === 'size_chart');

    if (
      categoryMediaRules.minImages !== undefined &&
      images.length < categoryMediaRules.minImages
    ) {
      issues.push({
        key: 'minImages',
        label: t('products.media.ruleMinImages', {
          min: categoryMediaRules.minImages,
          count: images.length,
        }),
      });
    }

    if (
      categoryMediaRules.maxImages !== undefined &&
      images.length > categoryMediaRules.maxImages
    ) {
      issues.push({
        key: 'maxImages',
        label: t('products.media.ruleMaxImages', {
          max: categoryMediaRules.maxImages,
          count: images.length,
        }),
      });
    }

    if (categoryMediaRules.allowVideo === false && videos.length > 0) {
      issues.push({
        key: 'noVideo',
        label: t('products.media.ruleNoVideoAllowed'),
      });
    }

    if (
      categoryMediaRules.maxVideos !== undefined &&
      videos.length > categoryMediaRules.maxVideos
    ) {
      issues.push({
        key: 'maxVideos',
        label: t('products.media.ruleMaxVideos', {
          max: categoryMediaRules.maxVideos,
          count: videos.length,
        }),
      });
    }

    if (categoryMediaRules.requireSizeChart && !hasSizeChart) {
      issues.push({
        key: 'sizeChart',
        label: t('products.media.ruleRequireSizeChart'),
      });
    }

    if (categoryMediaRules.maxVideoDurationS !== undefined) {
      const oversized = videos.some(
        (v) => v.durationS != null && v.durationS > categoryMediaRules.maxVideoDurationS!,
      );
      if (oversized) {
        issues.push({
          key: 'maxDuration',
          label: t('products.media.ruleMaxVideoDuration', {
            max: categoryMediaRules.maxVideoDurationS,
          }),
        });
      }
    }

    return issues;
  }, [categoryMediaRules, mediaAssets, t]);

  // ── Reorder Handlers ──────────────────────────────────────────────────────────

  const handleMove = async (assetId: string, direction: 'left' | 'right') => {
    if (!product || isReadOnly || reordering) return;
    const currentIndex = mediaAssets.findIndex((m) => m.id === assetId);
    if (currentIndex === -1) return;

    const targetIndex = direction === 'left' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= mediaAssets.length) return;

    const reordered = [...mediaAssets];
    const [moved] = reordered.splice(currentIndex, 1);
    if (!moved) return;
    reordered.splice(targetIndex, 0, moved);

    // Optimistic UI update with refreshed 0-indexed positions
    const updatedPositions = reordered.map((m, idx) => ({ ...m, position: idx }));
    setMediaAssets(updatedPositions);
    setReordering(true);
    setActionError(null);

    try {
      const updatedList = await reorderProductMedia(product.id, {
        mediaAssetIds: reordered.map((m) => m.id),
      });
      setMediaAssets(updatedList);
      notify.saved(t('products.media.toast.reordered'));
    } catch (e) {
      // Rollback
      void loadData();
      setActionError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
    } finally {
      setReordering(false);
    }
  };

  const handleSetAsMain = async (asset: MediaAsset) => {
    if (!product || isReadOnly || reordering) return;
    setReordering(true);
    setActionError(null);

    const previousMain = mediaAssets.find((m) => m.imageType === 'main' && m.id !== asset.id);

    try {
      const updated = await updateMedia(asset.id, {
        imageType: 'main',
        expectedUpdatedAt: asset.updatedAt,
      });
      setMediaAssets((prev) =>
        prev.map((m) =>
          m.id === asset.id ? updated : m.imageType === 'main' ? { ...m, imageType: null } : m,
        ),
      );
      // Targeted re-fetch of only the previous main asset to sync its updated timestamp (plan/VERIFY_RULES §3)
      if (previousMain) {
        void getMedia(previousMain.id).then((freshPrev) => {
          if (mounted.current) {
            setMediaAssets((prev) => prev.map((m) => (m.id === freshPrev.id ? freshPrev : m)));
          }
        });
      }
      notify.saved(t('products.media.toast.updated'));
    } catch (e) {
      void loadData();
      setActionError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
    } finally {
      setReordering(false);
    }
  };

  const handleBackgroundChanged = (changed: MediaAsset) => {
    setMediaAssets((prev) => prev.map((m) => (m.id === changed.id ? changed : m)));
  };

  // ── Save / Update Handler (in-place state update without full-list reload) ─────

  const startVariantPolling = useCallback(
    (assetId: string) => {
      if (!product) return;
      const pId = product.id;
      const existing = pollingTimersRef.current.get(assetId);
      if (existing) clearTimeout(existing);

      const pollDelays = [2000, 3000, 4000, 5000, 6000, 6000];
      let step = 0;

      const poll = async () => {
        if (!mounted.current) return;
        try {
          const freshList = await listProductMedia(pId);
          const fresh = freshList.find((a) => a.id === assetId);
          if (fresh && mounted.current) {
            setMediaAssets((prev) => {
              const idx = prev.findIndex((m) => m.id === assetId);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = fresh;
                return next;
              }
              return prev;
            });

            const hasImageVariants = Boolean(
              fresh.kind === 'image' && fresh.variants && Object.keys(fresh.variants).length > 0,
            );
            const hasVideoVariants = Boolean(
              fresh.kind === 'video' &&
                fresh.posterVariants &&
                Object.keys(fresh.posterVariants).length > 0 &&
                fresh.streamingManifests != null,
            );
            const isModerationDone = fresh.status !== 'pending';

            if (
              isModerationDone &&
              (hasImageVariants || hasVideoVariants || fresh.status === 'rejected')
            ) {
              pollingTimersRef.current.delete(assetId);
              return;
            }
          }
        } catch {
          // Continue polling on transient errors
        }

        if (step < pollDelays.length && mounted.current) {
          const delay = pollDelays[step++]!;
          const timer = setTimeout(() => void poll(), delay);
          pollingTimersRef.current.set(assetId, timer);
        } else {
          pollingTimersRef.current.delete(assetId);
        }
      };

      const firstTimer = setTimeout(() => void poll(), pollDelays[step++]!);
      pollingTimersRef.current.set(assetId, firstTimer);
    },
    [product],
  );

  const handleMediaSaved = useCallback(
    (savedAsset: MediaAsset) => {
      setMediaAssets((prev) => {
        const idx = prev.findIndex((m) => m.id === savedAsset.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = savedAsset;
          return next;
        }
        return [...prev, savedAsset].sort(
          (a, b) => a.position - b.position || a.id.localeCompare(b.id),
        );
      });

      if (
        (savedAsset.kind === 'image' &&
          (!savedAsset.variants || Object.keys(savedAsset.variants).length === 0)) ||
        (savedAsset.kind === 'video' &&
          savedAsset.posterKey &&
          (!savedAsset.posterVariants || Object.keys(savedAsset.posterVariants).length === 0)) ||
        savedAsset.status === 'pending'
      ) {
        startVariantPolling(savedAsset.id);
      }

      if (savedAsset.imageType === 'main') {
        const prevMain = mediaAssets.find((m) => m.imageType === 'main' && m.id !== savedAsset.id);
        if (prevMain) {
          void getMedia(prevMain.id).then((freshPrev) => {
            if (mounted.current) {
              setMediaAssets((prev) => prev.map((m) => (m.id === freshPrev.id ? freshPrev : m)));
            }
          });
        }
      }
    },
    [startVariantPolling],
  );

  // ── Delete Handler ────────────────────────────────────────────────────────────

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    setDeleting(true);
    setActionError(null);
    try {
      await deleteMedia(targetId);
      setMediaAssets((prev) => prev.filter((m) => m.id !== targetId));
      setSelectedAssetIds((prev) => {
        if (!prev.has(targetId)) return prev;
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
      notify.saved(t('products.media.toast.deleted'));
    } catch (e) {
      setActionError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  // ── Multi-Select & Bulk Action Handlers ─────────────────────────────────────

  const toggleSelectAsset = (assetId: string) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) {
        next.delete(assetId);
      } else {
        next.add(assetId);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    const allSelected =
      filteredAssets.length > 0 && filteredAssets.every((a) => selectedAssetIds.has(a.id));
    if (allSelected) {
      setSelectedAssetIds((prev) => {
        const next = new Set(prev);
        for (const a of filteredAssets) {
          next.delete(a.id);
        }
        return next;
      });
    } else {
      setSelectedAssetIds((prev) => {
        const next = new Set(prev);
        for (const a of filteredAssets) {
          next.add(a.id);
        }
        return next;
      });
    }
  };

  const clearSelection = () => {
    setSelectedAssetIds(new Set());
  };

  const handleBulkDelete = async () => {
    if (selectedAssetIds.size === 0 || bulkDeleting) return;
    setBulkDeleting(true);
    setActionError(null);

    const idsToDelete = Array.from(selectedAssetIds);
    const results = await Promise.allSettled(idsToDelete.map((id) => deleteMedia(id)));

    const succeededIds = new Set<string>();
    const failedIds: string[] = [];

    results.forEach((res, index) => {
      const id = idsToDelete[index];
      if (!id) return;
      if (res.status === 'fulfilled') {
        succeededIds.add(id);
      } else {
        failedIds.push(id);
      }
    });

    if (succeededIds.size > 0) {
      setMediaAssets((prev) => prev.filter((m) => !succeededIds.has(m.id)));
      setSelectedAssetIds(new Set(failedIds));
      notify.saved(t('products.media.toast.bulkDeleted', { count: succeededIds.size }));
    }

    if (failedIds.length > 0) {
      setActionError(t('products.media.toast.bulkDeleteFailed'));
    }

    setBulkDeleting(false);
    setBulkDeleteModalOpen(false);
  };

  const handleBulkClearTags = async () => {
    if (selectedAssetIds.size === 0 || bulkClearingTags) return;
    setBulkClearingTags(true);
    setActionError(null);

    const targetAssets = mediaAssets.filter((m) => selectedAssetIds.has(m.id) && m.tags.length > 0);
    if (targetAssets.length === 0) {
      setBulkClearingTags(false);
      clearSelection();
      return;
    }

    const clearPromises = targetAssets.map(async (asset) => {
      for (const tag of asset.tags) {
        await deleteMediaTag(asset.id, tag.optionTypeId);
      }
      return asset.id;
    });

    const results = await Promise.allSettled(clearPromises);
    const succeededIds = new Set<string>();
    const failedIds: string[] = [];

    results.forEach((res, index) => {
      const asset = targetAssets[index];
      if (!asset) return;
      if (res.status === 'fulfilled') {
        succeededIds.add(asset.id);
      } else {
        failedIds.push(asset.id);
      }
    });

    if (succeededIds.size > 0) {
      setMediaAssets((prev) => prev.map((m) => (succeededIds.has(m.id) ? { ...m, tags: [] } : m)));
      notify.saved(t('products.media.toast.bulkTagsCleared', { count: succeededIds.size }));
    }

    if (failedIds.length > 0) {
      setSelectedAssetIds(new Set(failedIds));
      setActionError(t('products.media.toast.bulkTagsClearFailed'));
    } else {
      clearSelection();
    }

    setBulkClearingTags(false);
  };

  // ── Drag-and-Drop Reorder Handlers ──────────────────────────────────────────

  const handleDragStart = (e: React.DragEvent, assetId: string) => {
    if (isReadOnly || reordering || activeFilter !== 'all') return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', assetId);
    setDraggedAssetId(assetId);
  };

  const handleDragOver = (e: React.DragEvent, assetId: string) => {
    if (isReadOnly || reordering || activeFilter !== 'all' || !draggedAssetId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    if (draggedAssetId === assetId) {
      setDragOverAssetId(null);
      setDropPosition(null);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const midX = rect.left + rect.width / 2;
    const pos: 'before' | 'after' = e.clientX < midX ? 'before' : 'after';

    setDragOverAssetId(assetId);
    setDropPosition(pos);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setDragOverAssetId(null);
    setDropPosition(null);
  };

  const handleDragEnd = () => {
    setDraggedAssetId(null);
    setDragOverAssetId(null);
    setDropPosition(null);
  };

  const handleDrop = async (e: React.DragEvent, targetAssetId: string) => {
    e.preventDefault();
    const sourceId = draggedAssetId || e.dataTransfer.getData('text/plain');
    setDraggedAssetId(null);
    setDragOverAssetId(null);
    const pos = dropPosition || 'before';
    setDropPosition(null);

    if (
      !sourceId ||
      sourceId === targetAssetId ||
      !product ||
      isReadOnly ||
      reordering ||
      activeFilter !== 'all'
    ) {
      return;
    }

    const sourceIndex = mediaAssets.findIndex((m) => m.id === sourceId);
    if (sourceIndex === -1) return;

    const reordered = [...mediaAssets];
    const [moved] = reordered.splice(sourceIndex, 1);
    if (!moved) return;

    let targetIdx = reordered.findIndex((m) => m.id === targetAssetId);
    if (targetIdx === -1) return;
    if (pos === 'after') {
      targetIdx += 1;
    }
    reordered.splice(targetIdx, 0, moved);

    const updatedPositions = reordered.map((m, idx) => ({ ...m, position: idx }));
    setMediaAssets(updatedPositions);
    setReordering(true);
    setActionError(null);

    try {
      const updatedList = await reorderProductMedia(product.id, {
        mediaAssetIds: reordered.map((m) => m.id),
      });
      setMediaAssets(updatedList);
      notify.saved(t('products.media.toast.reordered'));
    } catch (err) {
      void loadData();
      setActionError(t(catalogErrorKey(err instanceof AdminApiError ? err.code : undefined)));
    } finally {
      setReordering(false);
    }
  };

  const isAtCap = mediaAssets.length >= MEDIA_MAX_COUNT_PER_PRODUCT;

  // ── Tagging Handler ───────────────────────────────────────────────────────────

  const handleTagChange = async (assetId: string, optionTypeId: string, optionValueId: string) => {
    if (isReadOnly) return;
    setTaggingId(assetId);
    setActionError(null);
    const ot = optionTypeMap.get(optionTypeId);
    const po = productOptions.find((p) => p.optionTypeId === optionTypeId);
    const otName = ot?.name.en ?? po?.optionTypeName?.en ?? po?.optionTypeCode ?? 'Option';

    try {
      if (!optionValueId) {
        // Clear tag on this axis
        await deleteMediaTag(assetId, optionTypeId);
        setMediaAssets((prev) =>
          prev.map((m) =>
            m.id === assetId
              ? { ...m, tags: m.tags.filter((tg) => tg.optionTypeId !== optionTypeId) }
              : m,
          ),
        );
        notify.saved(t('products.media.toast.tagRemoved'));
      } else {
        // Upsert tag on this axis
        const currentAsset = mediaAssets.find((m) => m.id === assetId);
        const updated = await putMediaTag(assetId, optionTypeId, {
          optionValueId,
          expectedUpdatedAt: currentAsset?.updatedAt,
        });
        setMediaAssets((prev) => prev.map((m) => (m.id === assetId ? updated : m)));
        notify.saved(t('products.media.toast.tagUpdated', { name: otName }));
      }
    } catch (e) {
      setActionError(t(catalogErrorKey(e instanceof AdminApiError ? e.code : undefined)));
    } finally {
      setTaggingId(null);
    }
  };

  return (
    <>
      <Modal open={open} onOpenChange={onOpenChange}>
        <ModalContent className="max-w-4xl max-h-[85vh] flex flex-col">
          <ModalHeader className="shrink-0 pr-10">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <ModalTitle className="flex flex-wrap items-center gap-2">
                  <span>{t('products.media.dialogTitle')}</span>
                  {product && (
                    <span
                      className="max-w-xs sm:max-w-sm truncate text-sm font-normal text-muted-foreground"
                      title={product.title?.en ?? product.slug}
                    >
                      — {product.title?.en ?? product.slug}
                    </span>
                  )}
                  {isArchived && (
                    <StatusBadge tone="neutral" className="text-xs">
                      {t('products.status.archived')}
                    </StatusBadge>
                  )}
                  {isPending && (
                    <StatusBadge tone="warning" className="text-xs">
                      {t('products.status.pending')}
                    </StatusBadge>
                  )}
                </ModalTitle>
                <ModalDescription>
                  {isArchived
                    ? t('products.media.dialogSubtitleArchived')
                    : isPending
                      ? t('products.media.dialogSubtitlePending')
                      : t('products.media.dialogSubtitle')}
                </ModalDescription>
              </div>
              {!isReadOnly && (
                <div className="flex items-center gap-2.5 w-full sm:w-auto justify-between sm:justify-end shrink-0">
                  <span className="text-xs font-medium text-muted-foreground whitespace-nowrap">
                    {t('products.media.assetCount', {
                      count: mediaAssets.length,
                      max: MEDIA_MAX_COUNT_PER_PRODUCT,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setBulkModalOpen(true)}
                    disabled={isAtCap}
                    title={isAtCap ? t('products.media.mediaLimitTooltip') : undefined}
                    className="gap-1.5 shrink-0"
                  >
                    <UploadCloud className="size-4" />
                    {t('products.media.bulkUpload')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setFormModalState({ open: true, asset: null })}
                    disabled={isAtCap}
                    title={isAtCap ? t('products.media.mediaLimitTooltip') : undefined}
                    className="gap-1.5 shrink-0"
                  >
                    <Plus className="size-4" />
                    {t('products.media.addMedia')}
                  </Button>
                </div>
              )}
            </div>

            {/* Filter Tabs & Bulk Select */}
            <div className="mt-3 flex items-center justify-between gap-1.5 border-b border-border pb-2 overflow-x-auto scrollbar-none">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant={activeFilter === 'all' ? 'primary' : 'ghost'}
                  size="sm"
                  onClick={() => setActiveFilter('all')}
                  className="h-7 text-xs shrink-0 whitespace-nowrap"
                >
                  {t('products.media.filterAll', { count: mediaAssets.length })}
                </Button>
                <Button
                  type="button"
                  variant={activeFilter === 'general' ? 'primary' : 'ghost'}
                  size="sm"
                  onClick={() => setActiveFilter('general')}
                  className="h-7 text-xs shrink-0 whitespace-nowrap"
                >
                  {t('products.media.filterGeneral', { count: generalCount })}
                </Button>
                <Button
                  type="button"
                  variant={activeFilter === 'variant' ? 'primary' : 'ghost'}
                  size="sm"
                  onClick={() => setActiveFilter('variant')}
                  className="h-7 text-xs shrink-0 whitespace-nowrap"
                >
                  {t('products.media.filterVariant', { count: variantCount })}
                </Button>
              </div>

              {!isReadOnly && filteredAssets.length > 0 && (
                <div className="flex items-center gap-1.5 pl-2">
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs text-muted-foreground hover:text-foreground h-7 px-2 rounded-md hover:bg-muted/50 select-none">
                    <Checkbox
                      checked={
                        filteredAssets.every((a) => selectedAssetIds.has(a.id))
                          ? true
                          : filteredAssets.some((a) => selectedAssetIds.has(a.id))
                            ? 'indeterminate'
                            : false
                      }
                      onCheckedChange={handleSelectAllFiltered}
                      aria-label={
                        filteredAssets.every((a) => selectedAssetIds.has(a.id))
                          ? t('products.media.deselectAll')
                          : t('products.media.selectAll')
                      }
                    />
                    <span>
                      {filteredAssets.every((a) => selectedAssetIds.has(a.id))
                        ? t('products.media.deselectAll')
                        : t('products.media.selectAll')}
                    </span>
                  </label>
                </div>
              )}
            </div>
          </ModalHeader>

          <ModalBody className="min-h-0 flex-1 overflow-y-auto space-y-4 py-3">
            {actionError && (
              <div className="rounded-md border border-destructive/20 bg-destructive/10 p-3 text-sm font-medium text-destructive">
                {actionError}
              </div>
            )}

            {!loading && !loadError && hasActiveRules && (
              <div
                data-testid="category-media-rules-banner"
                className={cn(
                  'rounded-lg border p-3 text-xs transition-colors',
                  ruleIssues.length > 0
                    ? 'border-amber-500/30 bg-amber-500/5 text-amber-950 dark:text-amber-200'
                    : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-950 dark:text-emerald-200',
                )}
              >
                <div className="flex items-center gap-2 font-medium">
                  {ruleIssues.length > 0 ? (
                    <AlertTriangle className="size-4 shrink-0 text-amber-500" />
                  ) : (
                    <CheckCircle className="size-4 shrink-0 text-emerald-500" />
                  )}
                  <span>{t('products.media.rulesChecklistTitle')}</span>
                  {ruleIssues.length === 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-normal">
                      — {t('products.media.rulesChecklistPassed')}
                    </span>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400 font-normal">
                      — {t('products.media.rulesChecklistWarning')}
                    </span>
                  )}
                </div>
                {ruleIssues.length > 0 && (
                  <ul className="mt-2 list-inside list-disc space-y-1 pl-1 text-muted-foreground">
                    {ruleIssues.map((issue) => (
                      <li key={issue.key}>{issue.label}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="aspect-square rounded-lg" />
                ))}
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <AlertTriangle className="size-8 text-destructive mb-2" />
                <p className="text-sm font-medium text-destructive">{loadError}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void loadData()}
                  className="mt-4"
                >
                  Retry
                </Button>
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center border rounded-lg border-dashed border-border">
                <ImageIcon className="size-10 text-muted-foreground/60 mb-3" />
                <h3 className="font-semibold text-foreground text-sm">
                  {t('products.media.emptyTitle')}
                </h3>
                <p className="text-xs text-muted-foreground mt-1 max-w-sm">
                  {t('products.media.emptySubtitle')}
                </p>
                {!isReadOnly && (
                  <div className="mt-4 flex items-center justify-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setBulkModalOpen(true)}
                      disabled={isAtCap}
                      title={isAtCap ? t('products.media.mediaLimitTooltip') : undefined}
                      className="gap-1.5"
                    >
                      <UploadCloud className="size-4" />
                      {t('products.media.bulkUpload')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setFormModalState({ open: true, asset: null })}
                      disabled={isAtCap}
                      title={isAtCap ? t('products.media.mediaLimitTooltip') : undefined}
                      className="gap-1.5"
                    >
                      <Plus className="size-4" />
                      {t('products.media.addMedia')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {filteredAssets.map((asset, index) => {
                  const isCover = asset.id === productCoverId;
                  const isVariantLead = variantLeadIds.has(asset.id);
                  const isHighlighted = targetAssetId === asset.id;
                  const isAllTab = activeFilter === 'all';
                  const canMoveLeft = isAllTab && index > 0 && !isReadOnly;
                  const canMoveRight = isAllTab && index < mediaAssets.length - 1 && !isReadOnly;
                  const canSetMain =
                    isAllTab &&
                    !isCover &&
                    asset.kind === 'image' &&
                    asset.status === 'active' &&
                    asset.imageType !== 'main' &&
                    asset.tags.length === 0 &&
                    !isReadOnly;
                  const isSelected = selectedAssetIds.has(asset.id);
                  const isDragging = draggedAssetId === asset.id;
                  const isDropTarget = dragOverAssetId === asset.id;

                  return (
                    <div
                      key={asset.id}
                      data-media-card
                      data-media-id={asset.id}
                      draggable={isAllTab && !isReadOnly && !reordering}
                      onDragStart={(e) => handleDragStart(e, asset.id)}
                      onDragOver={(e) => handleDragOver(e, asset.id)}
                      onDragLeave={handleDragLeave}
                      onDragEnd={handleDragEnd}
                      onDrop={(e) => void handleDrop(e, asset.id)}
                      className={`relative flex flex-col rounded-lg border bg-card overflow-hidden shadow-xs transition-all ${
                        isAllTab && !isReadOnly && !reordering
                          ? 'cursor-grab active:cursor-grabbing'
                          : ''
                      } ${
                        isHighlighted
                          ? 'ring-2 ring-primary ring-offset-2 animate-pulse border-primary'
                          : isSelected
                            ? 'border-primary ring-2 ring-primary/40 bg-primary/5'
                            : 'border-border hover:border-primary/50'
                      } ${isDragging ? 'opacity-40 border-dashed border-primary scale-[0.98]' : ''}`}
                    >
                      {/* Drop insertion indicators */}
                      {isDropTarget && dropPosition === 'before' && (
                        <span
                          className="absolute inset-y-0 -left-1 z-30 w-1.5 bg-primary rounded-full shadow-sm"
                          aria-hidden
                        />
                      )}
                      {isDropTarget && dropPosition === 'after' && (
                        <span
                          className="absolute inset-y-0 -right-1 z-30 w-1.5 bg-primary rounded-full shadow-sm"
                          aria-hidden
                        />
                      )}

                      {/* Media Thumbnail Container */}
                      <div className="relative aspect-square w-full bg-muted/40 overflow-hidden flex items-center justify-center group">
                        {asset.kind === 'image' ? (
                          <div
                            className={`relative size-full flex items-center justify-center group/img ${
                              isAllTab && !isReadOnly && !reordering
                                ? 'cursor-grab active:cursor-grabbing'
                                : 'cursor-pointer'
                            }`}
                            onClick={() => setInspectImageAsset(asset)}
                          >
                            <ResponsiveImage
                              fileKey={asset.fileKey}
                              src={
                                asset.url || resolveMediaUrl(asset.fileKey, STORAGE_PUBLIC_BASE_URL)
                              }
                              variants={asset.variants}
                              blurhash={asset.blurhash}
                              publicBaseUrl={STORAGE_PUBLIC_BASE_URL}
                              sizes="160px"
                              alt={asset.alt?.en ?? 'Product media'}
                              className="size-full object-cover transition-transform group-hover/img:scale-105"
                            />
                            <div className="absolute inset-0 bg-black/25 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center">
                              <button
                                type="button"
                                aria-label={t('products.media.inspectImage')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setInspectImageAsset(asset);
                                }}
                                className="rounded-full bg-background/90 text-foreground p-1.5 shadow-md flex items-center gap-1.5 text-xs font-medium px-2.5 cursor-pointer hover:bg-background transition-transform hover:scale-105"
                              >
                                <ZoomIn className="size-3.5" />
                                <span>{t('products.media.inspectImage')}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            className={`relative size-full flex items-center justify-center bg-black/80 group/video ${
                              isAllTab && !isReadOnly && !reordering
                                ? 'cursor-grab active:cursor-grabbing'
                                : 'cursor-pointer'
                            }`}
                            onClick={() => setPreviewVideoAsset(asset)}
                          >
                            {asset.posterKey ? (
                              <ResponsiveImage
                                fileKey={asset.posterKey}
                                src={
                                  asset.posterUrl ||
                                  resolveMediaUrl(asset.posterKey, STORAGE_PUBLIC_BASE_URL)
                                }
                                variants={asset.posterVariants}
                                blurhash={asset.blurhash}
                                publicBaseUrl={STORAGE_PUBLIC_BASE_URL}
                                sizes="160px"
                                alt={asset.alt?.en ?? 'Video poster thumbnail'}
                                className="size-full object-cover opacity-80 transition-opacity group-hover/video:opacity-90"
                              />
                            ) : null}
                            <div className="absolute inset-0 flex items-center justify-center">
                              <button
                                type="button"
                                className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform group-hover:scale-110 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring z-10"
                                aria-label={t('products.media.playPreview')}
                                title={t('products.media.playPreview')}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPreviewVideoAsset(asset);
                                }}
                              >
                                <Play className="size-5 fill-current ml-0.5" />
                              </button>
                            </div>
                            <div className="absolute bottom-2 right-2 flex items-center gap-1 z-10">
                              {asset.streamingManifests?.hls && (
                                <span
                                  data-testid="video-adaptive-badge"
                                  title="Adaptive bitrate stream (HLS / DASH)"
                                  className="rounded-md bg-emerald-600/90 backdrop-blur-xs px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-xs"
                                >
                                  HLS
                                </span>
                              )}
                              {asset.durationS != null && (
                                <span className="rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white transition-opacity group-hover:opacity-0">
                                  {asset.durationS}s
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Top Left Selection Checkbox & Badges */}
                        <div className="absolute top-2 left-2 flex flex-col gap-1 items-start z-20">
                          {!isReadOnly && (
                            <div className="flex items-center rounded-md bg-background/90 backdrop-blur-xs p-1 shadow-xs border border-border/60">
                              <Checkbox
                                checked={isSelected}
                                onCheckedChange={() => toggleSelectAsset(asset.id)}
                                aria-label={`Select media asset ${asset.fileKey}`}
                                className="size-4 cursor-pointer"
                                onClick={(e) => e.stopPropagation()}
                              />
                            </div>
                          )}
                          {asset.imageType === 'main' && asset.status === 'active' ? (
                            <span
                              title={t('products.media.badgeMain')}
                              aria-label={t('products.media.badgeMain')}
                              className="inline-flex size-5 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs"
                            >
                              <Star className="size-3 fill-current" />
                            </span>
                          ) : isCover ? (
                            <span
                              title={t('products.media.productCover')}
                              aria-label={t('products.media.productCover')}
                              className="inline-flex size-5 items-center justify-center rounded-full bg-amber-500 text-white shadow-xs"
                            >
                              <Star className="size-3 fill-current" />
                            </span>
                          ) : null}
                          {asset.imageType === 'infographic' && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 text-white px-1.5 py-0.5 text-[10px] font-semibold shadow-xs">
                              {t('products.media.badgeInfographic')}
                            </span>
                          )}
                          {asset.imageType === 'lifestyle' && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-purple-600 text-white px-1.5 py-0.5 text-[10px] font-semibold shadow-xs">
                              {t('products.media.badgeLifestyle')}
                            </span>
                          )}
                          {asset.imageType === 'size_chart' && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-indigo-600 text-white px-1.5 py-0.5 text-[10px] font-semibold shadow-xs">
                              {t('products.media.badgeSizeChart')}
                            </span>
                          )}
                          {!isCover && isVariantLead && (
                            <span
                              title={t('products.media.variantLead')}
                              aria-label={t('products.media.variantLead')}
                              className="inline-flex size-5 items-center justify-center rounded-full bg-sky-600 text-white shadow-xs"
                            >
                              <Tag className="size-3" />
                            </span>
                          )}
                        </div>

                        {/* Top Right Status Badge */}
                        <div className="absolute top-2 right-2 z-10">
                          <StatusBadge
                            tone={
                              asset.status === 'active'
                                ? 'success'
                                : asset.status === 'pending'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {asset.status === 'pending'
                              ? t('products.media.badgePending')
                              : asset.status === 'rejected'
                                ? t('products.media.badgeRejected')
                                : asset.status}
                          </StatusBadge>
                        </div>

                        {/* Hover Overlay Actions (Desktop) */}
                        {!isReadOnly && (
                          <div
                            className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5 p-2 pt-6 z-20"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canMoveLeft && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleMove(asset.id, 'left')}
                                disabled={reordering}
                                className="size-7 p-0 rounded-full bg-background/90 hover:bg-background text-foreground shrink-0"
                                aria-label={t('products.media.moveLeft')}
                                title={t('products.media.moveLeft')}
                              >
                                <ChevronLeft className="size-3.5" />
                              </Button>
                            )}
                            {canSetMain && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleSetAsMain(asset)}
                                disabled={reordering}
                                className="size-7 p-0 rounded-full bg-background/90 hover:bg-background text-foreground shrink-0 cursor-pointer"
                                aria-label={t('products.media.setAsMain')}
                                title={t('products.media.setAsMain')}
                              >
                                <Star className="size-3.5" />
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setFormModalState({ open: true, asset })}
                              className="size-7 p-0 rounded-full bg-background/90 hover:bg-background text-foreground shrink-0"
                              aria-label={t('products.media.edit')}
                              title={t('products.media.edit')}
                            >
                              <Edit2 className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              onClick={() => setDeleteTarget(asset)}
                              className="size-7 p-0 rounded-full shrink-0"
                              aria-label={t('products.media.delete')}
                              title={t('products.media.delete')}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                            {canMoveRight && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleMove(asset.id, 'right')}
                                disabled={reordering}
                                className="size-7 p-0 rounded-full bg-background/90 hover:bg-background text-foreground shrink-0"
                                aria-label={t('products.media.moveRight')}
                                title={t('products.media.moveRight')}
                              >
                                <ChevronRight className="size-3.5" />
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Card Details & Tagging */}
                      <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between text-xs">
                        <div>
                          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-mono">
                            <span className="flex items-center gap-1">
                              {asset.kind === 'video' ? (
                                <Film className="size-3" />
                              ) : (
                                <ImageIcon className="size-3" />
                              )}
                              {asset.kind}
                            </span>
                            <span>pos {asset.position + 1}</span>
                          </div>
                          {asset.alt?.en && (
                            <p className="mt-1 line-clamp-1 text-muted-foreground italic">
                              “{asset.alt.en}”
                            </p>
                          )}
                          {asset.kind === 'image' && (
                            <SmallPhotoNote width={asset.width} height={asset.height} />
                          )}
                          <MediaBackgroundControl
                            asset={asset}
                            disabled={isReadOnly}
                            onChanged={handleBackgroundChanged}
                          />
                        </div>

                        {/* Variant Tagging Section */}
                        <div className="border-t border-border/60 pt-2 space-y-1.5">
                          <span className="font-semibold text-foreground text-[11px] block">
                            {t('products.media.tagsTitle')}:
                          </span>

                          {productOptions.length === 0 ? (
                            <span className="text-[11px] text-muted-foreground italic block">
                              {t('products.media.untagged')}
                            </span>
                          ) : (
                            productOptions.map((po) => {
                              const ot = optionTypeMap.get(po.optionTypeId);
                              const otName =
                                ot?.name.en ??
                                po.optionTypeName?.en ??
                                po.optionTypeCode ??
                                'Option';
                              const currentTag = asset.tags.find(
                                (tg) => tg.optionTypeId === po.optionTypeId,
                              );
                              const isTaggingThis = taggingId === asset.id;

                              return (
                                <div
                                  key={po.optionTypeId}
                                  className="flex items-center gap-1.5 min-w-0"
                                >
                                  <label
                                    htmlFor={`tag-${asset.id}-${po.optionTypeId}`}
                                    className="text-[11px] text-muted-foreground w-12 shrink-0 truncate"
                                    title={otName}
                                  >
                                    {otName}:
                                  </label>
                                  <OptionValueCombobox
                                    id={`tag-${asset.id}-${po.optionTypeId}`}
                                    value={currentTag?.optionValueId || ''}
                                    onChange={(v) =>
                                      handleTagChange(
                                        asset.id,
                                        po.optionTypeId,
                                        v === '__none__' ? '' : v,
                                      )
                                    }
                                    values={[
                                      {
                                        id: '',
                                        code: '',
                                        label: t('products.media.untagged'),
                                      },
                                      ...po.values.map((v) => {
                                        const ov = ot?.values.find(
                                          (val) => val.id === v.optionValueId,
                                        );
                                        return {
                                          id: v.optionValueId,
                                          code: v.code,
                                          label: ov?.label.en ?? v.code,
                                          swatchHex: ov?.swatchHex ?? null,
                                        };
                                      }),
                                    ]}
                                    compact
                                    align="end"
                                    ariaLabel={`Tag ${otName}`}
                                    placeholder={t('products.media.untagged')}
                                    disabled={isReadOnly || isTaggingThis}
                                  />
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {selectedAssetIds.size > 0 && !isReadOnly && (
              <div
                data-testid="bulk-actions-bar"
                className="sticky bottom-0 inset-x-0 z-30 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/95 p-3 shadow-lg backdrop-blur-md"
              >
                <div className="flex items-center gap-2">
                  <span className="inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                    {selectedAssetIds.size}
                  </span>
                  <span className="text-sm font-medium">
                    {t('products.media.selectedCount', { count: selectedAssetIds.size })}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      bulkClearingTags ||
                      bulkDeleting ||
                      !mediaAssets.some((m) => selectedAssetIds.has(m.id) && m.tags.length > 0)
                    }
                    onClick={handleBulkClearTags}
                    className="flex items-center gap-1.5"
                  >
                    {bulkClearingTags ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <Tag className="size-3.5" />
                    )}
                    <span>{t('products.media.clearSelectedTags')}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={bulkDeleting || bulkClearingTags}
                    onClick={() => setBulkDeleteModalOpen(true)}
                    className="flex items-center gap-1.5"
                  >
                    {bulkDeleting ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <Trash2 className="size-3.5" />
                    )}
                    <span>{t('products.media.deleteSelected')}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={bulkDeleting || bulkClearingTags}
                    onClick={clearSelection}
                  >
                    {t('products.media.deselectAll')}
                  </Button>
                </div>
              </div>
            )}
          </ModalBody>

          <ModalFooter className="shrink-0 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between border-t border-border pt-3 gap-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              {onManageVariants && product && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onManageVariants(product);
                  }}
                  className="w-full sm:w-auto gap-1.5"
                >
                  <ArrowLeft className="size-4" />
                  {t('products.media.backToVariants')}
                </Button>
              )}
              {onConfigureOptions && product && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    onConfigureOptions(product);
                  }}
                  className="w-full sm:w-auto gap-1.5"
                >
                  <ArrowLeft className="size-4" />
                  {t('products.media.backToOptions')}
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => onOpenChange(false)}
            >
              {t('products.media.close')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Sub-modals */}
      {product && (
        <MediaFormModal
          open={formModalState.open}
          onOpenChange={(isOpen) => {
            if (!isOpen && hadConflictRef.current) {
              hadConflictRef.current = false;
              void loadData({ background: true });
            }
            setFormModalState((prev) => ({
              ...prev,
              open: isOpen,
            }));
          }}
          productId={product.id}
          asset={formModalState.asset}
          readOnly={isReadOnly}
          onConflict={() => {
            hadConflictRef.current = true;
          }}
          onSaved={handleMediaSaved}
        />
      )}

      {product && (
        <BulkMediaUploadModal
          open={bulkModalOpen}
          onOpenChange={setBulkModalOpen}
          productId={product.id}
          currentMediaCount={mediaAssets.length}
          onAssetCreated={handleMediaSaved}
        />
      )}

      <DeleteConfirmModal
        open={deleteTarget !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDeleteTarget(null);
        }}
        asset={deleteTarget}
        onConfirm={handleConfirmDelete}
        deleting={deleting}
      />

      <BulkDeleteConfirmModal
        open={bulkDeleteModalOpen}
        onOpenChange={setBulkDeleteModalOpen}
        count={selectedAssetIds.size}
        onConfirm={handleBulkDelete}
        deleting={bulkDeleting}
      />

      <VideoPreviewModal
        open={previewVideoAsset !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setPreviewVideoAsset(null);
        }}
        asset={previewVideoAsset}
        videoAssets={mediaAssets.filter((a) => a.kind === 'video')}
        readOnly={isReadOnly}
        onSelectAsset={(a) => setPreviewVideoAsset(a)}
        onEditAsset={(a) => setFormModalState({ open: true, asset: a })}
      />

      <ImageInspectionModal
        open={inspectImageAsset !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setInspectImageAsset(null);
        }}
        asset={inspectImageAsset}
        imageAssets={mediaAssets.filter((a) => a.kind === 'image')}
        readOnly={isReadOnly}
        onSelectAsset={(a) => setInspectImageAsset(a)}
        onEditAsset={(a) => setFormModalState({ open: true, asset: a })}
      />
    </>
  );
}
