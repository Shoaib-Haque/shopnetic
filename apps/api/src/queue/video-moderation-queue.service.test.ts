import { describe, expect, it, vi } from 'vitest';
import type { ApiEnv } from '../config/env.js';

const add = vi.fn().mockResolvedValue(undefined);
const close = vi.fn().mockResolvedValue(undefined);
const env = { REDIS_URL: 'redis://localhost:6380' } as ApiEnv;

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({ add, close })),
}));
vi.mock('ioredis', () => ({
  Redis: vi.fn().mockImplementation(() => ({ disconnect: vi.fn() })),
}));

const { VideoModerationQueueService } = await import('./video-moderation-queue.service.js');
const { Queue } = await import('bullmq');

describe('VideoModerationQueueService', () => {
  it('enqueues a video moderation job on the video-moderation queue', async () => {
    const service = new VideoModerationQueueService(env);

    await service.enqueueVideoModeration({
      mediaAssetId: 'asset_vid_1',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/123-video.mp4',
    });

    expect(Queue).toHaveBeenCalledWith('video-moderation', expect.anything());
    expect(add).toHaveBeenCalledWith(
      'moderate-video',
      {
        mediaAssetId: 'asset_vid_1',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/123-video.mp4',
      },
      expect.objectContaining({
        attempts: 5,
        removeOnComplete: { count: 500 },
        removeOnFail: { count: 1000 },
      }),
    );
  });

  it('closes the queue and disconnects on module destroy', async () => {
    const service = new VideoModerationQueueService(env);
    await service.onModuleDestroy();
    expect(close).toHaveBeenCalled();
  });
});
