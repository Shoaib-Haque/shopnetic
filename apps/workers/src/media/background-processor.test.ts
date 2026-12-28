import type { Job } from 'bullmq';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { ImageBackgroundJob } from '@shopnetic/events';
import { NEEDED_MEMORY_BYTES, processImageBackgroundJob } from './background-processor.js';

const KEY = 'product/11111111-1111-1111-1111-111111111111/1-a-shoe.jpg';
const CUTOUT = 'product/11111111-1111-1111-1111-111111111111/1-a-shoe-cutout.webp';
const updatedAt = new Date('2026-12-28T06:00:00Z');

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    ownerType: 'product',
    ownerId: 'p1',
    kind: 'image',
    status: 'active',
    imageType: null,
    fileKey: KEY,
    isCutout: false,
    backgroundState: null as string | null,
    updatedAt,
    ...over,
  };
}

async function setup(
  options: {
    row?: Record<string, unknown>;
    lead?: string;
    share?: number;
    free?: number;
    /** What a person does while the model works. */
    during?: (current: ReturnType<typeof row>) => void;
    removeFails?: boolean;
  } = {},
) {
  const current = row(options.row);
  const cutout = await sharp({
    create: { width: 40, height: 40, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 0 } },
  })
    .webp()
    .toBuffer();
  const updateMany = vi.fn(
    async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const fits = Object.entries(where).every(
        ([key, value]) => current[key as keyof typeof current] === value,
      );
      if (fits) Object.assign(current, data);
      return { count: fits ? 1 : 0 };
    },
  );
  const prisma = {
    mediaAsset: {
      findUnique: vi.fn(async () => ({ ...current })),
      findMany: vi.fn(async () => [{ id: options.lead ?? 'm1', imageType: null, tags: [] }]),
      updateMany,
    },
  } as never;
  const storage = {
    readBuffer: vi.fn(async () => Buffer.from('photo')),
    saveFile: vi.fn(async () => true),
  };
  const remover = {
    remove: vi.fn(async () => {
      options.during?.(current);
      if (options.removeFails) throw new Error('out of memory');
      return { image: cutout, width: 40, height: 40, share: options.share ?? 0.4 };
    }),
    close: vi.fn(),
  };
  const refreshSearch = vi.fn(async () => undefined);
  const process = processImageBackgroundJob({
    storage,
    prisma,
    remover,
    refreshSearch,
    freeMemory: () => options.free ?? NEEDED_MEMORY_BYTES,
  });
  const run = (data: Partial<ImageBackgroundJob> = {}, attemptsMade = 0) =>
    process({
      data: { mediaAssetId: 'm1', ...data },
      attemptsMade,
      opts: { attempts: 5 },
    } as object as Job<ImageBackgroundJob>);
  return { current, run, remover, storage, refreshSearch };
}

describe('processImageBackgroundJob (plan/54 SR9)', () => {
  it('shows the cutout, keeps the original, and tells search', async () => {
    const { current, run, storage, refreshSearch } = await setup();
    expect(await run()).toEqual({ status: 'removed' });
    expect(current).toMatchObject({
      fileKey: CUTOUT,
      cutoutFileKey: CUTOUT,
      originalFileKey: KEY,
      backgroundState: 'removed',
      isCutout: true,
      updatedAt,
    });
    expect(storage.saveFile).toHaveBeenCalledWith(CUTOUT, expect.any(Buffer), 'image/webp');
    expect(refreshSearch).toHaveBeenCalledWith('p1');
  });

  it.each([
    ['a photo that is not the main one', { lead: 'other' }],
    ['a product on white', { row: { isCutout: true } }],
    ['a photo nobody looked at yet', { row: { isCutout: null } }],
    ['a size chart', { row: { imageType: 'size_chart' } }],
    ['a lifestyle photo', { row: { imageType: 'lifestyle' } }],
    ['a photo whose original was chosen', { row: { backgroundState: 'original' } }],
    ['a photo that is already done', { row: { backgroundState: 'removed' } }],
    ['a picture on another website', { row: { fileKey: 'https://example.com/a.jpg' } }],
  ])('leaves %s alone', async (_name, options) => {
    const { run, remover } = await setup(options);
    expect(await run()).toEqual({ status: 'skipped' });
    expect(remover.remove).not.toHaveBeenCalled();
  });

  it('does any photo a person asked for', async () => {
    const { run } = await setup({ lead: 'other', row: { backgroundState: 'waiting' } });
    expect(await run({ requested: true })).toEqual({ status: 'removed' });
  });

  it.each([
    ['almost nothing', 0.05],
    ['nearly everything', 0.95],
  ])('keeps the original when %s is left', async (_name, share) => {
    const { current, run } = await setup({ share });
    expect(await run()).toEqual({ status: 'failed' });
    expect(current).toMatchObject({ fileKey: KEY, backgroundState: 'failed' });
  });

  it('does not overrule a person who chose the original while it worked', async () => {
    const { current, run, refreshSearch } = await setup({
      during: (c) => void (c.backgroundState = 'original'),
    });
    expect(await run()).toEqual({ status: 'skipped' });
    expect(current).toMatchObject({ fileKey: KEY, backgroundState: 'original' });
    expect(refreshSearch).not.toHaveBeenCalled();
  });

  it('does not put an old cutout on a photo that was replaced', async () => {
    const { current, run } = await setup({ during: (c) => void (c.fileKey = 'product/x/new.jpg') });
    expect(await run()).toEqual({ status: 'skipped' });
    expect(current.fileKey).toBe('product/x/new.jpg');
  });

  it('waits when memory is short, without starting the model', async () => {
    const { current, run, remover } = await setup({ free: NEEDED_MEMORY_BYTES - 1 });
    await expect(run()).rejects.toThrow('memory');
    expect(remover.remove).not.toHaveBeenCalled();
    expect(current.backgroundState).toBe('waiting');
  });

  it('gives up after the last try and keeps the original', async () => {
    const { current, run } = await setup({ removeFails: true });
    await expect(run({}, 3)).rejects.toThrow('out of memory');
    expect(await run({}, 4)).toEqual({ status: 'failed' });
    expect(current).toMatchObject({ fileKey: KEY, backgroundState: 'failed' });
  });
});
