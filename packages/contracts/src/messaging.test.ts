import { describe, expect, it } from 'vitest';
import {
  createRestrictionBodySchema,
  mergeLatestMessages,
  mergeThreadPages,
  savedReplyBodySchema,
  sendMessageBodySchema,
  type MessageView,
  type ThreadListItem,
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

describe('merging live updates with what is on screen', () => {
  const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
  const msg = (n: number): MessageView => ({
    id: uuid(n),
    threadId: uuid(900),
    senderKind: 'buyer',
    senderAccountId: null,
    body: `m${n}`,
    product: null,
    returnRef: null,
    systemKind: null,
    attachments: [],
    createdAt: '2026-12-15T00:00:00.000Z',
  });
  const ids = (list: readonly { id: string }[]) => list.map((m) => Number(m.id.slice(-12)));

  it('keeps older pages and a just-sent message', () => {
    const res = mergeLatestMessages([1, 2, 3, 4, 9].map(msg), [3, 4, 5].map(msg));
    expect(ids(res.messages)).toEqual([1, 2, 3, 4, 5, 9]);
    expect(res.keptOlder).toBe(true);
  });

  it('takes the fresh page when messages in between are unknown', () => {
    const res = mergeLatestMessages([1, 2].map(msg), [7, 8].map(msg));
    expect(ids(res.messages)).toEqual([7, 8]);
    expect(res.keptOlder).toBe(false);
  });

  it('keeps further conversation pages behind a fresh first page', () => {
    const thread = (n: number): ThreadListItem => ({
      id: uuid(n),
      kind: 'pre_sale',
      buyerAccountId: uuid(901),
      sellerId: uuid(902),
      subOrderId: null,
      orderNumber: null,
      otherPartyName: 'Shop',
      product: null,
      lastMessageAt: null,
      lastMessagePreview: null,
      unreadCount: 0,
      buyerMuted: false,
      lockedAt: null,
      lockedReason: null,
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
    const shown = Array.from({ length: 25 }, (_, i) => thread(i + 1));
    const fresh = [thread(25), ...Array.from({ length: 19 }, (_, i) => thread(i + 1))];
    const res = mergeThreadPages(shown, fresh);
    expect(ids(res.threads)).toHaveLength(25);
    expect(ids(res.threads)[0]).toBe(25);
    expect(res.keptMore).toBe(true);
    expect(mergeThreadPages(shown.slice(0, 5), [thread(1)]).threads).toHaveLength(1);
  });
});
