import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { MediaValidationJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';
import {
  createStorageValidator,
  processMediaValidationJob,
  type StorageValidatorDriver,
} from './media-validation-processor.js';

describe('processMediaValidationJob', () => {
  const fakeJob = (data: MediaValidationJob): Job<MediaValidationJob> =>
    ({
      id: 'job_val_1',
      data,
    }) as object as Job<MediaValidationJob>;

  it('passes validation for valid image magic bytes and strips EXIF metadata', async () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(jpegBytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      stripImageExif: vi.fn().mockResolvedValue(true),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_1',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/photo.jpg',
        expectedKind: 'image',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(validator.readHeaderBytes).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/photo.jpg',
      64,
    );
    expect(validator.stripImageExif).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/photo.jpg',
    );
    expect(validator.deleteFile).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('passes validation for valid video magic bytes and does not delete or reject', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(30),
    };
    const prisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ durationS: 30 }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_video',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(validator.deleteFile).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('rejects video and deletes storage object when duration exceeds 120 seconds', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(125),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_too_long',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/long-video.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/long-video.mp4',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_too_long' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects video and deletes storage object when video resolution exceeds 1080p (1920px max dimension)', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeStructure: vi.fn().mockResolvedValue({
        durationS: 30,
        width: 3840,
        height: 2160,
      }),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_4k',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/4k-video.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/4k-video.mp4',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_4k' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects video exceeding 120s even with fractional duration (e.g. 120.4 seconds)', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(120.4),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_fractional_long',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/fractional-long.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/fractional-long.mp4',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_fractional_long' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects video and deletes storage object when duration probe returns null (corrupted video)', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(null),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_corrupt_vid',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/corrupt.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/corrupt.mp4',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_corrupt_vid' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('updates MediaAsset.durationS with probed duration when durationS is unset', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(45),
    };
    const prisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ durationS: null }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_unset_duration',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_unset_duration' },
      data: { durationS: 45 },
    });
  });

  it('updates MediaAsset.durationS with rounded integer when probed duration is fractional', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(45.6),
    };
    const prisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ durationS: null }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_unset_duration_frac',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_unset_duration_frac' },
      data: { durationS: 46 },
    });
  });

  it('generates poster candidates when posterCandidates is empty', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const candKeys = [
      'product/1/vid-poster-cand-1.jpg',
      'product/1/vid-poster-cand-2.jpg',
      'product/1/vid-poster-cand-3.jpg',
    ];
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(30),
      generatePosterCandidates: vi.fn().mockResolvedValue(candKeys),
    };
    const prisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ durationS: 30, posterCandidates: [] }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_cand_test',
        fileKey: 'product/1/vid.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(validator.generatePosterCandidates).toHaveBeenCalledWith('product/1/vid.mp4', 30);
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_cand_test' },
      data: { posterCandidates: candKeys },
    });
  });

  it('preserves existing updatedAt timestamp when updating duration and poster candidates', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const candKeys = [
      'product/1/vid-poster-cand-1.jpg',
      'product/1/vid-poster-cand-2.jpg',
      'product/1/vid-poster-cand-3.jpg',
    ];
    const fixedUpdatedAt = new Date('2026-11-06T11:42:16.842Z');
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      probeDuration: vi.fn().mockResolvedValue(30),
      generatePosterCandidates: vi.fn().mockResolvedValue(candKeys),
    };
    const prisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({
          durationS: null,
          posterCandidates: [],
          posterKey: null,
          updatedAt: fixedUpdatedAt,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_preserve_ts',
        fileKey: 'product/1/vid.mp4',
        expectedKind: 'video',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(prisma.mediaAsset.findUnique).toHaveBeenCalledWith({
      where: { id: 'asset_preserve_ts' },
      select: { durationS: true, posterCandidates: true, posterKey: true, updatedAt: true },
    });
    // First update: durationS with preserved updatedAt
    expect(prisma.mediaAsset.update).toHaveBeenNthCalledWith(1, {
      where: { id: 'asset_preserve_ts' },
      data: {
        durationS: 30,
        updatedAt: fixedUpdatedAt,
      },
    });
    // Second update: posterCandidates with preserved updatedAt
    expect(prisma.mediaAsset.update).toHaveBeenNthCalledWith(2, {
      where: { id: 'asset_preserve_ts' },
      data: {
        posterCandidates: candKeys,
        updatedAt: fixedUpdatedAt,
      },
    });
  });

  it('deletes storage object and rejects DB row on invalid magic bytes', async () => {
    const textBytes = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]); // 'Hello'
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(textBytes),
      deleteFile: vi.fn().mockResolvedValue(true),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_bad',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/corrupted.jpg',
        expectedKind: 'image',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/corrupted.jpg',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_bad' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects asset when detected kind mismatches expected kind', async () => {
    const mp4Bytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 0x00, 0x00, 0x00,
      0x00,
    ]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(mp4Bytes),
      deleteFile: vi.fn().mockResolvedValue(true),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_mismatch',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/sneaky.jpg',
        expectedKind: 'image', // Video uploaded as image
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/sneaky.jpg',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_mismatch' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects asset when header cannot be read (missing/null)', async () => {
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(null),
      deleteFile: vi.fn().mockResolvedValue(true),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_missing',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/missing.jpg',
        expectedKind: 'image',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/missing.jpg',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_missing' },
      data: { status: 'rejected', rejectionReason: 'security_validation', imageType: null },
    });
  });

  it('rejects image and purges file when moderation flags prohibited content', async () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(jpegBytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      checkImageModeration: vi.fn().mockResolvedValue({
        prohibited: true,
        labels: [{ name: 'Explicit Nudity', confidence: 98 }],
      }),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_prohibited',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/fail_moderation.jpg',
        expectedKind: 'image',
      }),
    );

    expect(result).toEqual({ status: 'rejected' });
    expect(validator.checkImageModeration).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/fail_moderation.jpg',
    );
    expect(validator.deleteFile).toHaveBeenCalledWith(
      'product/11111111-1111-1111-1111-111111111111/fail_moderation.jpg',
    );
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_prohibited' },
      data: { status: 'rejected', rejectionReason: 'content_moderation', imageType: null },
    });
  });

  it('passes image when moderation check returns non-prohibited', async () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const validator: StorageValidatorDriver = {
      readHeaderBytes: vi.fn().mockResolvedValue(jpegBytes),
      deleteFile: vi.fn().mockResolvedValue(true),
      checkImageModeration: vi.fn().mockResolvedValue({
        prohibited: false,
        labels: [],
      }),
      stripImageExif: vi.fn().mockResolvedValue(true),
    };
    const prisma = {
      mediaAsset: {
        update: vi.fn().mockResolvedValue({}),
      },
    };

    const processor = processMediaValidationJob(validator, prisma);
    const result = await processor(
      fakeJob({
        mediaAssetId: 'asset_clean',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/clean.jpg',
        expectedKind: 'image',
      }),
    );

    expect(result).toEqual({ status: 'valid' });
    expect(validator.deleteFile).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('preserves all frames of animated GIFs when stripping EXIF in local driver', async () => {
    const sharp = (await import('sharp')).default;
    const { mkdtemp, rm, writeFile, readFile, mkdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');

    const tempDir = await mkdtemp(join(tmpdir(), 'gif-test-'));
    try {
      const driver = createStorageValidator({
        STORAGE_PROVIDER: 'local',
        STORAGE_LOCAL_DIR: tempDir,
      } as WorkersEnv);

      // Base64 of a 2-frame animated GIF
      const gifB64 =
        'R0lGODdhCgAKAIEAAP8AAAAAAAAAAAAAACwAAAAACgAKAAAIEgABCBxIsKDBgwgTKlzIsGHCgAAh+QQBAAABACwAAAAACgAKAIEA/wAAAAAAAAAAAAAIEgABCBxIsKDBgwgTKlzIsGHCgAA7';
      const gifBuffer = Buffer.from(gifB64, 'base64');
      const fileKey = 'product/test/animated.gif';
      const fullDir = join(tempDir, 'product', 'test');
      await mkdir(fullDir, { recursive: true });
      await writeFile(join(tempDir, fileKey), gifBuffer);

      // Strip EXIF via driver
      const stripped = await driver.stripImageExif?.(fileKey);
      expect(stripped).toBe(true);

      // Verify the resulting file on disk still has 2 frames
      const resultBytes = await readFile(join(tempDir, fileKey));
      const meta = await sharp(resultBytes, { animated: true }).metadata();
      expect(meta.pages).toBe(2);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});
