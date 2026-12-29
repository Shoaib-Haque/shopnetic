import { SELLER_PHOTO_MIME_TYPES, type SellerPhotoUploadUrlRequest } from '@shopnetic/contracts';
import { PhotoUploadError, uploadPhoto } from '@/features/common/upload/photo-upload';

export { PhotoUploadError, type PhotoError } from '@/features/common/upload/photo-upload';

export function photoMimeType(file: File): SellerPhotoUploadUrlRequest['contentType'] | null {
  return SELLER_PHOTO_MIME_TYPES.find((type) => type === file.type) ?? null;
}

/** Uploads one photo and returns its file key for the proposal (plan/54 SR-T18). */
export async function uploadProposalPhoto(file: File): Promise<string> {
  const contentType = photoMimeType(file);
  if (!contentType) throw new PhotoUploadError('type');
  return (await uploadPhoto('/api/seller/products/photo-upload-url', { contentType }, file))
    .fileKey;
}

/** Tidies up a photo that was taken out again. The seller does not wait for it. */
export function discardProposalPhoto(fileKey: string): void {
  void fetch('/api/seller/products/photo-upload-discard', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileKey }),
  }).catch(() => undefined);
}
