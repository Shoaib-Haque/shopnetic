import { describe, expect, it, vi } from 'vitest';
import type { ApiEnv } from '../config/env.js';

const add = vi.fn().mockResolvedValue({ id: 'job_transcode_1' });
const close = vi.fn().mockResolvedValue(undefined);
const disconnect = vi.fn();
const env = { REDIS_URL: 'redis://127.0.0.1:6379' } as ApiEnv;

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({ add, close })),
}));
vi.mock('ioredis', () => ({
  Redis: vi.fn().mockImplementation(() => ({ disconnect })),
}));

const { VideoTranscodeQueueService } = await import('./video-transcode-queue.service.js');
const { Queue } = await import('bullmq');

describe('VideoTranscodeQueueService', () => {
  it('enqueues video transcode jobs with exponential backoff', async () => {
    const service = new VideoTranscodeQueueService(env);

    await service.enqueueVideoTranscode({
      mediaAssetId: 'asset_1',
      fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
      ownerType: 'product',
      ownerId: '11111111-1111-1111-1111-111111111111',
    });

    expect(Queue).toHaveBeenCalledWith('video-transcode', expect.anything());
    expect(add).toHaveBeenCalledWith(
      'transcode-video',
      {
        mediaAssetId: 'asset_1',
        fileKey: 'product/11111111-1111-1111-1111-111111111111/video.mp4',
        ownerType: 'product',
        ownerId: '11111111-1111-1111-1111-111111111111',
      },
      expect.objectContaining({
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      }),
    );
  });

  it('closes queue and disconnects redis on module destroy', async () => {
    const service = new VideoTranscodeQueueService(env);
    await service.onModuleDestroy();
    expect(close).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
  });
});
