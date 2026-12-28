import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '@shopnetic/auth';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { AuditService } from '../audit/audit.service.js';
import { loadApiEnv } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImageBackgroundQueueService } from '../queue/image-background-queue.service.js';
import type { ImageVariantQueueService } from '../queue/image-variant-queue.service.js';
import type { StorageService } from '../storage/storage.service.js';
import { MediaService } from './media.service.js';
import { ProposalPhotosService } from './proposal-photos.service.js';

/** plan/54 SR9, on a real database: the two files of a photo and who may switch them. */
describe.skipIf(!process.env['DATABASE_URL'])('photo background (integration)', () => {
  const stamp = Date.now();
  const variants = { enqueueImageVariants: vi.fn(async () => undefined) };
  const backgrounds = { enabled: true, enqueue: vi.fn(async () => undefined) };
  const deleteFile = vi.fn(async (_key: string) => true);
  let prisma: PrismaClient;
  let media: MediaService;
  let photos: ProposalPhotosService;
  let actor: Actor;
  let productId: string;
  let categoryId: string;
  let next = 0;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    const env = loadApiEnv({ ...process.env, NODE_ENV: 'test' });
    const storage = {
      deleteFile,
      fileExists: async () => true,
      readHeaderBytes: async () => null,
      getEnv: () => env,
    } as object as StorageService;
    media = new MediaService(
      pr,
      new AuditService(pr),
      env,
      storage,
      undefined,
      variants as object as ImageVariantQueueService,
      undefined,
      undefined,
      backgrounds as object as ImageBackgroundQueueService,
    );
    photos = new ProposalPhotosService(pr, media, storage);
    const account = await prisma.account.create({
      data: { email: `itest-bg-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    actor = { accountId: account.id, plane: 'staff', grants: [] };
    const category = await prisma.category.create({
      data: { slug: `itest-bg-${stamp}`, nameI18n: { en: 'Cat' }, brandRequirement: 'none' },
    });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: { slug: `itest-bg-${stamp}`, categoryId, titleI18n: { en: 'P' }, status: 'pending' },
    });
    productId = product.id;
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    backgrounds.enabled = true;
    await prisma.mediaAsset.deleteMany({ where: { ownerId: productId } });
    await prisma.product.update({ where: { id: productId }, data: { status: 'pending' } });
  });

  afterAll(async () => {
    await prisma.mediaAsset.deleteMany({ where: { ownerId: productId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$executeRawUnsafe(`DELETE FROM catalog.category WHERE id = $1::uuid`, categoryId);
    await prisma.auditEvent.deleteMany({ where: { actorAccountId: actor.accountId } });
    await prisma.account.deleteMany({ where: { id: actor.accountId } });
    await prisma.$disconnect();
  });

  async function photo(kind: 'plain' | 'removed' | 'waiting', position = 0) {
    const original = `product/${productId}/${stamp}-${(next += 1)}.jpg`;
    const cutout = original.replace('.jpg', '-cutout.webp');
    const row = await prisma.mediaAsset.create({
      data: {
        ownerType: 'product',
        ownerId: productId,
        kind: 'image',
        status: 'active',
        position,
        fileKey: kind === 'removed' ? cutout : original,
        isCutout: kind === 'removed',
        ...(kind === 'waiting' ? { backgroundState: 'waiting' } : {}),
        ...(kind === 'removed'
          ? { originalFileKey: original, cutoutFileKey: cutout, backgroundState: 'removed' }
          : {}),
      },
    });
    return { id: row.id, original, cutout };
  }
  const read = (id: string) => prisma.mediaAsset.findUniqueOrThrow({ where: { id } });

  it('goes back to the original and forth again, and makes new small copies each time', async () => {
    const p = await photo('removed');
    const view = await media.chooseBackground(p.id, { show: 'original' }, actor, {});
    expect(view.fileKey).toBe(p.original);
    expect(view.background).toMatchObject({ state: 'original' });
    expect(view.background?.cutoutUrl).toContain(p.cutout);
    expect(variants.enqueueImageVariants).toHaveBeenLastCalledWith({
      mediaAssetId: p.id,
      fileKey: p.original,
    });
    const back = await media.chooseBackground(p.id, { show: 'cutout' }, actor, {});
    expect(back).toMatchObject({ fileKey: p.cutout, isCutout: true });
    expect(back.background?.state).toBe('removed');
    expect(backgrounds.enqueue).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it('asks the workers when there is no cutout yet, once', async () => {
    const p = await photo('plain');
    const view = await media.chooseBackground(p.id, { show: 'cutout' }, actor, {});
    expect(view.background?.state).toBe('waiting');
    await media.chooseBackground(p.id, { show: 'cutout' }, actor, {});
    expect(backgrounds.enqueue).toHaveBeenCalledTimes(1);
    expect(backgrounds.enqueue).toHaveBeenCalledWith({ mediaAssetId: p.id, requested: true });
  });

  it('stops a photo that is still in the queue', async () => {
    const p = await photo('waiting');
    const view = await media.chooseBackground(p.id, { show: 'original' }, actor, {});
    expect(view).toMatchObject({ fileKey: p.original, background: { state: 'original' } });
  });

  it('says no when removal is off, or the product is archived', async () => {
    const p = await photo('plain');
    backgrounds.enabled = false;
    await expect(media.chooseBackground(p.id, { show: 'cutout' }, actor, {})).rejects.toMatchObject(
      { code: 'MEDIA_BACKGROUND_UNAVAILABLE' },
    );
    expect((await read(p.id)).backgroundState).toBeNull();
    await prisma.product.update({ where: { id: productId }, data: { status: 'archived' } });
    await expect(
      media.chooseBackground(p.id, { show: 'original' }, actor, {}),
    ).rejects.toMatchObject({ code: 'MEDIA_BACKGROUND_UNAVAILABLE' });
  });

  it('keeps both files when an old form is saved, and drops both when the photo is replaced', async () => {
    await prisma.product.update({ where: { id: productId }, data: { status: 'active' } });
    const p = await photo('removed');
    await media.update(p.id, { fileKey: p.original, alt: { en: 'Shoe' } }, actor, {});
    expect(await read(p.id)).toMatchObject({ fileKey: p.cutout, backgroundState: 'removed' });
    expect(deleteFile).not.toHaveBeenCalled();

    const fresh = `product/${productId}/${stamp}-fresh.jpg`;
    await media.update(p.id, { fileKey: fresh }, actor, {});
    expect(await read(p.id)).toMatchObject({
      fileKey: fresh,
      originalFileKey: null,
      cutoutFileKey: null,
      backgroundState: null,
      isCutout: null,
    });
    expect(deleteFile.mock.calls.map(([key]) => key).sort()).toEqual([p.cutout, p.original].sort());
  });

  it('deletes both files with the photo, and never one of them as an unused upload', async () => {
    await prisma.product.update({ where: { id: productId }, data: { status: 'active' } });
    const p = await photo('removed');
    expect(await media.deleteTempFile(p.original)).toBe(false);
    await media.remove(p.id, actor, {});
    expect(deleteFile.mock.calls.map(([key]) => key).sort()).toEqual([p.cutout, p.original].sort());
  });

  it('looks at the photo that becomes the main one', async () => {
    await prisma.product.update({ where: { id: productId }, data: { status: 'active' } });
    const first = await photo('removed', 0);
    const second = await photo('plain', 1);
    await media.reorder('product', productId, [second.id, first.id], actor, {});
    expect(backgrounds.enqueue).toHaveBeenCalledWith({ mediaAssetId: second.id });
  });

  it('a seller: only photos of that proposal, and "keep my photo" is remembered', async () => {
    const p = await photo('removed');
    await photos.chooseBackground(productId, p.id, { show: 'original' }, actor, {});
    expect((await photos.forProducts([productId])).get(productId)?.[0]).toMatchObject({
      background: { state: 'original' },
    });
    await expect(
      photos.chooseBackground(categoryId, p.id, { show: 'cutout' }, actor, {}),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });

    await prisma.product.update({ where: { id: productId }, data: { status: 'draft' } });
    const fileKey = `product/${productId}/${stamp}-keep.jpg`;
    await photos.apply(productId, [{ fileKey, keepOriginal: true }], actor, {});
    const kept = await prisma.mediaAsset.findFirstOrThrow({ where: { fileKey } });
    expect(kept.backgroundState).toBe('original');
  });

  it('the database refuses a cutout without a way back', async () => {
    const p = await photo('plain');
    await expect(
      prisma.mediaAsset.update({ where: { id: p.id }, data: { backgroundState: 'removed' } }),
    ).rejects.toThrow('media_asset_background_chk');
  });
});
