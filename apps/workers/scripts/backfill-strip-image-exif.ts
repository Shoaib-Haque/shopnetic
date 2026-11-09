/**
 * One-time backfill script:
 * Iterates all existing `catalog.media_asset` rows where kind='image' and fileKey is internal,
 * re-encodes each through Sharp (`sharp(buffer).rotate().toBuffer()`) to strip embedded EXIF/GPS
 * metadata and apply auto-orientation, overwriting the object at the same storage key.
 */
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { getPrismaClient } from '@shopnetic/db';
import sharp from 'sharp';
import { isInternalStorageKey } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { loadWorkersEnv } from '../src/config/env.js';

const log = createLogger({ service: 'exif-backfill' });

async function streamToUint8Array(stream: unknown): Promise<Uint8Array> {
  if (!stream) return new Uint8Array(0);
  if (
    typeof (stream as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray ===
    'function'
  ) {
    return (stream as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
  }
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Uint8Array | Buffer>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function main() {
  const env = loadWorkersEnv();
  const prisma = getPrismaClient();

  log.info('Starting EXIF metadata stripping backfill...');

  const images = await prisma.mediaAsset.findMany({
    where: { kind: 'image' },
    select: { id: true, fileKey: true },
  });

  const internalImages = images.filter((img) => isInternalStorageKey(img.fileKey));
  log.info({ total: images.length, internal: internalImages.length }, 'Found image assets');

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  const isS3 = env.STORAGE_PROVIDER === 's3';
  const s3Client = isS3
    ? new S3Client({
        region: env.STORAGE_REGION,
        endpoint: env.STORAGE_ENDPOINT,
        forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
        ...(env.STORAGE_ACCESS_KEY_ID && env.STORAGE_SECRET_ACCESS_KEY
          ? {
              credentials: {
                accessKeyId: env.STORAGE_ACCESS_KEY_ID,
                secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
              },
            }
          : {}),
      })
    : null;

  const baseDir = resolve(env.STORAGE_LOCAL_DIR ?? 'uploads');

  for (const img of internalImages) {
    try {
      let rawBuffer: Buffer | null = null;

      if (isS3 && s3Client) {
        const res = await s3Client.send(
          new GetObjectCommand({
            Bucket: env.STORAGE_BUCKET,
            Key: img.fileKey,
          }),
        );
        if (res.Body) {
          const bytes = await streamToUint8Array(res.Body);
          rawBuffer = Buffer.from(bytes);
        }
      } else {
        const fullPath = resolve(baseDir, img.fileKey.replace(/\//g, sep));
        if (existsSync(fullPath)) {
          rawBuffer = await readFile(fullPath);
        }
      }

      if (!rawBuffer) {
        log.warn({ key: img.fileKey }, '[SKIP] File not found on storage');
        skipped++;
        continue;
      }

      const isGif = img.fileKey.toLowerCase().endsWith('.gif');
      const stripped = await sharp(rawBuffer, { animated: isGif }).rotate().toBuffer();

      if (isS3 && s3Client) {
        await s3Client.send(
          new PutObjectCommand({
            Bucket: env.STORAGE_BUCKET,
            Key: img.fileKey,
            Body: stripped,
          }),
        );
      } else {
        const fullPath = resolve(baseDir, img.fileKey.replace(/\//g, sep));
        await writeFile(fullPath, stripped);
      }

      processed++;
      log.info({ id: img.id, fileKey: img.fileKey }, 'Successfully stripped EXIF');
    } catch (err) {
      failed++;
      log.error({ id: img.id, fileKey: img.fileKey, err }, 'Failed to strip EXIF');
    }
  }

  log.info({ processed, skipped, failed }, 'EXIF backfill complete');
  await prisma.$disconnect();
}

main().catch((err) => {
  log.error({ err }, 'Fatal error during EXIF backfill');
  process.exit(1);
});
