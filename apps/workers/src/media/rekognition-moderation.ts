import {
  RekognitionClient,
  DetectModerationLabelsCommand,
  StartContentModerationCommand,
  GetContentModerationCommand,
} from '@aws-sdk/client-rekognition';
import { createLogger } from '@shopnetic/observability';
import { MEDIA_REKOGNITION_MIN_CONFIDENCE } from '@shopnetic/contracts';

const log = createLogger({ service: 'rekognition-moderation' });

export interface RekognitionModerationOptions {
  enabled?: boolean | undefined;
  region?: string | undefined;
  minConfidence?: number | undefined;
  accessKeyId?: string | undefined;
  secretAccessKey?: string | undefined;
  filenameHint?: string | undefined;
}

export interface ModerationLabelResult {
  name: string;
  confidence: number;
  parentName?: string;
}

export interface ImageModerationResult {
  prohibited: boolean;
  labels: ModerationLabelResult[];
}

export interface StartVideoModerationResult {
  jobId?: string | undefined;
  prohibited?: boolean | undefined;
  labels?: ModerationLabelResult[] | undefined;
}

export interface VideoModerationPollResult {
  status: 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED';
  prohibited: boolean;
  labels: ModerationLabelResult[];
}

function getRekognitionClient(options: RekognitionModerationOptions): RekognitionClient {
  return new RekognitionClient({
    region: options.region ?? 'us-east-1',
    ...(options.accessKeyId && options.secretAccessKey
      ? {
          credentials: {
            accessKeyId: options.accessKeyId,
            secretAccessKey: options.secretAccessKey,
          },
        }
      : {}),
  });
}

/**
 * Validates image content using AWS Rekognition DetectModerationLabels API.
 * When `enabled: false`, operates in dev mock mode:
 * Passes all images unless `filenameHint` contains 'fail_moderation' or 'prohibited'.
 */
export async function checkImageContentModeration(
  imageBytes: Uint8Array | Buffer,
  options: RekognitionModerationOptions,
): Promise<ImageModerationResult> {
  const minConfidence = options.minConfidence ?? MEDIA_REKOGNITION_MIN_CONFIDENCE;

  // Mock / bypass mode when Rekognition is not explicitly enabled
  if (!options.enabled) {
    const hint = (options.filenameHint ?? '').toLowerCase();
    const isMockProhibited = hint.includes('fail_moderation') || hint.includes('prohibited');

    if (isMockProhibited) {
      log.warn(
        { filenameHint: options.filenameHint },
        'Mock Rekognition: image content prohibited (matched mock trigger)',
      );
      return {
        prohibited: true,
        labels: [{ name: 'Explicit Nudity', confidence: 99 }],
      };
    }

    return { prohibited: false, labels: [] };
  }

  // Live AWS Rekognition API call
  try {
    const client = getRekognitionClient(options);

    const res = await client.send(
      new DetectModerationLabelsCommand({
        Image: { Bytes: imageBytes },
        MinConfidence: minConfidence,
      }),
    );

    const labels: ModerationLabelResult[] = (res.ModerationLabels ?? []).map((l) => ({
      name: l.Name ?? 'Unknown',
      confidence: l.Confidence ?? 0,
      ...(l.ParentName ? { parentName: l.ParentName } : {}),
    }));

    const prohibited = labels.some((l) => l.confidence >= minConfidence);

    if (prohibited) {
      log.warn(
        { labels, minConfidence },
        'Rekognition: image content prohibited by moderation labels',
      );
    }

    return { prohibited, labels };
  } catch (err) {
    log.error(
      { err: err instanceof Error ? err.message : String(err) },
      'Rekognition DetectModerationLabels failed',
    );
    throw err;
  }
}

/**
 * Initiates video content moderation using AWS Rekognition StartContentModeration API.
 * When `enabled: false`, operates in dev mock mode:
 * Passes immediately unless `filenameHint` contains 'fail_moderation' or 'prohibited'.
 */
export async function startVideoContentModeration(
  bucket: string,
  key: string,
  options: RekognitionModerationOptions,
): Promise<StartVideoModerationResult> {
  const minConfidence = options.minConfidence ?? MEDIA_REKOGNITION_MIN_CONFIDENCE;

  // Mock / bypass mode
  if (!options.enabled) {
    const hint = (options.filenameHint ?? key).toLowerCase();
    const isMockProhibited = hint.includes('fail_moderation') || hint.includes('prohibited');

    if (isMockProhibited) {
      log.warn(
        { key, filenameHint: options.filenameHint },
        'Mock Rekognition: video content prohibited (matched mock trigger)',
      );
      return {
        prohibited: true,
        labels: [{ name: 'Explicit Nudity', confidence: 99 }],
      };
    }

    return { prohibited: false, labels: [] };
  }

  // Live AWS Rekognition StartContentModeration call
  try {
    const client = getRekognitionClient(options);

    const res = await client.send(
      new StartContentModerationCommand({
        Video: {
          S3Object: {
            Bucket: bucket,
            Name: key,
          },
        },
        MinConfidence: minConfidence,
      }),
    );

    log.info({ key, jobId: res.JobId }, 'Rekognition video moderation job started');
    return { jobId: res.JobId };
  } catch (err) {
    log.error(
      { key, err: err instanceof Error ? err.message : String(err) },
      'Rekognition StartContentModeration failed',
    );
    throw err;
  }
}

/**
 * Polls video content moderation results using AWS Rekognition GetContentModeration API.
 */
export async function getVideoContentModeration(
  jobId: string,
  options: RekognitionModerationOptions,
): Promise<VideoModerationPollResult> {
  const minConfidence = options.minConfidence ?? MEDIA_REKOGNITION_MIN_CONFIDENCE;

  if (!options.enabled) {
    return { status: 'SUCCEEDED', prohibited: false, labels: [] };
  }

  try {
    const client = getRekognitionClient(options);

    const res = await client.send(
      new GetContentModerationCommand({
        JobId: jobId,
      }),
    );

    const status = res.JobStatus ?? 'FAILED';
    if (status === 'IN_PROGRESS') {
      return { status: 'IN_PROGRESS', prohibited: false, labels: [] };
    }

    if (status === 'FAILED') {
      log.warn(
        { jobId, statusMessage: res.StatusMessage },
        'Rekognition video job reported FAILED',
      );
      return { status: 'FAILED', prohibited: false, labels: [] };
    }

    const labels: ModerationLabelResult[] = (res.ModerationLabels ?? [])
      .map((entry) => entry.ModerationLabel)
      .filter((l): l is NonNullable<typeof l> => l != null)
      .map((l) => ({
        name: l.Name ?? 'Unknown',
        confidence: l.Confidence ?? 0,
        ...(l.ParentName ? { parentName: l.ParentName } : {}),
      }));

    const prohibited = labels.some((l) => l.confidence >= minConfidence);

    if (prohibited) {
      log.warn(
        { jobId, labels, minConfidence },
        'Rekognition: video content prohibited by moderation labels',
      );
    }

    return { status: 'SUCCEEDED', prohibited, labels };
  } catch (err) {
    log.error(
      { jobId, err: err instanceof Error ? err.message : String(err) },
      'Rekognition GetContentModeration failed',
    );
    throw err;
  }
}
