import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';
import { AppError } from './app-error.js';

export interface IdempotencyResult<T> {
  result: T;
  isReplay: boolean;
}

@Injectable()
export class IdempotencyService {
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

    const existing = await this.redis.client.get(redisKey);
    if (existing) {
      try {
        const parsed = JSON.parse(existing) as { requestHash: string; result: T };
        if (parsed.requestHash !== bodyHash) {
          throw new AppError('IDEMPOTENCY_CONFLICT', 422, {
            detail: 'Idempotency-Key reuse with different request payload',
          });
        }
        return { result: parsed.result, isReplay: true };
      } catch (err) {
        if (err instanceof AppError) throw err;
        // transient parse error -> proceed to execute
      }
    }

    const result = await execute();

    try {
      await this.redis.client.set(
        redisKey,
        JSON.stringify({ requestHash: bodyHash, result }),
        'EX',
        ttlSeconds,
      );
    } catch {
      // Redis write failure should not fail the main request
    }

    return { result, isReplay: false };
  }
}
