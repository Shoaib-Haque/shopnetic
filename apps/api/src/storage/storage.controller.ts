import { unlink } from 'node:fs/promises';
import sharp from 'sharp';
import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  Inject,
  Optional,
  Options,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { Permission } from '@shopnetic/auth';
import {
  detectMediaFileType,
  generatePosterCandidatesRequestSchema,
  getMediaKindFromKey,
  MEDIA_MAX_FILE_SIZE_BYTES,
  MEDIA_VIDEO_MAX_DURATION_SECONDS,
  MEDIA_VIDEO_MAX_DIMENSION,
  requestUploadUrlSchema,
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
import { StorageService } from './storage.service.js';
import { probeVideoStructure } from './video-probe.js';
import { checkImageContentModeration } from './rekognition-moderation.js';
import { createLogger } from '@shopnetic/observability';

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
}
