import { resolve, sep, dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { Job } from 'bullmq';
import type { VideoTranscodeJob } from '@shopnetic/events';
import { isInternalStorageKey } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import type { WorkersEnv } from '../config/env.js';
import { generateAdaptiveStreamingFiles } from './video-transcode-generator.js';

const log = createLogger({ service: 'video-transcode' });

async function streamToBuffer(stream: unknown): Promise<Buffer> {
  if (!stream) return Buffer.alloc(0);
  if (
    typeof (stream as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray ===
    'function'
  ) {
    const bytes = await (
      stream as { transformToByteArray: () => Promise<Uint8Array> }
    ).transformToByteArray();
    return Buffer.from(bytes);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Uint8Array | Buffer>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export interface VideoTranscodeStorageDriver {
  fetchSourceFile: (fileKey: string, localDestPath: string) => Promise<boolean>;
  saveStreamFile: (
    storageKey: string,
    localFilePath: string,
    contentType: string,
  ) => Promise<boolean>;
}

export interface VideoTranscodePrisma {
  mediaAsset: {
    findUnique?: (args: {
      where: { id: string };
      select: { status: true; ownerType?: true; ownerId?: true; updatedAt?: true };
    }) => Promise<{
      status: string;
      ownerType?: string;
      ownerId?: string;
      updatedAt?: Date;
    } | null>;
    update: (args: {
      where: { id: string };
      data: {
        streamingManifests: { hls: string; dash?: string | null };
        updatedAt?: Date;
      };
    }) => Promise<unknown>;
  };
}

export function createVideoTranscodeStorage(env: WorkersEnv): VideoTranscodeStorageDriver {
  if (env.STORAGE_PROVIDER === 's3') {
    const s3 = new S3Client({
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
      async fetchSourceFile(fileKey: string, localDestPath: string): Promise<boolean> {
        try {
          const res = await s3.send(
            new GetObjectCommand({
              Bucket: env.STORAGE_BUCKET,
              Key: fileKey,
            }),
          );
          if (!res.Body) return false;
          const buf = await streamToBuffer(res.Body);
          await mkdir(dirname(localDestPath), { recursive: true });
          await copyFile(buf as never, localDestPath);
          return true;
        } catch (err) {
          log.warn({ fileKey, err }, 'Failed to fetch source video from S3 for transcoding');
          return false;
        }
      },

      async saveStreamFile(
        storageKey: string,
        localFilePath: string,
        contentType: string,
      ): Promise<boolean> {
        try {
          const body = await readFile(localFilePath);
          await s3.send(
            new PutObjectCommand({
              Bucket: env.STORAGE_BUCKET,
              Key: storageKey,
              Body: body,
              ContentType: contentType,
            }),
          );
          return true;
        } catch (err) {
          log.warn({ storageKey, err }, 'Failed to upload stream file to S3');
          return false;
        }
      },
    };
  }

  // Local storage driver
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
    async fetchSourceFile(fileKey: string, localDestPath: string): Promise<boolean> {
      const fullPath = resolve(baseDir, fileKey.replace(/\//g, sep));
      if (!fullPath.startsWith(baseDir) || !existsSync(fullPath)) {
        return false;
      }
      try {
        await mkdir(dirname(localDestPath), { recursive: true });
        await copyFile(fullPath, localDestPath);
        return true;
      } catch (err) {
        log.warn({ fileKey, err }, 'Failed to copy source video locally for transcoding');
        return false;
      }
    },

    async saveStreamFile(
      storageKey: string,
      localFilePath: string,
      _contentType: string,
    ): Promise<boolean> {
      const fullPath = resolve(baseDir, storageKey.replace(/\//g, sep));
      if (!fullPath.startsWith(baseDir)) {
        return false;
      }
      try {
        await mkdir(dirname(fullPath), { recursive: true });
        await copyFile(localFilePath, fullPath);
        return true;
      } catch (err) {
        log.warn({ storageKey, err }, 'Failed to save stream file locally');
        return false;
      }
    },
  };
}

export function processVideoTranscodeJob(
  driver: VideoTranscodeStorageDriver,
  prisma: VideoTranscodePrisma,
) {
  return async (job: Job<VideoTranscodeJob>): Promise<{ status: 'completed' | 'failed' }> => {
    const { mediaAssetId, fileKey, ownerType, ownerId } = job.data;

    if (!isInternalStorageKey(fileKey)) {
      log.info({ fileKey }, 'Skipping video transcode for external video key');
      return { status: 'failed' };
    }

    // Check if asset still exists in DB
    let existingUpdatedAt: Date | undefined;
    if (typeof prisma.mediaAsset.findUnique === 'function') {
      const existing = await prisma.mediaAsset.findUnique({
        where: { id: mediaAssetId },
        select: { status: true, ownerType: true, ownerId: true, updatedAt: true },
      });
      if (!existing || existing.status === 'rejected') {
        log.info({ mediaAssetId }, 'Asset deleted or rejected; skipping video transcode');
        return { status: 'failed' };
      }
      existingUpdatedAt = existing.updatedAt;
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'shopnetic-transcode-'));
    const sourceFilePath = join(tempDir, 'source.mp4');

    try {
      const fetched = await driver.fetchSourceFile(fileKey, sourceFilePath);
      if (!fetched) {
        log.warn({ fileKey }, 'Failed to fetch source file for video transcoding');
        return { status: 'failed' };
      }

      const storagePrefix = `${ownerType}/${ownerId}/stream/${mediaAssetId}`;
      const transcodeOutput = await generateAdaptiveStreamingFiles(
        sourceFilePath,
        tempDir,
        storagePrefix,
      );

      for (const file of transcodeOutput.files) {
        await driver.saveStreamFile(file.storageKey, file.localPath, file.contentType);
      }

      const streamingManifests = {
        hls: transcodeOutput.hlsMasterKey,
        dash: transcodeOutput.dashManifestKey,
      };

      await prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: {
          streamingManifests,
          ...(existingUpdatedAt ? { updatedAt: existingUpdatedAt } : {}),
        },
      });

      log.info(
        {
          mediaAssetId,
          hls: transcodeOutput.hlsMasterKey,
          dash: transcodeOutput.dashManifestKey,
          fileCount: transcodeOutput.files.length,
        },
        'Adaptive streaming manifests and segments generated',
      );

      return { status: 'completed' };
    } catch (err) {
      log.error({ mediaAssetId, fileKey, err }, 'Error during video transcoding');
      return { status: 'failed' };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  };
}
