import { freemem } from 'node:os';
import type { Job } from 'bullmq';
import { isInternalStorageKey, leadImageOf, type MediaVariants } from '@shopnetic/contracts';
import type { PrismaClient } from '@shopnetic/db';
import type { ImageBackgroundJob } from '@shopnetic/events';
import { createLogger } from '@shopnetic/observability';
import type { BackgroundRemover } from './background-remover.js';
import {
  buildMediaVariantsRecord,
  generateBlurhash,
  generateImageVariantsBuffers,
} from './image-variant-generator.js';
import type { ImageVariantStorageDriver } from './image-variant-processor.js';

const log = createLogger({ service: 'image-background' });

/** Less product than this: the model found something small in a busy scene, not the product. */
const MIN_SHARE = 0.08;
/** More than this: there was no background to take away. */
const MAX_SHARE = 0.92;
/** What the model needs while it works, with some room for everything else on the server. */
export const NEEDED_MEMORY_BYTES = 10 * 1024 ** 3;

const CONTENT_TYPE = { avif: 'image/avif', webp: 'image/webp', jpeg: 'image/jpeg' } as const;

export type BackgroundResult = { status: 'removed' | 'failed' | 'skipped' };
type MediaDb = Pick<PrismaClient, 'mediaAsset'>;

/** Pictures that are about something else than the product alone; never touched on our own. */
function mayBeCut(asset: { imageType: string | null }): boolean {
  return asset.imageType === null || asset.imageType === 'main';
}

/**
 * Whether we remove the background without being asked: only the photo on the product's tile, only
 * when it has a background, and never twice (plan/54 SR9).
 */
export async function wantsBackgroundRemoved(prisma: MediaDb, id: string): Promise<boolean> {
  const asset = await prisma.mediaAsset.findUnique({ where: { id } });
  if (
    !asset ||
    asset.kind !== 'image' ||
    asset.ownerType !== 'product' ||
    asset.status !== 'active' ||
    asset.isCutout !== false ||
    asset.backgroundState !== null ||
    !mayBeCut(asset) ||
    !isInternalStorageKey(asset.fileKey)
  ) {
    return false;
  }
  const images = await prisma.mediaAsset.findMany({
    where: { ownerType: 'product', ownerId: asset.ownerId, kind: 'image', status: 'active' },
    select: { id: true, imageType: true, tags: { select: { optionValueId: true } } },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
  });
  return leadImageOf(images)?.id === id;
}

export function cutoutKeyOf(fileKey: string): string {
  return `${fileKey.replace(/\.[^./]*$/, '')}-cutout.webp`;
}

interface Deps {
  storage: ImageVariantStorageDriver;
  prisma: MediaDb;
  remover: BackgroundRemover;
  publicBaseUrl?: string;
  /** Tells search that the product's tile changed. */
  refreshSearch?: (productId: string) => Promise<unknown>;
  freeMemory?: () => number;
}

export function processImageBackgroundJob(deps: Deps) {
  const { storage, prisma, remover } = deps;
  const freeMemory = deps.freeMemory ?? freemem;

  /** Leaves the row's `updatedAt` alone, so an open form of a person can still be saved. */
  async function markFailed(id: string): Promise<BackgroundResult> {
    const row = await prisma.mediaAsset.findUnique({ where: { id }, select: { updatedAt: true } });
    if (row) {
      await prisma.mediaAsset.updateMany({
        where: { id, backgroundState: 'waiting' },
        data: { backgroundState: 'failed', updatedAt: row.updatedAt },
      });
    }
    return { status: 'failed' };
  }

  return async (job: Job<ImageBackgroundJob>): Promise<BackgroundResult> => {
    const { mediaAssetId: id, requested } = job.data;
    const before = await prisma.mediaAsset.findUnique({ where: { id } });
    if (!before) return { status: 'skipped' };
    if (before.backgroundState !== 'waiting') {
      // A person decided in the meantime, or the photo is no longer the main one.
      if (requested || !(await wantsBackgroundRemoved(prisma, id))) return { status: 'skipped' };
      await prisma.mediaAsset.updateMany({
        where: { id, backgroundState: null, fileKey: before.fileKey },
        data: { backgroundState: 'waiting', updatedAt: before.updatedAt },
      });
    }

    try {
      if (freeMemory() < NEEDED_MEMORY_BYTES) throw new Error('not enough free memory right now');
      const upload = await storage.readBuffer(before.fileKey);
      if (!upload) throw new Error('the photo could not be read');

      const cutout = await remover.remove(upload);
      if (cutout.share < MIN_SHARE || cutout.share > MAX_SHARE) {
        log.info({ mediaAssetId: id, share: cutout.share }, 'no usable cutout, original kept');
        return await markFailed(id);
      }

      const cutoutFileKey = cutoutKeyOf(before.fileKey);
      const files = await generateImageVariantsBuffers(cutout.image, cutoutFileKey);
      const saved = await Promise.all([
        storage.saveFile(cutoutFileKey, cutout.image, 'image/webp'),
        ...files.map((f) => storage.saveFile(f.key, f.data, CONTENT_TYPE[f.format])),
      ]);
      if (saved.includes(false)) throw new Error('the cutout could not be saved');

      const variants: MediaVariants = buildMediaVariantsRecord(files, deps.publicBaseUrl);
      const latest = await prisma.mediaAsset.findUnique({
        where: { id },
        select: { updatedAt: true },
      });
      const { count } = await prisma.mediaAsset.updateMany({
        // Not when someone chose the original or replaced the photo while we worked. The cleanup
        // job deletes the files that are left then.
        where: { id, backgroundState: 'waiting', fileKey: before.fileKey },
        data: {
          fileKey: cutoutFileKey,
          cutoutFileKey,
          originalFileKey: before.fileKey,
          backgroundState: 'removed',
          isCutout: true,
          variants,
          blurhash: await generateBlurhash(cutout.image),
          width: cutout.width,
          height: cutout.height,
          ...(latest ? { updatedAt: latest.updatedAt } : {}),
        },
      });
      if (count === 0) return { status: 'skipped' };
    } catch (err) {
      const isLastTry = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      log.warn({ mediaAssetId: id, isLastTry, err }, 'background removal failed');
      if (!isLastTry) throw err;
      return markFailed(id);
    }

    if (before.ownerType === 'product') {
      await deps
        .refreshSearch?.(before.ownerId)
        .catch((err: unknown) => log.warn({ mediaAssetId: id, err }, 'search refresh failed'));
    }
    return { status: 'removed' };
  };
}
