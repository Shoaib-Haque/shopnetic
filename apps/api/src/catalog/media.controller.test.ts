import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { MediaController } from './media.controller.js';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { RATE_LIMIT_KEY, type RateLimitRule } from '../common/rate-limit.decorator.js';

describe('MediaController Rate Limiting & Guards', () => {
  it('attaches RateLimitGuard to controller guards', () => {
    const guards = Reflect.getMetadata('__guards__', MediaController) as Array<unknown>;
    expect(guards).toContain(RateLimitGuard);
  });

  it('attaches rate limit rule to createForProduct', () => {
    const rule = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      MediaController.prototype.createForProduct,
    ) as RateLimitRule;
    expect(rule).toBeDefined();
    expect(rule.name).toBe('media:create');
    expect(rule.limit).toBe(60);
    expect(rule.windowSeconds).toBe(60);
  });

  it('attaches rate limit rule to update', () => {
    const rule = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      MediaController.prototype.update,
    ) as RateLimitRule;
    expect(rule).toBeDefined();
    expect(rule.name).toBe('media:update');
    expect(rule.limit).toBe(60);
    expect(rule.windowSeconds).toBe(60);
  });

  it('attaches rate limit rule to reorderForProduct', () => {
    const rule = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      MediaController.prototype.reorderForProduct,
    ) as RateLimitRule;
    expect(rule).toBeDefined();
    expect(rule.name).toBe('media:reorder');
    expect(rule.limit).toBe(30);
    expect(rule.windowSeconds).toBe(60);
  });

  it('attaches rate limit rule to abortUpload', () => {
    const rule = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      MediaController.prototype.abortUpload,
    ) as RateLimitRule;
    expect(rule).toBeDefined();
    expect(rule.name).toBe('media:abort');
    expect(rule.limit).toBe(60);
    expect(rule.windowSeconds).toBe(60);
  });

  it('attaches rate limit rule to putTag', () => {
    const rule = Reflect.getMetadata(
      RATE_LIMIT_KEY,
      MediaController.prototype.putTag,
    ) as RateLimitRule;
    expect(rule).toBeDefined();
    expect(rule.name).toBe('media:tag');
    expect(rule.limit).toBe(60);
    expect(rule.windowSeconds).toBe(60);
  });
});
