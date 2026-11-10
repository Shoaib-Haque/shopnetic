import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { ApiEnv } from '../config/env.js';
import type { MediaValidationQueueService } from '../queue/media-validation-queue.service.js';
import type { VideoModerationQueueService } from '../queue/video-moderation-queue.service.js';
import type { StorageService } from '../storage/storage.service.js';
import { MediaService } from './media.service.js';
import type { Actor } from '@shopnetic/auth';

describe('MediaService', () => {
  const actor: Actor = {
    plane: 'staff',
    accountId: 'staff_1',
    grants: [],
  };
  const meta = { correlationId: 'corr_1', ip: '127.0.0.1', userAgent: 'test' };

  it('enqueues media validation job when STORAGE_PROVIDER is s3 and key is internal', async () => {
    const createdRow = {
      id: 'asset_s3_1',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'image',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
      posterKey: null,
      width: null,
      height: null,
      durationS: null,
      blurhash: null,
      altI18n: null,
      position: 0,
      status: 'active',
      tags: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(createdRow),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      catalogOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
    } as object as PrismaService;

    const auditMock = {
      record: vi.fn().mockResolvedValue(undefined),
    } as object as AuditService;

    const envMock = {
      STORAGE_PROVIDER: 's3',
    } as ApiEnv;

    const validationQueueMock = {
      enqueueValidation: vi.fn().mockResolvedValue(undefined),
    } as object as MediaValidationQueueService;

    const service = new MediaService(
      prismaMock,
      auditMock,
      envMock,
      undefined,
      validationQueueMock,
    );

    const result = await service.create(
      'product',
      '11111111-1111-1111-1111-111111111111',
      {
        kind: 'image',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
      },
      actor,
      meta,
    );

    expect(result.id).toBe('asset_s3_1');
    expect(validationQueueMock.enqueueValidation).toHaveBeenCalledWith({
      mediaAssetId: 'asset_s3_1',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
      expectedKind: 'image',
    });
  });

  it('does not enqueue media validation when STORAGE_PROVIDER is local', async () => {
    const createdRow = {
      id: 'asset_local_1',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'image',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
      posterKey: null,
      width: null,
      height: null,
      durationS: null,
      blurhash: null,
      altI18n: null,
      position: 0,
      status: 'active',
      tags: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(createdRow),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      catalogOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
    } as object as PrismaService;

    const auditMock = {
      record: vi.fn().mockResolvedValue(undefined),
    } as object as AuditService;

    const envMock = {
      STORAGE_PROVIDER: 'local',
    } as ApiEnv;

    const validationQueueMock = {
      enqueueValidation: vi.fn().mockResolvedValue(undefined),
    } as object as MediaValidationQueueService;

    const service = new MediaService(
      prismaMock,
      auditMock,
      envMock,
      undefined,
      validationQueueMock,
    );

    await service.create(
      'product',
      '11111111-1111-1111-1111-111111111111',
      {
        kind: 'image',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
      },
      actor,
      meta,
    );

    expect(validationQueueMock.enqueueValidation).not.toHaveBeenCalled();
  });

  it('rejects with MEDIA_LIMIT_EXCEEDED when asset count reaches or exceeds 100', async () => {
    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        count: vi.fn().mockResolvedValue(100),
      },
    } as object as PrismaService;

    const service = new MediaService(prismaMock, {} as AuditService, {} as ApiEnv);

    await expect(
      service.create(
        'product',
        '11111111-1111-1111-1111-111111111111',
        {
          kind: 'image',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/123-photo.jpg',
        },
        actor,
        meta,
      ),
    ).rejects.toMatchObject({
      code: 'MEDIA_LIMIT_EXCEEDED',
      status: 422,
    });
  });

  it('clears imageType = null from existing main assets when setting imageType: "main"', async () => {
    const createdRow = {
      id: 'asset_main_1',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'image',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/main.jpg',
      imageType: 'main',
      posterKey: null,
      width: null,
      height: null,
      durationS: null,
      blurhash: null,
      altI18n: null,
      position: 0,
      status: 'active',
      tags: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const updateManyMock = vi.fn().mockResolvedValue({ count: 1 });
    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        count: vi.fn().mockResolvedValue(5),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(createdRow),
        updateMany: updateManyMock,
      },
      catalogOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
    } as object as PrismaService;

    const auditMock = {
      record: vi.fn().mockResolvedValue(undefined),
    } as object as AuditService;

    const service = new MediaService(prismaMock, auditMock, {
      STORAGE_PROVIDER: 'local',
    } as ApiEnv);

    const res = await service.create(
      'product',
      '11111111-1111-1111-1111-111111111111',
      {
        kind: 'image',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/main.jpg',
        imageType: 'main',
      },
      actor,
      meta,
    );

    expect(res.imageType).toBe('main');
    expect(updateManyMock).toHaveBeenCalledWith({
      where: {
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        imageType: 'main',
      },
      data: { imageType: null },
    });
  });

  it('creates video with initial status "pending" and enqueues video moderation job', async () => {
    const createdRow = {
      id: 'asset_vid_pending',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
      kind: 'video',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/clip.mp4',
      posterKey: null,
      width: null,
      height: null,
      durationS: 30,
      blurhash: null,
      altI18n: null,
      position: 0,
      status: 'pending',
      tags: [],
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };

    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(createdRow),
      },
      catalogOutbox: {
        create: vi.fn().mockResolvedValue({}),
      },
      $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
    } as object as PrismaService;

    const videoModerationQueueMock = {
      enqueueVideoModeration: vi.fn().mockResolvedValue(undefined),
    } as object as VideoModerationQueueService;

    const service = new MediaService(
      prismaMock,
      { record: vi.fn() } as object as AuditService,
      { STORAGE_PROVIDER: 'local' } as ApiEnv,
      undefined,
      undefined,
      undefined,
      videoModerationQueueMock,
    );

    const res = await service.create(
      'product',
      '11111111-1111-1111-1111-111111111111',
      {
        kind: 'video',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/clip.mp4',
        durationS: 30,
        status: 'active', // Should be held pending on video creation
      },
      actor,
      meta,
    );

    expect(res.status).toBe('pending');
    expect(prismaMock.mediaAsset.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'pending',
        }),
      }),
    );
    expect(videoModerationQueueMock.enqueueVideoModeration).toHaveBeenCalledWith({
      mediaAssetId: 'asset_vid_pending',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/clip.mp4',
    });
  });

  it('filters by status in listForOwner when status parameter is supplied', async () => {
    const prismaMock = {
      product: {
        findFirst: vi.fn().mockResolvedValue({
          id: '11111111-1111-1111-1111-111111111111',
          status: 'active',
          deletedAt: null,
        }),
      },
      mediaAsset: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as object as PrismaService;

    const service = new MediaService(
      prismaMock,
      { record: vi.fn() } as object as AuditService,
      { STORAGE_PROVIDER: 'local' } as ApiEnv,
    );

    await service.listForOwner('product', '11111111-1111-1111-1111-111111111111', 'active');

    expect(prismaMock.mediaAsset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerType: 'product',
          ownerId: '11111111-1111-1111-1111-111111111111',
          status: 'active',
        },
      }),
    );
  });

  describe('update guards', () => {
    it('rejects transitioning an image to pending with a validation error', async () => {
      const existingImage = {
        id: 'asset_img_1',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/photo.jpg',
        posterKey: null,
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(existingImage),
          update: vi.fn(),
        },
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await expect(
        service.update('asset_img_1', { status: 'pending' }, actor, meta),
      ).rejects.toMatchObject({
        status: 422,
        code: 'VALIDATION_ERROR',
      });
    });

    it('allows updating image status to rejected or active', async () => {
      const existingImage = {
        id: 'asset_img_2',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/photo.jpg',
        posterKey: null,
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const updatedRow = { ...existingImage, status: 'rejected' };

      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce(existingImage)
            .mockResolvedValueOnce(updatedRow),
          update: vi.fn().mockResolvedValue(updatedRow),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      const res = await service.update('asset_img_2', { status: 'rejected' }, actor, meta);
      expect(res.status).toBe('rejected');
    });

    it('rejects external URL when file extension mismatches declared media kind', async () => {
      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          count: vi.fn().mockResolvedValue(0),
        },
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      // Declared 'image' but URL ends in .mp4
      await expect(
        service.create(
          'product',
          '11111111-1111-1111-1111-111111111111',
          {
            kind: 'image',
            fileKey: 'https://cdn.example.com/media/clip.mp4?v=1',
          },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({
        code: 'MEDIA_TYPE_INVALID',
        status: 415,
      });

      // Declared 'video' but URL ends in .jpg
      await expect(
        service.create(
          'product',
          '11111111-1111-1111-1111-111111111111',
          {
            kind: 'video',
            fileKey: 'https://cdn.example.com/media/photo.jpg',
          },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({
        code: 'MEDIA_TYPE_INVALID',
        status: 415,
      });
    });

    it('accepts external URL when extension matches kind or has no extension, without calling storage', async () => {
      const createdRow = {
        id: 'asset_ext_1',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/media/photo.webp',
        posterKey: null,
        width: null,
        height: null,
        durationS: null,
        blurhash: null,
        altI18n: null,
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const storageMock = {
        fileExists: vi.fn(),
        readHeaderBytes: vi.fn(),
      };

      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          count: vi.fn().mockResolvedValue(0),
          findFirst: vi.fn().mockResolvedValue(null),
          create: vi.fn().mockResolvedValue(createdRow),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
        storageMock as object as StorageService,
      );

      // Matching extension
      const res = await service.create(
        'product',
        '11111111-1111-1111-1111-111111111111',
        {
          kind: 'image',
          fileKey: 'https://cdn.example.com/media/photo.webp',
        },
        actor,
        meta,
      );
      expect(res.id).toBe('asset_ext_1');
      expect(storageMock.fileExists).not.toHaveBeenCalled();
      expect(storageMock.readHeaderBytes).not.toHaveBeenCalled();

      // No extension (dynamic CDN path)
      const res2 = await service.create(
        'product',
        '11111111-1111-1111-1111-111111111111',
        {
          kind: 'image',
          fileKey: 'https://cdn.example.com/media/dynamic-image-stream?id=99',
        },
        actor,
        meta,
      );
      expect(res2.id).toBe('asset_ext_1');
      expect(storageMock.fileExists).not.toHaveBeenCalled();
    });

    it('rejects update with mismatched external URL extension against current kind', async () => {
      const existingImage = {
        id: 'asset_img_ext',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/photo.jpg',
        posterKey: null,
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(existingImage),
        },
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await expect(
        service.update(
          'asset_img_ext',
          { fileKey: 'https://cdn.example.com/video.mp4' },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({
        code: 'MEDIA_TYPE_INVALID',
        status: 415,
      });
    });

    it('rejects create with imageType "main" on video or non-active image', async () => {
      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          count: vi.fn().mockResolvedValue(0),
        },
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      // Video cannot be main
      await expect(
        service.create(
          'product',
          '11111111-1111-1111-1111-111111111111',
          {
            kind: 'video',
            fileKey: 'https://cdn.example.com/video.mp4',
            imageType: 'main',
          },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        status: 422,
      });

      // Rejected image cannot be main
      await expect(
        service.create(
          'product',
          '11111111-1111-1111-1111-111111111111',
          {
            kind: 'image',
            fileKey: 'https://cdn.example.com/photo.jpg',
            imageType: 'main',
            status: 'rejected',
          },
          actor,
          meta,
        ),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        status: 422,
      });
    });

    it('rejects update with imageType "main" on a rejected image', async () => {
      const rejectedImage = {
        id: 'asset_rejected_img',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/photo.jpg',
        posterKey: null,
        posterCandidates: [],
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        position: 0,
        status: 'rejected',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(rejectedImage),
        },
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await expect(
        service.update('asset_rejected_img', { imageType: 'main' }, actor, meta),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        status: 422,
      });
    });

    it('auto-clears imageType when updating a main image status to rejected', async () => {
      const currentMain = {
        id: 'asset_main_img',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/photo.jpg',
        posterKey: null,
        posterCandidates: [],
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        imageType: 'main',
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const updateMock = vi
        .fn()
        .mockResolvedValue({ ...currentMain, status: 'rejected', imageType: null });
      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(currentMain),
          update: updateMock,
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await service.update('asset_main_img', { status: 'rejected' }, actor, meta);

      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'rejected',
            imageType: null,
          }),
        }),
      );
    });

    it('auto-clears imageType when updating an infographic/lifestyle image status to rejected', async () => {
      const currentLifestyle = {
        id: 'asset_lifestyle_img',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/photo.jpg',
        posterKey: null,
        posterCandidates: [],
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        imageType: 'lifestyle',
        position: 0,
        status: 'active',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const updateMock = vi
        .fn()
        .mockResolvedValue({ ...currentLifestyle, status: 'rejected', imageType: null });
      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(currentLifestyle),
          update: updateMock,
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await service.update('asset_lifestyle_img', { status: 'rejected' }, actor, meta);

      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'rejected',
            imageType: null,
          }),
        }),
      );
    });

    it('self-heals imageType to null when updating any field on a rejected image that held a legacy imageType', async () => {
      const staleRejectedImage = {
        id: 'asset_stale_rej',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
        kind: 'image',
        fileKey: 'https://cdn.example.com/photo.jpg',
        posterKey: null,
        posterCandidates: [],
        width: 800,
        height: 600,
        durationS: null,
        blurhash: null,
        altI18n: null,
        imageType: 'main',
        position: 0,
        status: 'rejected',
        tags: [],
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };

      const updateMock = vi.fn().mockResolvedValue({
        ...staleRejectedImage,
        altI18n: { en: 'Updated alt' },
        imageType: null,
      });
      const prismaMock = {
        product: {
          findFirst: vi.fn().mockResolvedValue({
            id: '11111111-1111-1111-1111-111111111111',
            status: 'active',
            deletedAt: null,
          }),
        },
        mediaAsset: {
          findUnique: vi.fn().mockResolvedValue(staleRejectedImage),
          update: updateMock,
        },
        catalogOutbox: {
          create: vi.fn().mockResolvedValue({}),
        },
        $transaction: vi.fn().mockImplementation(async (cb) => cb(prismaMock)),
      } as object as PrismaService;

      const service = new MediaService(
        prismaMock,
        { record: vi.fn() } as object as AuditService,
        { STORAGE_PROVIDER: 'local' } as ApiEnv,
      );

      await service.update('asset_stale_rej', { alt: { en: 'Updated alt' } }, actor, meta);

      expect(updateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            imageType: null,
          }),
        }),
      );
    });
  });
});
