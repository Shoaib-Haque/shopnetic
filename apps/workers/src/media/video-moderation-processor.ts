import type { Job } from 'bullmq';
import type { VideoModerationJob, VideoTranscodeJob } from '@shopnetic/events';
import type { MediaRejectionReason } from '@shopnetic/contracts';
import { createLogger } from '@shopnetic/observability';
import type { WorkersEnv } from '../config/env.js';
import {
  startVideoContentModeration,
  getVideoContentModeration,
} from './rekognition-moderation.js';

const log = createLogger({ service: 'video-moderation' });

export interface VideoModerationStorageDriver {
  deleteFile(key: string): Promise<boolean>;
}

export interface VideoModerationPrisma {
  mediaAsset: {
    findUnique?: (args: {
      where: { id: string };
      select: { status: true; ownerType?: true; ownerId?: true; updatedAt?: true };
    }) => Promise<{
      status: string;
      ownerType?: string;
      ownerId?: string;
      updatedAt?: Date;
    } | null>;
    update: (args: {
      where: { id: string };
      data: {
        status: 'active' | 'rejected';
        rejectionReason?: MediaRejectionReason;
        imageType?: null;
      };
    }) => Promise<unknown>;
  };
}

export type FollowUpEnqueuer = (job: VideoModerationJob, delayMs: number) => Promise<void>;
export type VideoTranscodeEnqueuer = (job: VideoTranscodeJob) => Promise<void>;

export function processVideoModerationJob(
  driver: VideoModerationStorageDriver,
  prisma: VideoModerationPrisma,
  env: WorkersEnv,
  enqueueFollowUp?: FollowUpEnqueuer,
  enqueueTranscode?: VideoTranscodeEnqueuer,
) {
  return async (
    job: Job<VideoModerationJob>,
  ): Promise<{ status: 'active' | 'rejected' | 'in_progress' | 'started' }> => {
    const { mediaAssetId, fileKey, jobId, startedAt } = job.data;

    // Check if asset still exists in DB
    let existing: { status: string; ownerType?: string; ownerId?: string } | null = null;
    if (typeof prisma.mediaAsset.findUnique === 'function') {
      existing = await prisma.mediaAsset.findUnique({
        where: { id: mediaAssetId },
        select: { status: true, ownerType: true, ownerId: true },
      });
      if (!existing || existing.status === 'rejected') {
        return { status: 'rejected' };
      }
    }

    const triggerTranscode = async () => {
      await enqueueTranscode?.({
        mediaAssetId,
        fileKey,
        ownerType: existing?.ownerType ?? 'product',
        ownerId: existing?.ownerId ?? '',
      }).catch(() => {});
    };

    // Step A: Initial moderation trigger (no Rekognition jobId yet)
    if (!jobId) {
      const isS3Live = env.STORAGE_PROVIDER === 's3' && env.REKOGNITION_ENABLED;

      if (!isS3Live) {
        // Dev / Local storage / Mock mode:
        // Automatically check filename hint for fail/prohibited keyword, or approve to 'active'
        const hint = fileKey.toLowerCase();
        const isMockProhibited = hint.includes('fail_moderation') || hint.includes('prohibited');

        if (isMockProhibited) {
          log.warn(
            { jobId: job.id, mediaAssetId, fileKey },
            'Mock Rekognition: video content prohibited; rejecting asset and purging storage file',
          );
          await driver.deleteFile(fileKey);
          await prisma.mediaAsset.update({
            where: { id: mediaAssetId },
            data: { status: 'rejected', rejectionReason: 'content_moderation', imageType: null },
          });
          return { status: 'rejected' };
        }

        log.info(
          { jobId: job.id, mediaAssetId, fileKey },
          'Video moderation cleared (mock/local mode); promoting to active',
        );
        await prisma.mediaAsset.update({
          where: { id: mediaAssetId },
          data: { status: 'active' },
        });
        await triggerTranscode();
        return { status: 'active' };
      }

      // Live S3 + AWS Rekognition:
      try {
        const startRes = await startVideoContentModeration(env.STORAGE_BUCKET, fileKey, {
          enabled: true,
          region: env.REKOGNITION_REGION,
          minConfidence: env.REKOGNITION_MIN_CONFIDENCE,
          accessKeyId: env.REKOGNITION_ACCESS_KEY_ID,
          secretAccessKey: env.REKOGNITION_SECRET_ACCESS_KEY,
          filenameHint: fileKey,
        });

        if (startRes.jobId && enqueueFollowUp) {
          await enqueueFollowUp(
            {
              mediaAssetId,
              fileKey,
              jobId: startRes.jobId,
              startedAt: Date.now(),
              attemptCount: 1,
            },
            3000,
          );
          return { status: 'started' };
        }

        // Fallback: If no jobId was returned or no follow-up queue, fail open
        await prisma.mediaAsset.update({
          where: { id: mediaAssetId },
          data: { status: 'active' },
        });
        await triggerTranscode();
        return { status: 'active' };
      } catch (err) {
        log.warn(
          {
            jobId: job.id,
            mediaAssetId,
            fileKey,
            err: err instanceof Error ? err.message : String(err),
          },
          'Rekognition StartContentModeration failed; failing open to active',
        );
        await prisma.mediaAsset.update({
          where: { id: mediaAssetId },
          data: { status: 'active' },
        });
        await triggerTranscode();
        return { status: 'active' };
      }
    }

    // Step B: Polling AWS Rekognition GetContentModeration
    const elapsed = Date.now() - (startedAt ?? 0);
    const MAX_WAIT_MS = 120_000; // 2 minutes

    if (elapsed > MAX_WAIT_MS) {
      log.warn(
        { jobId: job.id, mediaAssetId, fileKey, rekognitionJobId: jobId, elapsed },
        'Rekognition video moderation timed out after 2m; failing open to active',
      );
      await prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: { status: 'active' },
      });
      await triggerTranscode();
      return { status: 'active' };
    }

    try {
      const pollRes = await getVideoContentModeration(jobId, {
        enabled: true,
        region: env.REKOGNITION_REGION,
        minConfidence: env.REKOGNITION_MIN_CONFIDENCE,
        accessKeyId: env.REKOGNITION_ACCESS_KEY_ID,
        secretAccessKey: env.REKOGNITION_SECRET_ACCESS_KEY,
      });

      if (pollRes.status === 'IN_PROGRESS') {
        if (enqueueFollowUp) {
          await enqueueFollowUp(
            {
              ...job.data,
              attemptCount: (job.data.attemptCount ?? 1) + 1,
            },
            3000,
          );
        }
        return { status: 'in_progress' };
      }

      if (pollRes.status === 'SUCCEEDED') {
        if (pollRes.prohibited) {
          log.warn(
            { jobId: job.id, mediaAssetId, fileKey, labels: pollRes.labels },
            'Video content prohibited by Rekognition moderation; rejecting asset and purging file',
          );
          await driver.deleteFile(fileKey);
          await prisma.mediaAsset.update({
            where: { id: mediaAssetId },
            data: { status: 'rejected', rejectionReason: 'content_moderation', imageType: null },
          });
          return { status: 'rejected' };
        }

        log.info(
          { jobId: job.id, mediaAssetId, fileKey },
          'Video moderation cleared by Rekognition; promoting to active',
        );
        await prisma.mediaAsset.update({
          where: { id: mediaAssetId },
          data: { status: 'active' },
        });
        await triggerTranscode();
        return { status: 'active' };
      }

      // If FAILED status from Rekognition, fail open
      log.warn(
        { jobId: job.id, mediaAssetId, fileKey, rekognitionJobId: jobId },
        'Rekognition job status reported FAILED; failing open to active',
      );
      await prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: { status: 'active' },
      });
      await triggerTranscode();
      return { status: 'active' };
    } catch (err) {
      log.warn(
        {
          jobId: job.id,
          mediaAssetId,
          fileKey,
          rekognitionJobId: jobId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Rekognition GetContentModeration failed; failing open to active',
      );
      await prisma.mediaAsset.update({
        where: { id: mediaAssetId },
        data: { status: 'active' },
      });
      await triggerTranscode();
      return { status: 'active' };
    }
  };
}
