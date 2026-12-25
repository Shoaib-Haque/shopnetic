import { unlink } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import sharp from 'sharp';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Optional,
  Options,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Permission } from '@shopnetic/auth';
import {
  BULK_IMPORT_MAX_FILE_BYTES,
  DIGITAL_MAX_FILE_BYTES,
  DIGITAL_STORAGE_PREFIX,
  detectMediaFileType,
  generatePosterCandidatesRequestSchema,
  getMediaKindFromKey,
  MEDIA_MAX_FILE_SIZE_BYTES,
  MEDIA_VIDEO_MAX_DURATION_SECONDS,
  MEDIA_VIDEO_MAX_DIMENSION,
  requestUploadUrlSchema,
  SELLER_APPEAL_FILE_MAX_BYTES,
  type GeneratePosterCandidatesRequest,
  type PosterCandidatesResponse,
  type RequestUploadUrlRequest,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { StaffAuthGuard } from '../auth/staff-auth.guard.js';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { ZodBodyPipe } from '../common/zod-body.pipe.js';
import { ok } from '../common/envelope.js';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { APPEAL_STORAGE_PREFIX, sniffAppealFile } from '../seller/appeal-file.js';
import { StorageService, isSafeDownloadName } from './storage.service.js';
import { validateAndProcessMessageAttachment } from './message-attachment.js';
import { validateCampaignBannerBuffer } from './campaign-banner.js';
import { probeVideoStructure } from './video-probe.js';
import { checkImageContentModeration } from './rekognition-moderation.js';
import { createLogger } from '@shopnetic/observability';
import { XLSX_MIME } from '../common/table-export.js';

const log = createLogger({ service: 'storage-controller' });

const uploadUrlBody = new ZodBodyPipe(requestUploadUrlSchema);
const posterCandidatesBody = new ZodBodyPipe(generatePosterCandidatesRequestSchema);

@Controller('admin/v1')
export class StorageController {
  constructor(
    private readonly storage: StorageService,
    @Optional() @Inject(API_ENV) private readonly env?: ApiEnv,
  ) {}

  @Post('media/upload-url')
  @UseGuards(StaffAuthGuard, PermissionGuard)
  @RequirePermission(Permission.PRODUCT_MANAGE)
  async getUploadUrl(
    @Req() req: Request,
    @Body(uploadUrlBody) body: RequestUploadUrlRequest,
  ): Promise<{ data: UploadUrlResponse; meta: { requestId: string } }> {
    const res = await this.storage.createUploadUrl(body);
    return ok(req, res);
  }

  @Post('media/poster-candidates')
  @UseGuards(StaffAuthGuard, PermissionGuard)
  @RequirePermission(Permission.PRODUCT_MANAGE)
  async getPosterCandidates(
    @Req() req: Request,
    @Body(posterCandidatesBody) body: GeneratePosterCandidatesRequest,
  ): Promise<{ data: PosterCandidatesResponse; meta: { requestId: string } }> {
    const candidates = await this.storage.generateAndSavePosterCandidates(body.fileKey);
    return ok(req, { candidates });
  }

  /**
   * CORS preflight and OPTIONS handler for direct storage uploads.
   */
  @Options('storage/upload')
  @HttpCode(204)
  optionsUpload(): void {
    // 204 No Content for preflight / direct OPTIONS requests
  }

  /**
   * Local dev upload handler for binary PUT requests generated via `createUploadUrl`.
   * Authenticated via HMAC signature query parameters (mirrors S3 presigned URL semantics).
   */
  @Put('storage/upload')
  @HttpCode(200)
  async uploadLocal(
    @Req() req: Request,
    @Query('key') key?: string,
    @Query('token') token?: string,
    @Query('expires') expiresStr?: string,
  ): Promise<{ status: string }> {
    if (!key || !token || !expiresStr) {
      throw new ForbiddenException('Missing upload credentials');
    }
    // Independently validate key server-side against path traversal and illegal formats
    this.storage.assertSafeStorageKey(key);

    const expires = Number(expiresStr);
    if (!Number.isFinite(expires) || !this.storage.verifyToken(key, token, expires)) {
      throw new ForbiddenException('Invalid or expired upload signature');
    }

    // plan/51 DG-P5: digital files (up to 500 MB) are streamed to disk, never buffered.
    if (key.startsWith(DIGITAL_STORAGE_PREFIX)) {
      await this.storage.saveLocalStream(key, req, DIGITAL_MAX_FILE_BYTES);
      return { status: 'ok' };
    }

    let fileBuffer: Buffer;
    if (Buffer.isBuffer(req.body)) {
      fileBuffer = req.body;
    } else {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > MEDIA_MAX_FILE_SIZE_BYTES) {
          throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
            detail: `File size exceeds the 50MB limit (${MEDIA_MAX_FILE_SIZE_BYTES} bytes)`,
          });
        }
        chunks.push(buf);
      }
      fileBuffer = Buffer.concat(chunks);
    }

    // Branch 1: Bulk CSV import files
    if (key.startsWith('import/')) {
      if (fileBuffer.length > BULK_IMPORT_MAX_FILE_BYTES) {
        throw new AppError('IMPORT_FILE_TOO_LARGE', 413, {
          detail: `CSV file exceeds the 5MB limit (${BULK_IMPORT_MAX_FILE_BYTES} bytes)`,
        });
      }
      await this.storage.saveLocalFile(key, fileBuffer);
      return { status: 'ok' };
    }

    // plan/53 SD-T14: seller appeal proof (private): PDF, JPEG or PNG up to 10 MB, kept as sent.
    if (key.startsWith(APPEAL_STORAGE_PREFIX)) {
      if (fileBuffer.length > SELLER_APPEAL_FILE_MAX_BYTES) {
        throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
          detail: 'Appeal file exceeds the 10MB limit',
        });
      }
      if (!sniffAppealFile(fileBuffer)) {
        throw new AppError('MEDIA_TYPE_INVALID', 415, {
          detail: 'Appeal file must be a PDF, JPEG or PNG',
        });
      }
      await this.storage.saveLocalFile(key, fileBuffer);
      return { status: 'ok' };
    }

    // Branch 2: KYC private documents (PDF or image)
    if (key.startsWith('kyc/')) {
      const KYC_MAX_BYTES = 10 * 1024 * 1024; // 10MB
      if (fileBuffer.length > KYC_MAX_BYTES) {
        throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
          detail: 'KYC document exceeds the 10MB limit',
        });
      }
      const isPdf =
        fileBuffer.length >= 4 &&
        fileBuffer[0] === 0x25 &&
        fileBuffer[1] === 0x50 &&
        fileBuffer[2] === 0x44 &&
        fileBuffer[3] === 0x46;

      if (!isPdf) {
        const detected = detectMediaFileType(fileBuffer);
        if (!detected || detected.kind !== 'image') {
          throw new AppError('MEDIA_TYPE_INVALID', 415, {
            detail: 'KYC document must be a valid PDF or image file (JPEG, PNG, WebP)',
          });
        }
      }
      await this.storage.saveLocalFile(key, fileBuffer);
      return { status: 'ok' };
    }

    // Branch 3: Messaging attachments (plan/48 MS-T8: JPG, PNG, WebP, GIF, PDF; max 10MB)
    if (key.startsWith('messages/')) {
      const env = this.env ?? this.storage.getEnv?.();
      const processed = await validateAndProcessMessageAttachment(fileBuffer, key, env);
      await this.storage.saveLocalFile(key, processed.buffer);
      return { status: 'ok' };
    }

    // Branch 4: Campaign & slot banners (plan/49 CM-T28, CM-T50: JPG, PNG, WebP; max 5MB; min dimensions)
    if (key.startsWith('campaign/') || key.startsWith('slot/')) {
      const base = basename(key);
      const slotMatch = /^\d+-[0-9a-f]+-(desktop|mobile)-/.exec(base);
      const slot =
        slotMatch?.[1] === 'mobile' || base.startsWith('mobile-')
          ? 'mobile'
          : slotMatch?.[1] === 'desktop' || base.startsWith('desktop-')
            ? 'desktop'
            : null;
      const validated = await validateCampaignBannerBuffer(fileBuffer, key, slot);
      await this.storage.saveLocalFile(key, validated.buffer);
      return { status: 'ok' };
    }

    if (fileBuffer.length > MEDIA_MAX_FILE_SIZE_BYTES) {
      throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
        detail: `File size exceeds the 50MB limit (${MEDIA_MAX_FILE_SIZE_BYTES} bytes)`,
      });
    }

    const detected = detectMediaFileType(fileBuffer);
    if (!detected) {
      throw new AppError('MEDIA_TYPE_INVALID', 415, {
        detail: 'Invalid or unsupported media file format',
      });
    }

    const keyKind = getMediaKindFromKey(key);
    if (keyKind && detected.kind !== keyKind) {
      throw new AppError('MEDIA_TYPE_INVALID', 415, {
        detail: `File content does not match extension kind "${keyKind}"`,
      });
    }

    if (detected.kind === 'image') {
      try {
        fileBuffer = await sharp(fileBuffer, { animated: detected.mimeType === 'image/gif' })
          .rotate()
          .toBuffer();
      } catch {
        throw new AppError('MEDIA_TYPE_INVALID', 415, {
          detail: 'Corrupt or unreadable image file',
        });
      }

      const env = this.env ?? this.storage.getEnv?.();
      let moderation = {
        prohibited: false,
        labels: [] as { name: string; confidence: number }[],
      };
      try {
        moderation = await checkImageContentModeration(fileBuffer, {
          enabled: env?.REKOGNITION_ENABLED,
          region: env?.REKOGNITION_REGION,
          minConfidence: env?.REKOGNITION_MIN_CONFIDENCE,
          accessKeyId: env?.REKOGNITION_ACCESS_KEY_ID || env?.STORAGE_ACCESS_KEY_ID,
          secretAccessKey: env?.REKOGNITION_SECRET_ACCESS_KEY || env?.STORAGE_SECRET_ACCESS_KEY,
          filenameHint: key,
        });
      } catch (err) {
        log.warn(
          { key, err: err instanceof Error ? err.message : String(err) },
          'Failed to check image moderation via Rekognition; failing open',
        );
      }

      if (moderation.prohibited) {
        throw new AppError('MEDIA_CONTENT_PROHIBITED', 422, {
          detail: `Media content prohibited: ${
            moderation.labels.map((l) => `${l.name} (${Math.round(l.confidence)}%)`).join(', ') ||
            'inappropriate material detected'
          }`,
        });
      }
    }

    const fullPath = this.storage.assertSafeStorageKey(key);
    await this.storage.saveLocalFile(key, fileBuffer);

    if (detected.kind === 'video') {
      let duration: number;
      let width: number | undefined;
      let height: number | undefined;
      try {
        const probeResult = await probeVideoStructure(fullPath);
        duration = probeResult.durationS;
        width = probeResult.width;
        height = probeResult.height;
      } catch (err) {
        await unlink(fullPath).catch(() => {});
        if (err instanceof AppError) throw err;
        throw new AppError('MEDIA_TYPE_INVALID', 415, {
          detail: 'Failed to probe video file format',
        });
      }

      if (duration > MEDIA_VIDEO_MAX_DURATION_SECONDS) {
        await unlink(fullPath).catch(() => {});
        throw new AppError('MEDIA_VIDEO_DURATION_EXCEEDED', 422, {
          detail: 'Video exceeds maximum permitted duration of 120 seconds',
        });
      }

      if (
        width !== undefined &&
        height !== undefined &&
        Math.max(width, height) > MEDIA_VIDEO_MAX_DIMENSION
      ) {
        await unlink(fullPath).catch(() => {});
        throw new AppError('MEDIA_VIDEO_RESOLUTION_EXCEEDED', 422, {
          detail: `Video resolution exceeds maximum permitted dimension of ${MEDIA_VIDEO_MAX_DIMENSION}px on the longer edge (${Math.max(width, height)}px)`,
        });
      }
    }

    return { status: 'ok' };
  }

  /**
   * Local dev view/download handler for binary GET requests generated via `createViewUrl`.
   * Authenticated via HMAC signature query parameters (mirrors S3 presigned GET URL semantics).
   */
  @Get('storage/view')
  async viewLocal(
    @Req() req: Request,
    @Res() res: Response,
    @Query('key') key?: string,
    @Query('token') token?: string,
    @Query('expires') expiresStr?: string,
    @Query('download') download?: string,
  ): Promise<void> {
    if (!key || !token || !expiresStr) {
      throw new ForbiddenException('Missing view credentials');
    }
    const expires = Number(expiresStr);
    if (!Number.isFinite(expires) || !this.storage.verifyToken(key, token, expires)) {
      throw new ForbiddenException('Invalid or expired view signature');
    }
    this.storage.assertSafeStorageKey(key);
    const data = await this.storage.readFileBuffer(key);

    const ext = extname(key).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.csv': 'text/csv',
      '.xlsx': XLSX_MIME,
    };
    res.setHeader('Content-Type', mimeMap[ext] ?? 'application/octet-stream');
    // Shown with <img> by apps on another origin, like a signed S3 link; helmet would block that.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (download && isSafeDownloadName(download)) {
      res.setHeader('Content-Disposition', `attachment; filename="${download}"`);
    }
    res.send(data);
  }
}
