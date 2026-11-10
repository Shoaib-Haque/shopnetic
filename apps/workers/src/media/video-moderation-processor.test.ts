import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Job } from 'bullmq';
import type { VideoModerationJob } from '@shopnetic/events';
import type { WorkersEnv } from '../config/env.js';
import {
  processVideoModerationJob,
  type VideoModerationStorageDriver,
  type VideoModerationPrisma,
} from './video-moderation-processor.js';

vi.mock('./rekognition-moderation.js', () => ({
  startVideoContentModeration: vi.fn(),
  getVideoContentModeration: vi.fn(),
}));

const { startVideoContentModeration, getVideoContentModeration } = await import(
  './rekognition-moderation.js'
);

describe('VideoModerationProcessor', () => {
  let mockDriver: VideoModerationStorageDriver;
  let mockPrisma: VideoModerationPrisma;
  let mockFollowUp: ReturnType<typeof vi.fn>;
  let mockTranscode: ReturnType<typeof vi.fn>;
  let mockEnv: WorkersEnv;

  beforeEach(() => {
    vi.clearAllMocks();

    mockDriver = {
      deleteFile: vi.fn().mockResolvedValue(true),
    };

    mockPrisma = {
      mediaAsset: {
        findUnique: vi.fn().mockResolvedValue({
          status: 'pending',
          ownerType: 'product',
          ownerId: '11111111-1111-1111-1111-111111111111',
        }),
        update: vi.fn().mockResolvedValue({}),
      },
    };

    mockFollowUp = vi.fn().mockResolvedValue(undefined);
    mockTranscode = vi.fn().mockResolvedValue(undefined);

    mockEnv = {
      STORAGE_PROVIDER: 'local',
      REKOGNITION_ENABLED: false,
      STORAGE_BUCKET: 'media-bucket',
      REKOGNITION_REGION: 'us-east-1',
      REKOGNITION_MIN_CONFIDENCE: 70,
    } as WorkersEnv;
  });

  describe('Mock / Local Mode', () => {
    it('promotes clean video to active in local storage', async () => {
      const processor = processVideoModerationJob(
        mockDriver,
        mockPrisma,
        mockEnv,
        mockFollowUp,
        mockTranscode,
      );
      const job = {
        id: 'job_1',
        data: {
          mediaAssetId: 'asset_1',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/good-video.mp4',
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('active');
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_1' },
        data: { status: 'active' },
      });
      expect(mockTranscode).toHaveBeenCalledWith({
        mediaAssetId: 'asset_1',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/good-video.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      });
      expect(mockDriver.deleteFile).not.toHaveBeenCalled();
    });

    it('rejects video and purges file if filename matches fail_moderation hint', async () => {
      const processor = processVideoModerationJob(mockDriver, mockPrisma, mockEnv, mockFollowUp);
      const job = {
        id: 'job_2',
        data: {
          mediaAssetId: 'asset_2',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/fail_moderation_video.mp4',
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('rejected');
      expect(mockDriver.deleteFile).toHaveBeenCalledWith(
        'product/11111111-1111-1111-1111-111111111111/fail_moderation_video.mp4',
      );
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_2' },
        data: { status: 'rejected', rejectionReason: 'content_moderation', imageType: null },
      });
    });
  });

  describe('Live S3 Mode with Rekognition', () => {
    beforeEach(() => {
      mockEnv = {
        ...mockEnv,
        STORAGE_PROVIDER: 's3',
        REKOGNITION_ENABLED: true,
      };
    });

    it('initiates Rekognition StartContentModeration and enqueues delayed follow-up', async () => {
      vi.mocked(startVideoContentModeration).mockResolvedValueOnce({ jobId: 'rek_job_123' });

      const processor = processVideoModerationJob(mockDriver, mockPrisma, mockEnv, mockFollowUp);
      const job = {
        id: 'job_3',
        data: {
          mediaAssetId: 'asset_3',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('started');
      expect(startVideoContentModeration).toHaveBeenCalledWith(
        'media-bucket',
        'product/11111111-1111-1111-1111-111111111111/video.mp4',
        expect.objectContaining({ minConfidence: 70 }),
      );
      expect(mockFollowUp).toHaveBeenCalledWith(
        expect.objectContaining({
          mediaAssetId: 'asset_3',
          jobId: 'rek_job_123',
          attemptCount: 1,
        }),
        3000,
      );
    });

    it('fails open to active if StartContentModeration throws an AWS error', async () => {
      vi.mocked(startVideoContentModeration).mockRejectedValueOnce(
        new Error('AWS Rekognition ServiceUnavailable'),
      );

      const processor = processVideoModerationJob(
        mockDriver,
        mockPrisma,
        mockEnv,
        mockFollowUp,
        mockTranscode,
      );
      const job = {
        id: 'job_4',
        data: {
          mediaAssetId: 'asset_4',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('active');
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_4' },
        data: { status: 'active' },
      });
      expect(mockTranscode).toHaveBeenCalledWith({
        mediaAssetId: 'asset_4',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      });
    });

    it('polls GetContentModeration: re-enqueues follow-up when IN_PROGRESS', async () => {
      vi.mocked(getVideoContentModeration).mockResolvedValueOnce({
        status: 'IN_PROGRESS',
        prohibited: false,
        labels: [],
      });

      const processor = processVideoModerationJob(mockDriver, mockPrisma, mockEnv, mockFollowUp);
      const job = {
        id: 'job_5',
        data: {
          mediaAssetId: 'asset_5',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
          jobId: 'rek_job_123',
          startedAt: Date.now() - 5000,
          attemptCount: 1,
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('in_progress');
      expect(mockFollowUp).toHaveBeenCalledWith(
        expect.objectContaining({
          mediaAssetId: 'asset_5',
          jobId: 'rek_job_123',
          attemptCount: 2,
        }),
        3000,
      );
      expect(mockPrisma.mediaAsset.update).not.toHaveBeenCalled();
    });

    it('polls GetContentModeration: rejects and deletes file when SUCCEEDED with prohibited label', async () => {
      vi.mocked(getVideoContentModeration).mockResolvedValueOnce({
        status: 'SUCCEEDED',
        prohibited: true,
        labels: [{ name: 'Explicit Nudity', confidence: 98 }],
      });

      const processor = processVideoModerationJob(mockDriver, mockPrisma, mockEnv, mockFollowUp);
      const job = {
        id: 'job_6',
        data: {
          mediaAssetId: 'asset_6',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/nsfw.mp4',
          jobId: 'rek_job_123',
          startedAt: Date.now() - 10000,
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('rejected');
      expect(mockDriver.deleteFile).toHaveBeenCalledWith(
        'product/11111111-1111-1111-1111-111111111111/nsfw.mp4',
      );
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_6' },
        data: { status: 'rejected', rejectionReason: 'content_moderation', imageType: null },
      });
    });

    it('polls GetContentModeration: promotes to active when SUCCEEDED and clean', async () => {
      vi.mocked(getVideoContentModeration).mockResolvedValueOnce({
        status: 'SUCCEEDED',
        prohibited: false,
        labels: [],
      });

      const processor = processVideoModerationJob(
        mockDriver,
        mockPrisma,
        mockEnv,
        mockFollowUp,
        mockTranscode,
      );
      const job = {
        id: 'job_7',
        data: {
          mediaAssetId: 'asset_7',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/clean.mp4',
          jobId: 'rek_job_123',
          startedAt: Date.now() - 10000,
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('active');
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_7' },
        data: { status: 'active' },
      });
      expect(mockTranscode).toHaveBeenCalledWith({
        mediaAssetId: 'asset_7',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/clean.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      });
    });

    it('fails open to active if moderation poll times out (> 120s)', async () => {
      const processor = processVideoModerationJob(
        mockDriver,
        mockPrisma,
        mockEnv,
        mockFollowUp,
        mockTranscode,
      );
      const job = {
        id: 'job_8',
        data: {
          mediaAssetId: 'asset_8',
          fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
          jobId: 'rek_job_123',
          startedAt: Date.now() - 130_000,
        },
      } as Job<VideoModerationJob>;

      const res = await processor(job);

      expect(res.status).toBe('active');
      expect(mockPrisma.mediaAsset.update).toHaveBeenCalledWith({
        where: { id: 'asset_8' },
        data: { status: 'active' },
      });
      expect(mockTranscode).toHaveBeenCalledWith({
        mediaAssetId: 'asset_8',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      });
      expect(getVideoContentModeration).not.toHaveBeenCalled();
    });
  });
});
