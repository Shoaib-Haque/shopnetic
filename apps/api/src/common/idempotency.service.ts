import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { RedisService } from '../redis/redis.service.js';
import { AppError } from './app-error.js';

export interface IdempotencyResult<T> {
  result: T;
  isReplay: boolean;
}

const idempotencyEntrySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
    requestHash: z.string(),
  }),
  z.object({
    status: z.literal('completed'),
    requestHash: z.string(),
    result: z.unknown(),
  }),
]);

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(private readonly redis: RedisService) {}

  async run<T>(
    scope: string,
    key: string | undefined,
    ownerKey: string,
    body: unknown,
    execute: () => Promise<T>,
    ttlSeconds = 86400,
  ): Promise<IdempotencyResult<T>> {
    if (!key) {
      const result = await execute();
      return { result, isReplay: false };
    }

    const bodyHash = createHash('sha256')
      .update(JSON.stringify(body ?? ''))
      .digest('hex');
    const redisKey = `idempotency:${scope}:${ownerKey}:${key}`;

    let acquired: string | null = null;
    try {
      // Atomically attempt to set a pending marker with a 30s timeout
      acquired = await this.redis.client.set(
        redisKey,
        JSON.stringify({ status: 'pending', requestHash: bodyHash }),
        'EX',
        30,
        'NX',
      );
    } catch (redisErr) {
      this.logger.warn(`Idempotency guard unavailable due to Redis set error: ${redisErr}`);
      const result = await execute();
      return { result, isReplay: false };
    }

    if (acquired === 'OK') {
      try {
        const result = await execute();
        try {
          await this.redis.client.set(
            redisKey,
            JSON.stringify({ status: 'completed', requestHash: bodyHash, result }),
            'EX',
            ttlSeconds,
          );
        } catch {
          // Redis write failure should not fail the main request
        }
        return { result, isReplay: false };
      } catch (err) {
        // If execution failed, clear the pending key so caller can retry
        try {
          await this.redis.client.del(redisKey);
        } catch {
          // ignore cleanup failure
        }
        throw err;
      }
    }

    // Key already existed -> fetch and inspect
    let existing: string | null = null;
    try {
      existing = await this.redis.client.get(redisKey);
    } catch (redisErr) {
      this.logger.warn(`Idempotency guard unavailable due to Redis get error: ${redisErr}`);
      const result = await execute();
      return { result, isReplay: false };
    }

    if (!existing) {
      // Race: pending key expired or was deleted right after NX check; re-execute
      const result = await execute();
      return { result, isReplay: false };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(existing);
    } catch {
      throw new AppError('IDEMPOTENCY_CONFLICT', 422, {
        detail: 'Malformed idempotency cache entry',
      });
    }

    const parsed = idempotencyEntrySchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new AppError('IDEMPOTENCY_CONFLICT', 422, {
        detail: 'Invalid idempotency cache structure',
      });
    }

    if (parsed.data.requestHash !== bodyHash) {
      throw new AppError('IDEMPOTENCY_CONFLICT', 422, {
        detail: 'Idempotency-Key reuse with different request payload',
      });
    }

    if (parsed.data.status === 'pending') {
      throw new AppError('IDEMPOTENCY_IN_PROGRESS', 409, {
        detail: 'A request with this Idempotency-Key is currently in progress',
      });
    }

    return { result: parsed.data.result as T, isReplay: true };
  }
}
