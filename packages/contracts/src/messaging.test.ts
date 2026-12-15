import { describe, expect, it } from 'vitest';
import {
  createRestrictionBodySchema,
  savedReplyBodySchema,
  sendMessageBodySchema,
} from './messaging.js';
import { reportTargetTypeSchema } from './reviews.js';

describe('messaging contracts (MS0)', () => {
  it('sendMessageBodySchema rejects empty message with no attachments', () => {
    expect(sendMessageBodySchema.safeParse({}).success).toBe(false);
    expect(sendMessageBodySchema.safeParse({ body: '' }).success).toBe(false);
    expect(sendMessageBodySchema.safeParse({ body: '   ', attachmentKeys: [] }).success).toBe(
      false,
    );
  });

  it('sendMessageBodySchema rejects 2,001-char body and >5 attachments', () => {
    expect(sendMessageBodySchema.safeParse({ body: 'a'.repeat(2001) }).success).toBe(false);
    expect(
      sendMessageBodySchema.safeParse({
        body: 'hi',
        attachmentKeys: ['k1', 'k2', 'k3', 'k4', 'k5', 'k6'],
      }).success,
    ).toBe(false);
  });

  it('sendMessageBodySchema accepts valid body-only or attachment-only messages', () => {
    expect(sendMessageBodySchema.safeParse({ body: 'a'.repeat(2000) }).success).toBe(true);
    expect(
      sendMessageBodySchema.safeParse({ attachmentKeys: ['messages/t1/file.pdf'] }).success,
    ).toBe(true);
  });

  it('savedReplyBodySchema enforces 1..500 chars (501 rejected)', () => {
    expect(savedReplyBodySchema.safeParse({ text: '' }).success).toBe(false);
    expect(savedReplyBodySchema.safeParse({ text: 'a'.repeat(501) }).success).toBe(false);
    expect(savedReplyBodySchema.safeParse({ text: 'a'.repeat(500) }).success).toBe(true);
  });

  it('createRestrictionBodySchema enforces reason >= 5 chars (4 rejected)', () => {
    const accountId = '11111111-1111-4111-8111-111111111111';
    expect(
      createRestrictionBodySchema.safeParse({
        accountId,
        duration: '7d',
        reason: 'spam',
      }).success,
    ).toBe(false);
    expect(
      createRestrictionBodySchema.safeParse({
        accountId,
        duration: '30d',
        reason: 'spams',
      }).success,
    ).toBe(true);
    expect(
      createRestrictionBodySchema.safeParse({
        accountId,
        duration: 'until_lifted',
        reason: 'Repeated contact detail sharing',
      }).success,
    ).toBe(true);
  });

  it('reportTargetTypeSchema includes message', () => {
    expect(reportTargetTypeSchema.safeParse('message').success).toBe(true);
  });
});
