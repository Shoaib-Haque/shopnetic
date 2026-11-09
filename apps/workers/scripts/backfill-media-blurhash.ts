/**
 * One-time backfill script:
 * Iterates all existing `catalog.media_asset` rows where `blurhash IS NULL` and either:
 *  - kind='image' and fileKey is internal
 *  - kind='video' and posterKey is internal
 * Reads the source image/poster from S3 or local storage, computes the blurhash via
 * downsampling to 32px RGBA with Sharp and encoding with Blurhash (4x3 components),
 * and updates the `blurhash` column in `catalog.media_asset` (preserving `updatedAt`).
 */
import { resolve, sep } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { getPrismaClient } from '@shopnetic/db';
import { isInternalStorageKey } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { loadWorkersEnv } from '../src/config/env.js';
import { generateBlurhash } from '../src/media/image-variant-generator.js';

const log = createLogger({ service: 'blurhash-backfill' });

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

  log.info('Starting Blurhash placeholder backfill...');

  const assets = await prisma.mediaAsset.findMany({
    where: {
      blurhash: null,
      OR: [{ kind: 'image' }, { kind: 'video', posterKey: { not: null } }],
    },
    select: { id: true, kind: true, fileKey: true, posterKey: true, updatedAt: true },
  });

  log.info({ totalCandidates: assets.length }, 'Found media assets missing blurhash');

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

  const candidateDirs = [
    env.STORAGE_LOCAL_DIR,
    resolve(process.cwd(), 'public/uploads'),
    resolve(process.cwd(), '../api/public/uploads'),
    resolve(process.cwd(), 'apps/api/public/uploads'),
    resolve(process.cwd(), '../../apps/api/public/uploads'),
  ].filter((d): d is string => typeof d === 'string' && d.length > 0);

  const baseDir =
    candidateDirs.find((d) => existsSync(d)) ?? resolve(process.cwd(), 'public/uploads');

  let processed = 0;
  let skipped = 0;
  let failed = 0;

  for (const asset of assets) {
    const targetKey = asset.kind === 'video' ? asset.posterKey : asset.fileKey;
    if (!targetKey || !isInternalStorageKey(targetKey)) {
      skipped++;
      continue;
    }

    try {
      let rawBuffer: Buffer | null = null;

      if (isS3 && s3Client) {
        const res = await s3Client.send(
          new GetObjectCommand({
            Bucket: env.STORAGE_BUCKET,
            Key: targetKey,
          }),
        );
        if (res.Body) {
          const bytes = await streamToUint8Array(res.Body);
          rawBuffer = Buffer.from(bytes);
        }
      } else {
        const fullPath = resolve(baseDir, targetKey.replace(/\//g, sep));
        if (existsSync(fullPath)) {
          rawBuffer = await readFile(fullPath);
        }
      }

      if (!rawBuffer) {
        log.warn({ id: asset.id, key: targetKey }, '[SKIP] Source image/poster file not found');
        skipped++;
        continue;
      }

      const blurhash = await generateBlurhash(rawBuffer);
      if (!blurhash) {
        log.warn({ id: asset.id, key: targetKey }, '[SKIP] Could not compute blurhash');
        skipped++;
        continue;
      }

      await prisma.mediaAsset.update({
        where: { id: asset.id },
        data: {
          blurhash,
          updatedAt: asset.updatedAt,
        },
      });

      processed++;
      log.info({ id: asset.id, key: targetKey, blurhash }, 'Successfully updated blurhash');
    } catch (err) {
      failed++;
      log.error({ id: asset.id, key: targetKey, err }, 'Failed to process blurhash');
    }
  }

  log.info({ processed, skipped, failed }, 'Blurhash backfill complete');
  await prisma.$disconnect();
}

main().catch((err) => {
  log.error({ err }, 'Fatal error during blurhash backfill');
  process.exit(1);
});
