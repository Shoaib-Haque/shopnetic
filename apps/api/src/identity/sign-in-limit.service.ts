import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { API_ENV, rateLimitDisabled, type ApiEnv } from '../config/env.js';
import { RedisService } from '../redis/redis.service.js';
import { hashOpaqueToken } from './opaque-token.js';

/** Owner, 2026-12-29: ten wrong passwords close the sign-in of that email for 15 minutes. */
export const SIGN_IN_TRIES = 10;
export const SIGN_IN_CLOSED_SECONDS = 15 * 60;

type Plane = 'marketplace' | 'staff';

/**
 * RV-45: counts wrong tries per email, from any internet address, on top of the limit per address.
 * An email without an account counts the same way, so the answer does not tell which exist. A try
 * is counted before it is checked and taken back when it was right: many at the same moment cannot
 * slip by. Without Redis sign-in goes on, like the other limits.
 */
@Injectable()
export class SignInLimitService {
  private readonly logger = new Logger(SignInLimitService.name);

  constructor(
    private readonly redis: RedisService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** Throws 429 while closed, also for the right password. */
  async begin(plane: Plane, email: string): Promise<void> {
    if (rateLimitDisabled(this.env)) return;
    const key = keyOf(plane, email);
    const replies = await this.safely(() =>
      this.redis.client
        .multi()
        .set(key, 0, 'EX', SIGN_IN_CLOSED_SECONDS, 'NX')
        .incr(key)
        .ttl(key)
        .exec(),
    );
    const count = Number(replies?.[1]?.[1] ?? 0);
    if (count > SIGN_IN_TRIES) throw AppError.rateLimited(Number(replies?.[2]?.[1] ?? 0));
  }

  /** `true`: this was the tenth, sign-in is closed from now. */
  async failed(plane: Plane, email: string): Promise<boolean> {
    if (rateLimitDisabled(this.env)) return false;
    const key = keyOf(plane, email);
    const count = Number((await this.safely(() => this.redis.client.get(key))) ?? 0);
    if (count < SIGN_IN_TRIES) return false;
    await this.safely(() => this.redis.client.expire(key, SIGN_IN_CLOSED_SECONDS));
    return true;
  }

  /** The password was right but the sign-in is not done: the try does not count. */
  async takeBack(plane: Plane, email: string): Promise<void> {
    if (rateLimitDisabled(this.env)) return;
    const key = keyOf(plane, email);
    const left = await this.safely(() => this.redis.client.decr(key));
    // The key ran out meanwhile: DECR made a new one that would never end.
    if (left !== null && left < 0) await this.clear(plane, email);
  }

  async clear(plane: Plane, email: string): Promise<void> {
    await this.safely(() => this.redis.client.del(keyOf(plane, email)));
  }

  private async safely<T>(run: () => Promise<T>): Promise<T | null> {
    try {
      return await run();
    } catch (err) {
      this.logger.warn(`sign-in limit not counted: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }
}

function keyOf(plane: Plane, email: string): string {
  return `signin:${plane}:${hashOpaqueToken(email.trim().toLowerCase())}`;
}
