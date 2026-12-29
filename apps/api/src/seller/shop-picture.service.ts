import { Injectable } from '@nestjs/common';
import {
  detectMediaFileType,
  SHOP_PICTURE_DIMENSIONS,
  SHOP_PICTURE_STORAGE_PREFIX,
  type ShopPictureKind,
  type ShopPictureUploadUrlRequest,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { publicMediaUrl } from '../common/media-url.js';
import { validateBannerImage } from '../storage/campaign-banner.js';
import { assertImageAllowed } from '../storage/rekognition-moderation.js';
import { StorageService } from '../storage/storage.service.js';

/** What a save asks for: a new upload, `null` to remove the picture, or nothing to keep it. */
export interface ShopPictureChange {
  logoKey?: string | null | undefined;
  bannerKey?: string | null | undefined;
}

/**
 * Logo and banner of a shop (RV-27). They are uploaded under the account's own folder, which also
 * works in the sign-up wizard, before there is a seller. The columns `logo_url` and `banner_url`
 * hold the storage key; shops from before still have an outside address there until they change it.
 */
@Injectable()
export class ShopPictureService {
  constructor(private readonly storage: StorageService) {}

  createUploadUrl(
    accountId: string,
    request: ShopPictureUploadUrlRequest,
  ): Promise<UploadUrlResponse> {
    return this.storage.createUploadUrl({
      ownerType: SHOP_PICTURE_STORAGE_PREFIX,
      ownerId: accountId,
      fileName: request.fileName,
      contentType: request.contentType,
      label: request.kind,
    });
  }

  /** The columns to write, after checking that each new picture is this account's own and usable. */
  async columns(
    accountId: string,
    change: ShopPictureChange,
  ): Promise<{ logoUrl?: string | null; bannerUrl?: string | null }> {
    if (change.logoKey) await this.assertUsable(accountId, 'logo', change.logoKey);
    if (change.bannerKey) await this.assertUsable(accountId, 'banner', change.bannerKey);
    return {
      ...(change.logoKey !== undefined ? { logoUrl: change.logoKey } : {}),
      ...(change.bannerKey !== undefined ? { bannerUrl: change.bannerKey } : {}),
    };
  }

  url(stored: string | null): string | null {
    return stored ? publicMediaUrl(this.storage.getEnv().STORAGE_PUBLIC_BASE_URL, stored) : null;
  }

  private async assertUsable(accountId: string, kind: ShopPictureKind, key: string): Promise<void> {
    const refuse = (): AppError =>
      AppError.validation(
        [{ field: `${kind}Key`, rule: 'invalid', message: 'errors.field.invalid' }],
        `the ${kind} is not a picture uploaded by this account`,
      );
    if (!key.startsWith(`${SHOP_PICTURE_STORAGE_PREFIX}/${accountId}/`)) throw refuse();
    if (!(await this.storage.fileExists(key))) throw refuse();
    const uploaded = await this.storage.readFileBuffer(key);
    const { buffer } = await validateBannerImage(uploaded, key, SHOP_PICTURE_DIMENSIONS[kind]);
    // With S3 the browser writes to the bucket itself; local uploads were checked on the way in.
    const env = this.storage.getEnv();
    if (env.STORAGE_PROVIDER !== 's3') return;
    await assertImageAllowed(buffer, key, env);
    await this.storage.saveFile(key, buffer, detectMediaFileType(buffer)?.mimeType);
  }
}
