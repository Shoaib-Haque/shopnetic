import { describe, expect, it, vi } from 'vitest';
import type { Job } from 'bullmq';
import type { VideoTranscodeJob } from '@shopnetic/events';
import {
  processVideoTranscodeJob,
  type VideoTranscodeStorageDriver,
  type VideoTranscodePrisma,
} from './video-transcode-processor.js';
import * as generator from './video-transcode-generator.js';

describe('processVideoTranscodeJob', () => {
  const fakeJob = {
    data: {
      mediaAssetId: 'asset_v1',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
    },
  } as Job<VideoTranscodeJob>;

  it('skips external video keys', async () => {
    const driver: VideoTranscodeStorageDriver = {
      fetchSourceFile: vi.fn(),
      saveStreamFile: vi.fn(),
    };
    const prisma: VideoTranscodePrisma = {
      mediaAsset: {
        update: vi.fn(),
      },
    };

    const processor = processVideoTranscodeJob(driver, prisma);
    const result = await processor({
      data: {
        mediaAssetId: 'asset_v1',
        fileKey: 'https://example.com/external-video.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      },
    } as Job<VideoTranscodeJob>);

    expect(result.status).toBe('failed');
    expect(driver.fetchSourceFile).not.toHaveBeenCalled();
    expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('skips if asset is rejected or missing in database', async () => {
    const driver: VideoTranscodeStorageDriver = {
      fetchSourceFile: vi.fn(),
      saveStreamFile: vi.fn(),
    };
    const prisma: VideoTranscodePrisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ status: 'rejected' }),
        update: vi.fn(),
      },
    };

    const processor = processVideoTranscodeJob(driver, prisma);
    const result = await processor(fakeJob);

    expect(result.status).toBe('failed');
    expect(driver.fetchSourceFile).not.toHaveBeenCalled();
  });

  it('returns failed if driver cannot fetch source file', async () => {
    const driver: VideoTranscodeStorageDriver = {
      fetchSourceFile: vi.fn().mockResolvedValue(false),
      saveStreamFile: vi.fn(),
    };
    const prisma: VideoTranscodePrisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ status: 'active', updatedAt: new Date() }),
        update: vi.fn(),
      },
    };

    const processor = processVideoTranscodeJob(driver, prisma);
    const result = await processor(fakeJob);

    expect(result.status).toBe('failed');
    expect(prisma.mediaAsset.update).not.toHaveBeenCalled();
  });

  it('successfully transcodes, saves files, and updates streamingManifests in database', async () => {
    const driver: VideoTranscodeStorageDriver = {
      fetchSourceFile: vi.fn().mockResolvedValue(true),
      saveStreamFile: vi.fn().mockResolvedValue(true),
    };
    const now = new Date();
    const prisma: VideoTranscodePrisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({ status: 'active', updatedAt: now }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    vi.spyOn(generator, 'generateAdaptiveStreamingFiles').mockResolvedValue({
      hlsMasterKey: 'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/hls/master.m3u8',
      dashManifestKey:
        'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/dash/manifest.mpd',
      files: [
        {
          localPath: '/tmp/hls/master.m3u8',
          storageKey:
            'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/hls/master.m3u8',
          contentType: 'application/vnd.apple.mpegurl',
        },
        {
          localPath: '/tmp/dash/manifest.mpd',
          storageKey:
            'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/dash/manifest.mpd',
          contentType: 'application/dash+xml',
        },
      ],
    });

    const processor = processVideoTranscodeJob(driver, prisma);
    const result = await processor(fakeJob);

    expect(result.status).toBe('completed');
    expect(driver.saveStreamFile).toHaveBeenCalledTimes(2);
    expect(prisma.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: 'asset_v1' },
      data: {
        streamingManifests: {
          hls: 'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/hls/master.m3u8',
          dash: 'product/11111111-1111-1111-1111-111111111111/stream/asset_v1/dash/manifest.mpd',
        },
        updatedAt: now,
      },
    });
  });
});
