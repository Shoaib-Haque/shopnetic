import { RekognitionClient, DetectModerationLabelsCommand } from '@aws-sdk/client-rekognition';
import { createLogger } from '@shopnetic/observability';
import { MEDIA_REKOGNITION_MIN_CONFIDENCE } from '@shopnetic/contracts';
import { AppError } from '../common/app-error.js';
import type { ApiEnv } from '../config/env.js';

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
    const client = new RekognitionClient({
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

/** Refuses a prohibited picture (422). When the check itself fails, the picture is let through. */
export async function assertImageAllowed(
  image: Buffer,
  key: string,
  env: ApiEnv | undefined,
): Promise<void> {
  let result: ImageModerationResult;
  try {
    result = await checkImageContentModeration(image, {
      enabled: env?.REKOGNITION_ENABLED,
      region: env?.REKOGNITION_REGION,
      minConfidence: env?.REKOGNITION_MIN_CONFIDENCE,
      accessKeyId: env?.REKOGNITION_ACCESS_KEY_ID || env?.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env?.REKOGNITION_SECRET_ACCESS_KEY || env?.STORAGE_SECRET_ACCESS_KEY,
      filenameHint: key,
    });
  } catch (err) {
    log.warn(
      { key, err: err instanceof Error ? err.message : String(err) },
      'Failed to check image moderation via Rekognition; failing open',
    );
    return;
  }
  if (!result.prohibited) return;
  const labels = result.labels.map((l) => `${l.name} (${Math.round(l.confidence)}%)`).join(', ');
  throw new AppError('MEDIA_CONTENT_PROHIBITED', 422, {
    detail: `Media content prohibited: ${labels || 'inappropriate material detected'}`,
  });
}
