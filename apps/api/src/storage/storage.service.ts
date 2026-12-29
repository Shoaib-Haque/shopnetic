import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, type Dirent } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { basename, dirname, extname, relative, resolve, sep } from 'node:path';
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  isInternalStorageKey,
  type CampaignBannerUploadUrlRequest,
  type SlotImageKind,
  type SlotImageUploadUrlRequest,
  type UploadUrlResponse,
} from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import {
  MESSAGE_ALLOWED_MIME_TYPES,
  inspectMessageAttachment,
  isAllowedMessageExtensionForMime,
  validateAndProcessMessageAttachment,
} from './message-attachment.js';
import { isPublicUploadPrefix } from './upload-visibility.js';
import { probeVideoDuration } from './video-probe.js';
import { generatePosterCandidates } from './poster-generator.js';

export { isInternalStorageKey };

export interface GenericUploadUrlRequest {
  ownerType: string;
  ownerId: string;
  fileName: string;
  contentType: string;
  isPrivate?: boolean;
  customPrefix?: string;
  /** A fixed word of ours at the end of the key, e.g. which banner it is. Never user text. */
  label?: string;
  /** Message attachments only: the other side sees the name, which is read back from the key. */
  keepName?: boolean;
}

/** Mock moderation (REKOGNITION_ENABLED off) refuses a picture whose key holds this word. */
const MOCK_REFUSED = 'fail_moderation';

function cleanName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'media';
}

/** A file name safe to put in a Content-Disposition header as is. */
export function isSafeDownloadName(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,80}$/.test(name) && !name.startsWith('.');
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3Client?: S3Client;
  private readonly hmacSecret: string;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {
    if (env.STORAGE_HMAC_SECRET) {
      this.hmacSecret = env.STORAGE_HMAC_SECRET;
    } else if (env.NODE_ENV === 'test') {
      this.hmacSecret = 'test-storage-hmac-secret-32-chars-long';
    } else if (env.NODE_ENV === 'development') {
      this.hmacSecret = randomBytes(32).toString('hex');
      this.logger.warn(
        'STORAGE_HMAC_SECRET unset; generated an ephemeral 32-byte secret for local storage tokens.',
      );
    } else if (env.STORAGE_PROVIDER === 'local') {
      throw new Error('STORAGE_HMAC_SECRET must be configured in production for local storage');
    } else {
      // In production with S3 provider, HMAC tokens are not used
      this.hmacSecret = '';
    }

    if (env.STORAGE_PROVIDER === 's3') {
      this.s3Client = new S3Client({
        region: env.STORAGE_REGION,
        forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
        ...(env.STORAGE_ENDPOINT ? { endpoint: env.STORAGE_ENDPOINT } : {}),
        ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
          ? {
              credentials: {
                accessKeyId: env.STORAGE_ACCESS_KEY_ID,
                secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
              },
            }
          : {}),
      });
    }
  }

  getEnv(): ApiEnv {
    return this.env;
  }

  async createUploadUrl(request: GenericUploadUrlRequest): Promise<UploadUrlResponse> {
    const givenExt = extname(request.fileName);
    const ext = /^\.[a-z0-9]{1,8}$/i.test(givenExt) ? givenExt.toLowerCase() : '.bin';
    // The key is ours: a file name can hold a person's name or worse (RV-47).
    const parts = [String(Date.now()), randomBytes(16).toString('hex')];
    if (request.label) parts.push(request.label);
    if (request.keepName) parts.push(cleanName(basename(request.fileName, givenExt)));
    else if (!this.env.REKOGNITION_ENABLED && request.fileName.includes(MOCK_REFUSED)) {
      parts.push(MOCK_REFUSED);
    }
    const prefix = request.customPrefix ?? request.ownerType;
    const fileKey = `${prefix}/${request.ownerId}/${parts.join('-')}${ext}`;

    const baseUrl = this.env.STORAGE_PUBLIC_BASE_URL.replace(/\/$/, '');
    const isPublic = !request.isPrivate && isPublicUploadPrefix(prefix);
    const publicUrl = isPublic ? `${baseUrl}/${fileKey}` : '';

    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      const command = new PutObjectCommand({
        Bucket: this.env.STORAGE_BUCKET,
        Key: fileKey,
        ContentType: request.contentType,
      });
      const uploadUrl = await getSignedUrl(this.s3Client, command, { expiresIn: 900 });
      return { uploadUrl, fileKey, publicUrl };
    }

    // Local dev mode: sign URL pointing to local upload endpoint
    const expires = Date.now() + 15 * 60 * 1000;
    const token = this.signToken(fileKey, expires);
    const uploadBaseUrl = this.env.STORAGE_UPLOAD_BASE_URL.replace(/\/$/, '');
    const uploadUrl = `${uploadBaseUrl}/admin/v1/storage/upload?key=${encodeURIComponent(fileKey)}&token=${token}&expires=${expires}`;

    return { uploadUrl, fileKey, publicUrl };
  }

  async createBannerUploadUrl(opts: {
    prefix: 'campaign' | 'slot';
    ownerId?: string | undefined;
    slot: SlotImageKind;
    fileName: string;
    contentType: string;
  }): Promise<UploadUrlResponse> {
    const ownerId = opts.ownerId ?? randomUUID();
    return this.createUploadUrl({
      ownerType: opts.prefix,
      ownerId,
      fileName: opts.fileName,
      label: opts.slot,
      contentType: opts.contentType,
      isPrivate: false,
      customPrefix: opts.prefix,
    });
  }

  async createCampaignBannerUploadUrl(
    req: CampaignBannerUploadUrlRequest,
  ): Promise<UploadUrlResponse> {
    return this.createBannerUploadUrl({
      prefix: 'campaign',
      ownerId: req.campaignId,
      slot: req.slot,
      fileName: req.fileName,
      contentType: req.contentType,
    });
  }

  async createSlotImageUploadUrl(req: SlotImageUploadUrlRequest): Promise<UploadUrlResponse> {
    return this.createBannerUploadUrl({
      prefix: 'slot',
      ownerId: req.itemId,
      slot: req.slot,
      fileName: req.fileName,
      contentType: req.contentType,
    });
  }

  /**
   * Issues a private signed upload URL for a message attachment (plan/48 MS-T8),
   * scoped to `messages/<threadId>/...` and restricted to JPG, PNG, WebP, GIF, and PDF.
   */
  async createMessageAttachmentUploadUrl(
    threadId: string,
    fileName: string,
    contentType: string,
  ): Promise<UploadUrlResponse> {
    if (!MESSAGE_ALLOWED_MIME_TYPES.has(contentType)) {
      throw AppError.validation(
        [{ field: 'contentType', rule: 'custom', message: 'errors.field.invalid_type' }],
        'Only JPG, PNG, WebP, GIF, and PDF attachments are supported',
      );
    }
    if (!isAllowedMessageExtensionForMime(fileName, contentType)) {
      throw AppError.validation(
        [{ field: 'fileName', rule: 'custom', message: 'errors.field.invalid_type' }],
        'File extension does not match the declared attachment type',
      );
    }
    return this.createUploadUrl({
      ownerType: 'messages',
      ownerId: threadId,
      fileName,
      contentType,
      isPrivate: true,
      customPrefix: 'messages',
      keepName: true,
    });
  }

  /**
   * Last check of a message attachment, when the message is sent (plan/48 MS-T8): type, size, and
   * for S3 uploads the re-encode (no EXIF) and moderation that local uploads got on the way in.
   */
  async finalizeMessageAttachment(
    key: string,
    uploaded: Buffer,
  ): Promise<{ mime: string; bytes: number; width: number | null; height: number | null }> {
    const direct = this.env.STORAGE_PROVIDER === 's3';
    const file = direct
      ? await validateAndProcessMessageAttachment(uploaded, key, this.env)
      : await inspectMessageAttachment(uploaded, key);
    if (direct && file.buffer !== uploaded) await this.saveFile(key, file.buffer, file.mime);
    return {
      mime: file.mime,
      bytes: file.buffer.length,
      width: file.width ?? null,
      height: file.height ?? null,
    };
  }

  /**
   * Short signed link to read a file. `downloadName` (letters, digits, `.`, `_`, `-`; at most 80)
   * makes the browser save it under that name instead of showing it (plan/45 PO-T31).
   */
  async createViewUrl(fileKey: string, expiresIn = 300, downloadName?: string): Promise<string> {
    const name = downloadName && isSafeDownloadName(downloadName) ? downloadName : undefined;
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      const command = new GetObjectCommand({
        Bucket: this.env.STORAGE_BUCKET,
        Key: fileKey,
        ...(name ? { ResponseContentDisposition: `attachment; filename="${name}"` } : {}),
      });
      return getSignedUrl(this.s3Client, command, { expiresIn });
    }

    const expires = Date.now() + expiresIn * 1000;
    const token = this.signToken(fileKey, expires);
    const uploadBaseUrl = this.env.STORAGE_UPLOAD_BASE_URL.replace(/\/$/, '');
    const download = name ? `&download=${encodeURIComponent(name)}` : '';
    return `${uploadBaseUrl}/admin/v1/storage/view?key=${encodeURIComponent(fileKey)}&token=${token}&expires=${expires}${download}`;
  }

  async readFileBuffer(key: string): Promise<Buffer> {
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      const res = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.env.STORAGE_BUCKET,
          Key: key,
        }),
      );
      if (!res.Body) throw new BadRequestException(`Empty body for key ${key}`);
      const chunks: Buffer[] = [];
      for await (const chunk of res.Body as AsyncIterable<Uint8Array | Buffer>) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }

    const fullPath = this.assertSafeStorageKey(key);
    return readFile(fullPath);
  }

  async saveFile(
    key: string,
    data: Buffer,
    contentType = 'application/octet-stream',
  ): Promise<void> {
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.env.STORAGE_BUCKET,
          Key: key,
          Body: data,
          ContentType: contentType,
        }),
      );
      return;
    }

    const fullPath = this.assertSafeStorageKey(key);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, data);
  }

  signToken(key: string, expires: number): string {
    if (!this.hmacSecret) {
      throw new Error('Local storage HMAC operations are unavailable without a configured secret');
    }
    return createHmac('sha256', this.hmacSecret).update(`${key}:${expires}`).digest('hex');
  }

  verifyToken(key: string, token: string, expires: number): boolean {
    if (!this.hmacSecret || Date.now() > expires) return false;
    const expected = this.signToken(key, expires);
    return token === expected;
  }

  assertSafeStorageKey(key: string): string {
    if (!key || typeof key !== 'string') {
      throw new BadRequestException('Storage key is required');
    }
    if (key.includes('..') || key.includes('\\') || key.startsWith('/') || /\0/.test(key)) {
      throw new BadRequestException('Path traversal detected in storage key');
    }
    if (!/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_.-]+)+$/.test(key)) {
      throw new BadRequestException('Invalid storage key format');
    }
    const uploadsDir = resolve(process.cwd(), 'public/uploads');
    const resolvedPath = resolve(uploadsDir, key);
    if (!resolvedPath.startsWith(uploadsDir + sep)) {
      throw new BadRequestException('Resolved path outside uploads directory');
    }
    return resolvedPath;
  }

  async saveLocalFile(key: string, data: Buffer): Promise<void> {
    const fullPath = this.assertSafeStorageKey(key);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, data);
  }

  isInternalStorageKey(key: string): boolean {
    return isInternalStorageKey(key);
  }

  async fileExists(key: string): Promise<boolean> {
    if (!this.isInternalStorageKey(key)) {
      return false;
    }
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      try {
        await this.s3Client.send(
          new HeadObjectCommand({
            Bucket: this.env.STORAGE_BUCKET,
            Key: key,
          }),
        );
        return true;
      } catch {
        return false;
      }
    }
    try {
      const fullPath = this.assertSafeStorageKey(key);
      return existsSync(fullPath);
    } catch {
      return false;
    }
  }

  /**
   * Private upload link for a digital file (plan/51 DG-P5), under `digital/<offerId>/`. The size
   * and type were checked by the caller; the local upload handler checks the size again.
   */
  async createDigitalUploadUrl(
    offerId: string,
    fileName: string,
    contentType: string,
  ): Promise<UploadUrlResponse> {
    return this.createUploadUrl({
      ownerType: 'digital',
      ownerId: offerId,
      fileName,
      contentType,
      isPrivate: true,
      customPrefix: 'digital',
    });
  }

  /** Size in bytes of a stored file, or null when it is missing. */
  async fileSize(key: string): Promise<number | null> {
    if (!this.isInternalStorageKey(key)) return null;
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      try {
        const head = await this.s3Client.send(
          new HeadObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: key }),
        );
        return head.ContentLength ?? null;
      } catch {
        return null;
      }
    }
    try {
      return (await stat(this.assertSafeStorageKey(key))).size;
    } catch {
      return null;
    }
  }

  /** SHA-256 of a stored file, read as a stream (files may be 500 MB). */
  async sha256OfFile(key: string): Promise<string> {
    const hash = createHash('sha256');
    let source: Readable | AsyncIterable<Uint8Array>;
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      const res = await this.s3Client.send(
        new GetObjectCommand({ Bucket: this.env.STORAGE_BUCKET, Key: key }),
      );
      if (!res.Body) throw new BadRequestException(`Empty body for key ${key}`);
      source = res.Body as AsyncIterable<Uint8Array>;
    } else {
      source = createReadStream(this.assertSafeStorageKey(key));
    }
    for await (const chunk of source) hash.update(chunk);
    return hash.digest('hex');
  }

  /**
   * Local upload of a digital file: streamed to disk, stopped above `maxBytes`, so a 500 MB file
   * never sits in memory. A partial file is removed.
   */
  async saveLocalStream(key: string, body: Readable, maxBytes: number): Promise<number> {
    const fullPath = this.assertSafeStorageKey(key);
    await mkdir(dirname(fullPath), { recursive: true });
    const partPath = `${fullPath}.part`;
    let total = 0;
    try {
      await pipeline(
        body,
        async function* (source: AsyncIterable<Buffer | string>) {
          for await (const chunk of source) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.length;
            if (total > maxBytes) {
              throw new AppError('MEDIA_FILE_TOO_LARGE', 413, {
                detail: `File exceeds the ${maxBytes} byte limit`,
              });
            }
            yield buf;
          }
        },
        createWriteStream(partPath),
      );
      if (total === 0) {
        throw new AppError('MEDIA_FILE_EMPTY', 422, { detail: 'The file is empty' });
      }
      await rm(fullPath, { force: true });
      await rename(partPath, fullPath);
      return total;
    } catch (err) {
      await rm(partPath, { force: true });
      throw err;
    }
  }

  async readHeaderBytes(key: string, maxBytes = 64): Promise<Uint8Array | null> {
    if (!this.isInternalStorageKey(key)) return null;

    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.env.STORAGE_BUCKET,
            Key: key,
            Range: `bytes=0-${maxBytes - 1}`,
          }),
        );
        if (!res.Body) return null;
        const chunks: Buffer[] = [];
        for await (const chunk of res.Body as AsyncIterable<Uint8Array | Buffer>) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        return new Uint8Array(Buffer.concat(chunks));
      } catch (err) {
        this.logger.warn(
          { key, err: err instanceof Error ? err.message : String(err) },
          'Failed to read S3 object header',
        );
        return null;
      }
    }

    try {
      const fullPath = this.assertSafeStorageKey(key);
      let handle: FileHandle | null = null;
      try {
        handle = await open(fullPath, 'r');
        const buf = Buffer.alloc(maxBytes);
        const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
        return new Uint8Array(buf.subarray(0, bytesRead));
      } finally {
        await handle?.close();
      }
    } catch {
      return null;
    }
  }

  async deleteFile(key: string): Promise<boolean> {
    if (!this.isInternalStorageKey(key)) {
      return false;
    }
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      await this.s3Client.send(
        new DeleteObjectCommand({
          Bucket: this.env.STORAGE_BUCKET,
          Key: key,
        }),
      );
      return true;
    }

    try {
      const fullPath = this.assertSafeStorageKey(key);
      await unlink(fullPath);
      return true;
    } catch (err: unknown) {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code: string }).code === 'ENOENT'
      ) {
        return true;
      }
      throw err;
    }
  }

  async listInternalFiles(): Promise<Array<{ key: string; lastModified: Date }>> {
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      const results: Array<{ key: string; lastModified: Date }> = [];
      let continuationToken: string | undefined;
      do {
        const response = await this.s3Client.send(
          new ListObjectsV2Command({
            Bucket: this.env.STORAGE_BUCKET,
            ContinuationToken: continuationToken,
          }),
        );
        for (const obj of response.Contents ?? []) {
          if (obj.Key && this.isInternalStorageKey(obj.Key)) {
            results.push({
              key: obj.Key,
              lastModified: obj.LastModified ?? new Date(),
            });
          }
        }
        continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
      } while (continuationToken);
      return results;
    }

    // Local mode
    const uploadsDir = resolve(process.cwd(), 'public/uploads');
    try {
      await stat(uploadsDir);
    } catch {
      return [];
    }

    const results: Array<{ key: string; lastModified: Date }> = [];
    const walk = async (dir: string): Promise<void> => {
      let entries: Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const fullPath = resolve(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          const fileStat = await stat(fullPath);
          const relativeKey = relative(uploadsDir, fullPath).split(sep).join('/');
          if (this.isInternalStorageKey(relativeKey)) {
            results.push({
              key: relativeKey,
              lastModified: fileStat.mtime,
            });
          }
        }
      }
    };

    await walk(uploadsDir);
    return results;
  }

  /**
   * Generates and stores 3 video poster candidate frames at 25%, 50%, and 75%
   * of duration. Caches results if candidate files already exist.
   */
  async generateAndSavePosterCandidates(
    videoFileKey: string,
  ): Promise<Array<{ key: string; url: string }>> {
    if (!videoFileKey || typeof videoFileKey !== 'string') {
      throw new BadRequestException('Video file key is required');
    }
    if (!this.isInternalStorageKey(videoFileKey)) {
      throw new BadRequestException(
        'Cannot generate poster candidates for non-internal storage keys',
      );
    }

    const ext = extname(videoFileKey);
    const baseName = basename(videoFileKey, ext);
    const dir = dirname(videoFileKey).split(sep).join('/');
    const candKeys = [1, 2, 3].map((i) => `${dir}/${baseName}-poster-cand-${i}.jpg`);
    const baseUrl = this.env.STORAGE_PUBLIC_BASE_URL.replace(/\/$/, '');

    // 1. S3 Mode
    if (this.env.STORAGE_PROVIDER === 's3' && this.s3Client) {
      // Check cache hit in S3
      try {
        await Promise.all(
          candKeys.map((k) =>
            this.s3Client!.send(
              new HeadObjectCommand({
                Bucket: this.env.STORAGE_BUCKET,
                Key: k,
              }),
            ),
          ),
        );
        return candKeys.map((k) => ({ key: k, url: `${baseUrl}/${k}` }));
      } catch {
        // Cache miss: proceed to generate
      }

      const tempDir = resolve(
        tmpdir(),
        `poster-cand-${Date.now()}-${randomBytes(4).toString('hex')}`,
      );
      await mkdir(tempDir, { recursive: true });
      const tempVideoPath = resolve(tempDir, `video${ext}`);

      try {
        const getRes = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.env.STORAGE_BUCKET,
            Key: videoFileKey,
          }),
        );
        if (!getRes.Body) {
          throw new BadRequestException('Failed to retrieve video from storage');
        }

        let videoBytes: Uint8Array;
        if (
          typeof (getRes.Body as { transformToByteArray?: () => Promise<Uint8Array> })
            .transformToByteArray === 'function'
        ) {
          videoBytes = await (
            getRes.Body as { transformToByteArray: () => Promise<Uint8Array> }
          ).transformToByteArray();
        } else {
          const chunks: Buffer[] = [];
          for await (const chunk of getRes.Body as AsyncIterable<Uint8Array | Buffer>) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          videoBytes = new Uint8Array(Buffer.concat(chunks));
        }

        await writeFile(tempVideoPath, videoBytes);
        const duration = await probeVideoDuration(tempVideoPath);
        const generatedPaths = await generatePosterCandidates(
          tempVideoPath,
          duration,
          tempDir,
          baseName,
        );

        for (let i = 0; i < candKeys.length; i++) {
          const key = candKeys[i]!;
          const framePath = generatedPaths[i]!;
          const frameBytes = await readFile(framePath);
          await this.s3Client.send(
            new PutObjectCommand({
              Bucket: this.env.STORAGE_BUCKET,
              Key: key,
              Body: frameBytes,
              ContentType: 'image/jpeg',
            }),
          );
        }

        return candKeys.map((k) => ({ key: k, url: `${baseUrl}/${k}` }));
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    }

    // 2. Local Mode
    const localCandPaths = candKeys.map((k) => this.assertSafeStorageKey(k));
    const allCandidatesExist = localCandPaths.every((p) => existsSync(p));
    if (allCandidatesExist) {
      return candKeys.map((k) => ({ key: k, url: `${baseUrl}/${k}` }));
    }

    const videoLocalPath = this.assertSafeStorageKey(videoFileKey);
    if (!existsSync(videoLocalPath)) {
      throw new BadRequestException('Video file not found in storage');
    }

    const duration = await probeVideoDuration(videoLocalPath);
    const outDir = dirname(videoLocalPath);
    await mkdir(outDir, { recursive: true });
    await generatePosterCandidates(videoLocalPath, duration, outDir, baseName);

    return candKeys.map((k) => ({ key: k, url: `${baseUrl}/${k}` }));
  }
}
