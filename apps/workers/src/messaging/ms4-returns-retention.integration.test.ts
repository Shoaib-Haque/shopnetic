import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type Prisma } from '@shopnetic/db';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { addKeepMonths, runMessagingRetention, sweepUnsentMessageFiles } from './retention.js';
import { appendMessagingReturnLine } from './returns-hook.js';

/** Retention deletes for good: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const DAY = 86_400_000;

describe('addKeepMonths', () => {
  it('adds 6 months and stays in the right month', () => {
    expect(addKeepMonths(new Date('2026-01-15T10:00:00Z')).toISOString()).toBe(
      '2026-07-15T10:00:00.000Z',
    );
    expect(addKeepMonths(new Date('2026-08-31T10:00:00Z')).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
  });
});

describe.skipIf(!scratch)('Messaging MS4 workers (integration, plan/48)', () => {
  const prisma = getPrismaClient();

  async function parcel(opts: {
    buyerId: string;
    sellerId: string;
    status?: 'delivered' | 'confirmed';
    deliveredAt?: Date;
    replacementOfReturnId?: string;
  }) {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT4-${randomUUID().slice(0, 14)}`,
        accountId: opts.buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: opts.sellerId,
            sellerNameSnapshot: 'Shop',
            status: opts.status ?? 'delivered',
            deliveredAt: opts.deliveredAt ?? null,
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            replacementOfReturnId: opts.replacementOfReturnId ?? null,
          },
        },
      },
      include: { subOrders: true },
    });
    return order.subOrders[0]!;
  }

  async function people() {
    const [buyer, owner] = await Promise.all(
      ['b', 's'].map((k) =>
        prisma.account.create({
          data: { email: `itest-ms4-${k}-${randomUUID()}@test.local`, plane: 'marketplace' },
        }),
      ),
    );
    const seller = await prisma.seller.create({
      data: { accountId: owner!.id, legalName: 'itest', country: 'US', status: 'approved' },
    });
    return { buyerId: buyer!.id, sellerId: seller.id, sellerAccountId: owner!.id };
  }

  const makeReturn = (
    sub: { id: string; orderId: string; sellerId: string },
    buyerId: string,
    over: Partial<Prisma.ReturnRequestUncheckedCreateInput> = {},
  ) =>
    prisma.returnRequest.create({
      data: {
        returnNumber: `RT-${randomUUID().slice(0, 12)}`,
        orderId: sub.orderId,
        subOrderId: sub.id,
        buyerAccountId: buyerId,
        sellerId: sub.sellerId,
        resolution: 'replace',
        reasonKind: 'seller_fault',
        ...over,
      },
    });

  describe('returns hook (MS-T17)', () => {
    const event = (eventType: string, payload: Record<string, unknown>): DomainEventJob => ({
      id: randomUUID(),
      sourceSchema: 'orders',
      aggregateType: 'return_request',
      aggregateId: randomUUID(),
      eventType,
      payload,
      createdAt: new Date().toISOString(),
    });

    it('each event adds one line to the original parcel thread; a replay adds nothing', async () => {
      const p = await people();
      const original = await parcel(p);
      const first = await makeReturn(original, p.buyerId, { status: 'replacement_sent' });
      const replacement = await parcel({ ...p, replacementOfReturnId: first.id });
      // The return is on the replacement parcel; the thread belongs to the original one.
      const ret = await makeReturn(replacement, p.buyerId);
      const id = { returnId: ret.id };

      const cases: Array<[string, Record<string, unknown>, string]> = [
        [DomainEvent.RETURN_REQUESTED, id, 'return_requested'],
        [DomainEvent.RETURN_CANCELLED, id, 'return_cancelled'],
        [DomainEvent.RETURN_INSPECTED, { ...id, outcome: 'accepted' }, 'return_inspected_accepted'],
        [
          DomainEvent.RETURN_INSPECTED,
          { ...id, outcome: 'partly_rejected' },
          'return_inspected_partial',
        ],
        [DomainEvent.RETURN_INSPECTED, { ...id, outcome: 'rejected' }, 'return_inspected_rejected'],
        [DomainEvent.RETURN_REPLACEMENT_SENT, id, 'return_replacement_sent'],
        [
          DomainEvent.RETURN_REPLACEMENT_SENT,
          { ...id, unavailable: true },
          'return_replacement_unavailable',
        ],
        [
          DomainEvent.RETURN_REPLACEMENT_SENT,
          { ...id, failed: true, failReason: 'cancelled' },
          'return_replacement_failed',
        ],
        [DomainEvent.RETURN_ESCALATED, id, 'return_escalated'],
        [
          DomainEvent.RETURN_ESCALATION_DECIDED,
          { ...id, decision: 'refund' },
          'return_decided_refund',
        ],
        [
          DomainEvent.RETURN_ESCALATION_DECIDED,
          { ...id, decision: 'uphold' },
          'return_decided_uphold',
        ],
        [DomainEvent.RETURN_SENDING_BACK, id, 'return_sending_back'],
        [DomainEvent.RETURN_SENT_BACK, id, 'return_sent_back'],
        [DomainEvent.PAYMENT_REFUNDED, { ...id, amountMinor: 1000 }, 'return_refunded'],
      ];
      const bellsBefore = await prisma.outbox.count({
        where: { eventType: DomainEvent.MESSAGING_MESSAGE_SENT },
      });
      const jobs = cases.map(([type, payload]) => event(type, payload));
      for (const job of jobs) {
        expect(await appendMessagingReturnLine(prisma, job)).toEqual({ added: true });
      }
      for (const job of jobs) {
        expect(await appendMessagingReturnLine(prisma, job)).toEqual({ added: false });
      }

      const threads = await prisma.messageThread.findMany({
        where: { subOrderId: { in: [original.id, replacement.id] } },
        include: { messages: { orderBy: { id: 'asc' } } },
      });
      expect(threads).toHaveLength(1);
      expect(threads[0]).toMatchObject({ subOrderId: original.id, buyerAccountId: p.buyerId });
      expect(threads[0]!.messages.map((m) => m.systemKind)).toEqual(cases.map(([, , k]) => k));
      for (const m of threads[0]!.messages) {
        expect(m).toMatchObject({ senderKind: 'system', body: null, returnId: ret.id });
      }
      expect(
        await prisma.outbox.count({ where: { eventType: DomainEvent.MESSAGING_MESSAGE_SENT } }),
      ).toBe(bellsBefore);
    });

    it('the same event twice at once adds one line', async () => {
      const p = await people();
      const ret = await makeReturn(await parcel(p), p.buyerId);
      const job = event(DomainEvent.RETURN_REQUESTED, { returnId: ret.id });
      const results = await Promise.all([
        appendMessagingReturnLine(prisma, job),
        appendMessagingReturnLine(prisma, job),
      ]);
      expect(results.filter((r) => r.added)).toHaveLength(1);
      expect(await prisma.message.count({ where: { returnId: ret.id } })).toBe(1);
    });

    it('a refund that is not for a return adds nothing', async () => {
      const p = await people();
      const sub = await parcel(p);
      const job = event(DomainEvent.PAYMENT_REFUNDED, { subOrderId: sub.id, amountMinor: 500 });
      expect(await appendMessagingReturnLine(prisma, job)).toEqual({ added: false });
      expect(await prisma.messageThread.count({ where: { subOrderId: sub.id } })).toBe(0);
    });
  });

  describe('retention (MS-P2, MS-T15)', () => {
    const now = new Date('2030-07-16T03:30:00Z');
    /** 6 months and 1 day before `now`. */
    const old = new Date('2030-01-15T03:30:00Z');

    async function oldThread(opts: { at?: Date; deliveredAt?: Date; order?: boolean } = {}) {
      const p = await people();
      const at = opts.at ?? old;
      const sub = opts.order
        ? await parcel({
            ...p,
            deliveredAt: opts.deliveredAt ?? new Date(old.getTime() - 60 * DAY),
          })
        : null;
      const thread = await prisma.messageThread.create({
        data: {
          kind: sub ? 'order' : 'pre_sale',
          buyerAccountId: p.buyerId,
          sellerId: p.sellerId,
          subOrderId: sub?.id ?? null,
          createdAt: at,
          lastMessageAt: at,
        },
      });
      const storageKey = `messages/${thread.id}/f.png`;
      const message = await prisma.message.create({
        data: {
          threadId: thread.id,
          senderKind: 'buyer',
          senderAccountId: p.buyerId,
          body: 'old',
          createdAt: at,
          attachments: {
            create: { storageKey, mime: 'image/png', bytes: 1, originalName: 'f.png' },
          },
        },
      });
      return { ...p, thread, sub, message, storageKey };
    }
    const alive = async (threadId: string) =>
      (await prisma.messageThread.count({ where: { id: threadId } })) === 1;
    const run = (deleteFile = vi.fn().mockResolvedValue(true)) =>
      runMessagingRetention(prisma, { deleteFile }, { returnWindowDays: 14, now });

    it('deletes files that were uploaded but never sent, after a day', async () => {
      const sent = await oldThread();
      const file = (key: string, age: number) => ({
        key,
        lastModified: new Date(now.getTime() - age),
      });
      const deleteFile = vi.fn().mockResolvedValue(true);
      const result = await sweepUnsentMessageFiles(
        prisma,
        {
          listInternalFiles: async () => [
            file(sent.storageKey, 2 * DAY),
            file('messages/x/unsent.png', 2 * DAY),
            file('messages/x/just-now.png', 60_000),
            file('kyc/x/passport.pdf', 90 * DAY),
          ],
          deleteFile,
        },
        now,
      );
      expect(result).toEqual({ unsentFilesDeleted: 1 });
      expect(deleteFile.mock.calls).toEqual([['messages/x/unsent.png']]);
    });

    it('deletes a thread 6 months and 1 day after the last message, files first', async () => {
      const t = await oldThread({ order: true });
      const recent = await oldThread({ at: new Date(old.getTime() + 2 * DAY) });
      await prisma.messagingBlockedAttempt.create({
        data: { accountId: t.buyerId, threadId: t.thread.id, reason: 'contact_detail' },
      });
      await prisma.messagingReplyStat.create({
        data: { threadId: t.thread.id, buyerMessageAt: old },
      });
      const deleteFile = vi.fn(async (key: string) => {
        // The row must still be there when its file goes.
        expect(
          await prisma.messageAttachment.count({ where: { storageKey: key } }),
        ).toBeGreaterThan(0);
        return true;
      });
      const summary = await run(deleteFile);
      expect(summary.failed).toBe(0);
      expect(deleteFile).toHaveBeenCalledWith(t.storageKey);
      expect(deleteFile).not.toHaveBeenCalledWith(recent.storageKey);
      expect(await alive(t.thread.id)).toBe(false);
      expect(await prisma.message.count({ where: { id: t.message.id } })).toBe(0);
      expect(await alive(recent.thread.id)).toBe(true);
    });

    it('an open return keeps it, also a rejected one; a closed one starts the 6 months', async () => {
      const t = await oldThread({ order: true });
      const ret = await makeReturn(t.sub!, t.buyerId, { status: 'requested', updatedAt: old });
      await run();
      expect(await alive(t.thread.id)).toBe(true);

      const set = (status: 'rejected' | 'closed', updatedAt: Date) =>
        prisma.returnRequest.update({ where: { id: ret.id }, data: { status, updatedAt } });
      await set('rejected', old);
      await run();
      expect(await alive(t.thread.id)).toBe(true);

      const closedAt = new Date(old.getTime() + 30 * DAY);
      await set('closed', closedAt);
      expect((await run()).keptRecent).toBeGreaterThan(0);
      const kept = await prisma.messageThread.findUniqueOrThrow({ where: { id: t.thread.id } });
      expect(kept.keepUntil).toEqual(addKeepMonths(closedAt));

      await set('closed', old);
      await run();
      expect(await alive(t.thread.id)).toBe(false);
    });

    it('an open return on the replacement parcel keeps the original thread', async () => {
      const t = await oldThread({ order: true });
      const first = await makeReturn(t.sub!, t.buyerId, {
        status: 'replacement_sent',
        updatedAt: old,
      });
      const replacement = await parcel({
        buyerId: t.buyerId,
        sellerId: t.sellerId,
        deliveredAt: new Date(old.getTime() - 20 * DAY),
        replacementOfReturnId: first.id,
      });
      const second = await makeReturn(replacement, t.buyerId, { updatedAt: old });
      await run();
      expect(await alive(t.thread.id)).toBe(true);
      await prisma.returnRequest.update({
        where: { id: second.id },
        data: { status: 'cancelled', updatedAt: old },
      });
      await run();
      expect(await alive(t.thread.id)).toBe(false);
    });

    it('a return window that is not over, or ended less than 6 months ago, keeps it', async () => {
      const open = await oldThread({ order: true, deliveredAt: new Date(now.getTime() - 5 * DAY) });
      const ended = await oldThread({ order: true, deliveredAt: old });
      const summary = await run();
      expect(await alive(open.thread.id)).toBe(true);
      expect(await alive(ended.thread.id)).toBe(true);
      expect(summary.keptOpen).toBeGreaterThan(0);
    });

    it('an open report or dispute keeps it', async () => {
      const reported = await oldThread();
      const disputed = await oldThread({ order: true });
      const report = await prisma.misinformationReport.create({
        data: {
          reporterAccountId: reported.sellerAccountId,
          targetType: 'message',
          targetId: reported.message.id,
          reasonCategory: 'offensive',
          updatedAt: old,
        },
      });
      await prisma.disputeCase.create({
        data: {
          caseNumber: `IT-${randomUUID().slice(0, 12)}`,
          orderId: disputed.sub!.orderId,
          subOrderId: disputed.sub!.id,
          buyerAccountId: disputed.buyerId,
          sellerId: disputed.sellerId,
          claimReason: 'damaged',
          disputedAmountMinor: 1000n,
          sellerDeadlineAt: old,
          updatedAt: old,
        },
      });
      await run();
      expect(await alive(reported.thread.id)).toBe(true);
      expect(await alive(disputed.thread.id)).toBe(true);
      await prisma.misinformationReport.update({
        where: { id: report.id },
        data: { status: 'dismissed', updatedAt: old },
      });
      await run();
      expect(await alive(reported.thread.id)).toBe(false);
    });

    it('a file that cannot be deleted keeps the rows for the next run', async () => {
      const t = await oldThread();
      for (const bad of [
        vi.fn().mockRejectedValue(new Error('storage down')),
        vi.fn().mockResolvedValue(false),
      ]) {
        expect((await run(bad)).fileDeleteFailed).toBeGreaterThan(0);
        expect(await prisma.messageAttachment.count({ where: { storageKey: t.storageKey } })).toBe(
          1,
        );
      }
      await run();
      expect(await alive(t.thread.id)).toBe(false);
    });
  });
});
