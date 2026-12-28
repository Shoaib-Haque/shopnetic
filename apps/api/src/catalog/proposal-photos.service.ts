import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  detectMediaFileType,
  resolveMediaUrl,
  type ChooseBackgroundRequest,
  type ProposalPhoto,
  type SellerNewPhoto,
  type SellerPhotoRef,
  type SellerPhotoUploadUrlRequest,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { backgroundColumns, toMediaBackground } from './media-background.js';
import { MediaService } from './media.service.js';

const EXTENSION: Record<SellerPhotoUploadUrlRequest['contentType'], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/avif': '.avif',
};

/**
 * Photos of a seller's own proposal (plan/54 SR-D12, SR-T18). Uploads go under the seller's folder, so
 * a shop can only attach or delete its own files; everything else is the normal product media.
 */
@Injectable()
export class ProposalPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
  ) {}

  createUploadUrl(
    sellerId: string,
    request: SellerPhotoUploadUrlRequest,
  ): Promise<UploadUrlResponse> {
    // The ending follows the declared type, whatever the file was called.
    const base = request.fileName.replace(/\.[^.]*$/, '') || 'photo';
    return this.storage.createUploadUrl({
      ownerType: 'product',
      ownerId: sellerId,
      fileName: `${base}${EXTENSION[request.contentType]}`,
      contentType: request.contentType,
    });
  }

  /** Deletes an upload the seller did not use after all. A photo on a product is never touched. */
  async discard(sellerId: string, fileKey: string): Promise<boolean> {
    return this.isOwnUpload(sellerId, fileKey) ? this.media.deleteTempFile(fileKey) : false;
  }

  /** Every new file is the seller's own, unused, and really a picture. Call before writing anything. */
  async assertUsable(sellerId: string, photos: readonly SellerPhotoRef[]): Promise<void> {
    const fresh = photos.filter(isNew);
    const invalid = (detail: string): AppError =>
      AppError.validation(
        [{ field: 'photos', rule: 'invalid', message: 'errors.field.invalid' }],
        detail,
      );
    if (new Set(photos.map((p) => ('mediaId' in p ? p.mediaId : p.fileKey))).size < photos.length) {
      throw invalid('the same photo is in the list twice');
    }
    const keys = fresh.map((p) => p.fileKey);
    const used = await this.prisma.mediaAsset.findFirst({
      where: {
        OR: [
          { fileKey: { in: keys } },
          { originalFileKey: { in: keys } },
          { cutoutFileKey: { in: keys } },
        ],
      },
      select: { id: true },
    });
    if (used) throw invalid('a photo already belongs to a product');
    for (const { fileKey } of fresh) {
      if (!this.isOwnUpload(sellerId, fileKey) || !(await this.storage.fileExists(fileKey))) {
        throw invalid('unknown photo');
      }
      const header = await this.storage.readHeaderBytes(fileKey, 64);
      if (!header || detectMediaFileType(header)?.kind !== 'image') {
        throw new AppError('MEDIA_TYPE_INVALID', 415, { detail: 'the file is not a photo' });
      }
    }
  }

  /** Makes the photos of a draft exactly this list, in this order. */
  async apply(
    productId: string,
    photos: readonly SellerPhotoRef[],
    actor: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    const current = await this.prisma.mediaAsset.findMany({
      where: { ownerType: 'product', ownerId: productId, kind: 'image' },
      select: { id: true },
    });
    const currentIds = new Set(current.map((c) => c.id));
    const keep = new Set(photos.flatMap((p) => ('mediaId' in p ? [p.mediaId] : [])));
    if ([...keep].some((id) => !currentIds.has(id))) {
      throw new AppError('NOT_FOUND', 404, { detail: 'photo not found on this proposal' });
    }
    // New ones first: if one fails, nothing the seller had is gone.
    const order: string[] = [];
    for (const photo of photos) {
      order.push(isNew(photo) ? await this.add(productId, photo, actor, meta) : photo.mediaId);
    }
    for (const id of currentIds) {
      if (!keep.has(id)) await this.media.remove(id, actor, meta);
    }
    if (order.length > 1) await this.media.reorder('product', productId, order, actor, meta);
  }

  async forProducts(productIds: readonly string[]): Promise<Map<string, ProposalPhoto[]>> {
    const rows = await this.prisma.mediaAsset.findMany({
      where: { ownerType: 'product', ownerId: { in: [...productIds] }, kind: 'image' },
      select: { id: true, ownerId: true, width: true, height: true, ...backgroundColumns },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    });
    const baseUrl = this.storage.getEnv().STORAGE_PUBLIC_BASE_URL;
    const result = new Map<string, ProposalPhoto[]>();
    for (const row of rows) {
      const list = result.get(row.ownerId) ?? [];
      list.push({
        id: row.id,
        url: resolveMediaUrl(row.fileKey, baseUrl),
        width: row.width,
        height: row.height,
        background: toMediaBackground(row, baseUrl),
      });
      result.set(row.ownerId, list);
    }
    return result;
  }

  /** The seller's choice for a photo of their own proposal, until staff approved it. */
  async chooseBackground(
    productId: string,
    photoId: string,
    choice: ChooseBackgroundRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    const photo = await this.prisma.mediaAsset.findFirst({
      where: { id: photoId, ownerType: 'product', ownerId: productId, kind: 'image' },
      select: { id: true },
    });
    if (!photo)
      throw new AppError('NOT_FOUND', 404, { detail: 'photo not found on this proposal' });
    await this.media.chooseBackground(photoId, choice, actor, meta);
  }

  private async add(
    productId: string,
    { fileKey, width, height, keepOriginal }: SellerNewPhoto,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<string> {
    const asset = await this.media.create(
      'product',
      productId,
      { kind: 'image', fileKey, width, height },
      actor,
      meta,
      { keepOriginal },
    );
    return asset.id;
  }

  private isOwnUpload(sellerId: string, fileKey: string): boolean {
    return fileKey.startsWith(`product/${sellerId}/`) && !fileKey.includes('..');
  }
}

function isNew(photo: SellerPhotoRef): photo is SellerNewPhoto {
  return 'fileKey' in photo;
}
