import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { Job } from 'bullmq';
import type { ImageVariantJob } from '@shopnetic/events';
import { buildTileSrcSet, mediaVariantsSchema, type MediaVariants } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import type { WorkersEnv } from '../config/env.js';
import {
  generateImageVariantsBuffers,
  buildMediaVariantsRecord,
  generateBlurhash,
} from './image-variant-generator.js';
import { detectCutout } from './image-background.js';

const log = createLogger({ service: 'image-variants' });

export interface ImageVariantStorageDriver {
  readBuffer(key: string): Promise<Buffer | null>;
  saveFile(key: string, data: Buffer, contentType: string): Promise<boolean>;
}

export function createImageVariantStorage(env: WorkersEnv): ImageVariantStorageDriver {
  if (env.STORAGE_PROVIDER === 's3') {
    const s3Client = new S3Client({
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

    return {
      async readBuffer(key: string): Promise<Buffer | null> {
        try {
          const res = await s3Client.send(
            new GetObjectCommand({
              Bucket: env.STORAGE_BUCKET,
              Key: key,
            }),
          );
          if (!res.Body) return null;
          if (
            typeof (res.Body as { transformToByteArray?: () => Promise<Uint8Array> })
              .transformToByteArray === 'function'
          ) {
            const arr = await (
              res.Body as { transformToByteArray: () => Promise<Uint8Array> }
            ).transformToByteArray();
            return Buffer.from(arr);
          }
          const chunks: Buffer[] = [];
          for await (const chunk of res.Body as AsyncIterable<Uint8Array | Buffer>) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          return Buffer.concat(chunks);
        } catch (err) {
          log.warn({ key, err }, 'failed to read buffer from s3');
          return null;
        }
      },
      async saveFile(key: string, data: Buffer, contentType: string): Promise<boolean> {
        try {
          await s3Client.send(
            new PutObjectCommand({
              Bucket: env.STORAGE_BUCKET,
              Key: key,
              Body: data,
              ContentType: contentType,
            }),
          );
          return true;
        } catch (err) {
          log.warn({ key, err }, 'failed to save file to s3');
          return false;
        }
      },
    };
  }

  // Local storage
  const candidateDirs = [
    env.STORAGE_LOCAL_DIR,
    resolve(process.cwd(), 'public/uploads'),
    resolve(process.cwd(), '../api/public/uploads'),
    resolve(process.cwd(), 'apps/api/public/uploads'),
    resolve(process.cwd(), '../../apps/api/public/uploads'),
  ].filter((d): d is string => typeof d === 'string' && d.length > 0);

  const baseDir =
    candidateDirs.find((d) => existsSync(d)) ?? resolve(process.cwd(), 'public/uploads');
  return {
    async readBuffer(key: string): Promise<Buffer | null> {
      const fullPath = resolve(baseDir, key.replace(/\//g, sep));
      if (!fullPath.startsWith(baseDir) || !existsSync(fullPath)) {
        return null;
      }
      try {
        return await readFile(fullPath);
      } catch (err) {
        log.warn({ key, err }, 'failed to read local buffer');
        return null;
      }
    },
    async saveFile(key: string, data: Buffer): Promise<boolean> {
      const fullPath = resolve(baseDir, key.replace(/\//g, sep));
      if (!fullPath.startsWith(baseDir)) return false;
      try {
        await mkdir(dirname(fullPath), { recursive: true });
        await writeFile(fullPath, data);
        return true;
      } catch (err) {
        log.warn({ key, err }, 'failed to write local variant file');
        return false;
      }
    },
  };
}

export interface ImageVariantPrisma {
  mediaAsset: {
    findUnique?: (args: {
      where: { id: string };
      select: {
        updatedAt: true;
        ownerType: true;
        ownerId: true;
        isCutout: true;
        variants: true;
        fileKey: true;
        cutoutFileKey: true;
      };
    }) => Promise<{
      fileKey?: string;
      cutoutFileKey?: string | null;
      updatedAt?: Date;
      ownerType?: string;
      ownerId?: string;
      isCutout?: boolean | null;
      variants?: unknown;
    } | null>;
    update: (args: {
      where: { id: string };
      data: {
        variants?: MediaVariants;
        posterVariants?: MediaVariants;
        blurhash?: string | null;
        isCutout?: boolean;
        updatedAt?: Date;
      };
    }) => Promise<unknown>;
  };
}

export function processImageVariantJob(
  storage: ImageVariantStorageDriver,
  prisma: ImageVariantPrisma,
  publicBaseUrl?: string,
  /** Puts a product back in the search queue, whose tiles need `isCutout` and the small copies (plan/54). */
  refreshSearch?: (productId: string) => Promise<unknown>,
  /** Called for a photo with a background; decides itself whether to remove it (plan/54 SR9). */
  queueBackgroundRemoval?: (mediaAssetId: string) => Promise<unknown>,
) {
  return async (
    job: Job<ImageVariantJob>,
  ): Promise<{ status: 'generated' | 'skipped' | 'failed' }> => {
    const { mediaAssetId, fileKey, isPoster } = job.data;
    const sourceBuffer = await storage.readBuffer(fileKey);
    if (!sourceBuffer) {
      log.warn({ jobId: job.id, mediaAssetId, fileKey }, 'source buffer could not be loaded');
      return { status: 'failed' };
    }

    const variants = await generateImageVariantsBuffers(sourceBuffer, fileKey);
    for (const v of variants) {
      const contentType =
        v.format === 'avif' ? 'image/avif' : v.format === 'webp' ? 'image/webp' : 'image/jpeg';
      await storage.saveFile(v.key, v.data, contentType);
    }

    const blurhash = await generateBlurhash(sourceBuffer);
    const variantsRecord = buildMediaVariantsRecord(variants, publicBaseUrl);
    const existing =
      typeof prisma.mediaAsset.findUnique === 'function'
        ? await prisma.mediaAsset.findUnique({
            where: { id: mediaAssetId },
            select: {
              updatedAt: true,
              ownerType: true,
              ownerId: true,
              isCutout: true,
              variants: true,
              fileKey: true,
              cutoutFileKey: true,
            },
          })
        : null;
    if (!isPoster && existing?.fileKey && existing.fileKey !== fileKey) {
      log.info({ jobId: job.id, mediaAssetId }, 'another picture is shown by now, copies not used');
      return { status: 'skipped' };
    }
    // A video poster is never a product tile's picture. What we cut out ourselves is a cutout, also
    // when the product fills the whole picture.
    const isCutout = isPoster
      ? null
      : existing?.cutoutFileKey === fileKey || (await detectCutout(sourceBuffer));

    await prisma.mediaAsset.update({
      where: { id: mediaAssetId },
      data: {
        ...(isPoster ? { posterVariants: variantsRecord } : { variants: variantsRecord }),
        ...(blurhash ? { blurhash } : {}),
        ...(isCutout !== null ? { isCutout } : {}),
        ...(existing?.updatedAt ? { updatedAt: existing.updatedAt } : {}),
      },
    });

    if (
      refreshSearch &&
      isCutout !== null &&
      existing?.ownerType === 'product' &&
      existing.ownerId &&
      (existing.isCutout !== isCutout ||
        buildTileSrcSet(mediaVariantsSchema.safeParse(existing.variants).data) !==
          buildTileSrcSet(variantsRecord))
    ) {
      // The picture itself is done; a missed refresh is no reason to make it again.
      await refreshSearch(existing.ownerId).catch((err: unknown) =>
        log.warn({ mediaAssetId, err }, 'search refresh after picture check failed'),
      );
    }

    if (isCutout === false) {
      await queueBackgroundRemoval?.(mediaAssetId).catch((err: unknown) =>
        log.warn({ mediaAssetId, err }, 'background removal could not be queued'),
      );
    }

    log.info(
      { jobId: job.id, mediaAssetId, isPoster: Boolean(isPoster), variantCount: variants.length },
      'image variants generated',
    );
    return { status: 'generated' };
  };
}
