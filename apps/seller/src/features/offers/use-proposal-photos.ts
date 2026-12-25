'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MEDIA_MAX_FILE_SIZE_BYTES,
  SELLER_PROPOSAL_MAX_PHOTOS,
  type ProposalPhoto,
  type SellerNewPhoto,
} from '@shopnetic/contracts';
import { readImageSize } from '@shopnetic/ui';
import {
  discardProposalPhoto,
  photoMimeType,
  PhotoUploadError,
  uploadProposalPhoto,
  type PhotoError,
} from './proposal-photos-api';

export interface PhotoItem {
  id: string;
  /** The address of the picture, or a local one while it is only in this form. */
  url: string;
  width: number | null;
  height: number | null;
  /** Null for a photo the proposal already has. */
  file: File | null;
  fileKey: string | null;
  error: PhotoError | null;
}

export type PhotoNotice = { kind: 'type' | 'size'; name: string } | { kind: 'tooMany' };

export function isUploading(photo: PhotoItem): boolean {
  return photo.file !== null && photo.fileKey === null && photo.error === null;
}

export interface ProposalPhotos {
  items: PhotoItem[];
  notice: PhotoNotice | null;
  add: (files: readonly File[]) => void;
  remove: (id: string) => void;
  move: (id: string, by: -1 | 1) => void;
  retry: (id: string) => void;
  /** Starts again from the saved photos. Unsent uploads are deleted unless they were `sent`. */
  reset: (saved: readonly ProposalPhoto[], sent?: boolean) => void;
}

export function useProposalPhotos(): ProposalPhotos {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [notice, setNotice] = useState<PhotoNotice | null>(null);
  // The list as it is now, for uploads that end after the seller changed it.
  const current = useRef<PhotoItem[]>([]);

  const change = useCallback((next: PhotoItem[]) => {
    current.current = next;
    setItems(next);
  }, []);
  const patch = useCallback(
    (id: string, values: Partial<PhotoItem>) => {
      change(current.current.map((p) => (p.id === id ? { ...p, ...values } : p)));
    },
    [change],
  );

  const upload = useCallback(
    async (id: string, file: File) => {
      try {
        const size = await readImageSize(file);
        if (size?.width === 0) throw new PhotoUploadError('type');
        if (size) patch(id, size);
        const fileKey = await uploadProposalPhoto(file);
        if (current.current.some((p) => p.id === id)) patch(id, { fileKey });
        else discardProposalPhoto(fileKey);
      } catch (err) {
        patch(id, { error: err instanceof PhotoUploadError ? err.reason : 'server' });
      }
    },
    [patch],
  );

  const add = useCallback(
    (files: readonly File[]) => {
      let nextNotice: PhotoNotice | null = null;
      const fresh: { item: PhotoItem; file: File }[] = [];
      for (const file of files) {
        if (!photoMimeType(file)) {
          nextNotice = { kind: 'type', name: file.name };
        } else if (file.size > MEDIA_MAX_FILE_SIZE_BYTES) {
          nextNotice = { kind: 'size', name: file.name };
        } else if (current.current.length + fresh.length >= SELLER_PROPOSAL_MAX_PHOTOS) {
          nextNotice = { kind: 'tooMany' };
          break;
        } else {
          const item: PhotoItem = {
            id: crypto.randomUUID(),
            url: URL.createObjectURL(file),
            width: null,
            height: null,
            file,
            fileKey: null,
            error: null,
          };
          fresh.push({ item, file });
        }
      }
      setNotice(nextNotice);
      change([...current.current, ...fresh.map((f) => f.item)]);
      for (const { item, file } of fresh) void upload(item.id, file);
    },
    [change, upload],
  );

  const remove = useCallback(
    (id: string) => {
      const gone = current.current.find((p) => p.id === id);
      if (!gone) return;
      release(gone);
      setNotice(null);
      change(current.current.filter((p) => p.id !== id));
    },
    [change],
  );

  const move = useCallback(
    (id: string, by: -1 | 1) => {
      const next = [...current.current];
      const from = next.findIndex((p) => p.id === id);
      const [photo] = next.splice(from, 1);
      if (from < 0 || !photo) return;
      next.splice(Math.max(0, from + by), 0, photo);
      change(next);
    },
    [change],
  );

  const retry = useCallback(
    (id: string) => {
      const file = current.current.find((p) => p.id === id)?.file;
      if (!file) return;
      patch(id, { error: null });
      void upload(id, file);
    },
    [patch, upload],
  );

  const reset = useCallback(
    (saved: readonly ProposalPhoto[], sent = false) => {
      for (const photo of current.current) release(photo, sent);
      setNotice(null);
      change(saved.map((p) => ({ ...p, file: null, fileKey: null, error: null })));
    },
    [change],
  );

  // Leaving the page with the form open.
  useEffect(
    () => () => {
      for (const photo of current.current) release(photo);
      current.current = [];
    },
    [],
  );

  return { items, notice, add, remove, move, retry, reset };
}

function release(photo: PhotoItem, sent = false): void {
  if (photo.file) URL.revokeObjectURL(photo.url);
  if (photo.fileKey && !sent) discardProposalPhoto(photo.fileKey);
}

/** What the API gets for a photo that was added in this form. */
export function newPhotoOf(photo: PhotoItem): SellerNewPhoto | null {
  if (!photo.fileKey) return null;
  return {
    fileKey: photo.fileKey,
    ...(photo.width && photo.height ? { width: photo.width, height: photo.height } : {}),
  };
}
