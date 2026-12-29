import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearOutboxReceipt,
  clearSearchReceipt,
  getPrismaClient,
  type PrismaClient,
} from '@shopnetic/db';
import type { DomainEventJob, SearchIndexJob } from '@shopnetic/events';
import { processDomainEventJob } from './domain-event-processor.js';
import { OutboxRelay, type OutboxJob } from './outbox-relay.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** Like BullMQ: a job whose id is still known is not added again; a done job is forgotten. */
class FakeQueue<T> {
  readonly jobs = new Map<string, OutboxJob<T>>();

  addBulk(jobs: OutboxJob<T>[]): Promise<void> {
    for (const job of jobs) {
      const id = job.opts?.jobId ?? randomUUID();
      if (!this.jobs.has(id)) this.jobs.set(id, job);
    }
    return Promise.resolve();
  }

  /** Redis lost its data. */
  empty(): void {
    this.jobs.clear();
  }
}

describe.skipIf(!runDb)('jobs lost in Redis come back once (RV-151)', () => {
  let prisma: PrismaClient;
  const made: string[] = [];
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const events = new FakeQueue<DomainEventJob>();
  const search = new FakeQueue<SearchIndexJob>();
  let relay: OutboxRelay;

  beforeAll(async () => {
    prisma = getPrismaClient();
    // Rows of other tests stay out of this relay.
    await prisma.catalogOutbox.updateMany({
      where: { publishedAt: null },
      data: { publishedAt: new Date() },
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    events.empty();
    search.empty();
    relay = new OutboxRelay(prisma, events, log, {
      searchIndexQueue: search,
      startAt: new Date(Date.now() - 60_000),
    });
  });

  afterAll(async () => {
    await prisma.catalogOutbox.deleteMany({ where: { id: { in: made } } });
    await prisma.$disconnect();
  });

  async function publish(eventType = 'product.updated'): Promise<string> {
    const id = randomUUID();
    made.push(id);
    const aggregateId = randomUUID();
    await prisma.catalogOutbox.create({
      data: { id, aggregateType: 'product', aggregateId, eventType, payload: {} },
    });
    await relay.pollOnce();
    return id;
  }

  const row = (id: string) => prisma.catalogOutbox.findUniqueOrThrow({ where: { id } });
  const age = (id: string, minutes: number) => {
    const at = new Date(Date.now() - minutes * 60_000);
    return prisma.catalogOutbox.update({
      where: { id },
      data: { publishedAt: at, queuedAt: at, searchQueuedAt: at },
    });
  };
  const eventKey = (id: string) => `catalog_${id}`;
  const searchKey = (id: string) => `search_catalog_${id}`;

  it('Redis emptied: both jobs return after the wait, and only once', async () => {
    const id = await publish();
    expect(events.jobs.has(eventKey(id))).toBe(true);
    expect((await row(id)).searchQueuedAt).not.toBeNull();
    events.empty();
    search.empty();

    await relay.resendLost();
    expect(events.jobs.has(eventKey(id))).toBe(false);

    await age(id, 31);
    await relay.resendLost();
    expect(events.jobs.has(eventKey(id))).toBe(true);
    expect(search.jobs.has(searchKey(id))).toBe(true);

    events.empty();
    search.empty();
    await relay.resendLost();
    expect(events.jobs.size + search.jobs.size).toBe(0);
  });

  it('a done job does not hide that the other one is lost', async () => {
    const id = await publish();
    await clearOutboxReceipt(prisma, 'catalog', id, 'queued_at');
    events.empty();
    search.empty();
    const at = new Date(Date.now() - 31 * 60_000);
    await prisma.catalogOutbox.update({ where: { id }, data: { searchQueuedAt: at } });

    await relay.resendLost();
    expect(events.jobs.has(eventKey(id))).toBe(false);
    expect(search.jobs.has(searchKey(id))).toBe(true);

    await clearSearchReceipt(prisma, searchKey(id));
    expect(await row(id)).toMatchObject({ queuedAt: null, searchQueuedAt: null });
  });

  it('gives up after a day and logs the rows', async () => {
    const id = await publish();
    events.empty();
    search.empty();
    await age(id, 25 * 60);
    await relay.resendLost();
    expect(events.jobs.has(eventKey(id))).toBe(false);
    expect(await row(id)).toMatchObject({ queuedAt: null, searchQueuedAt: null });
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ rows: expect.arrayContaining([`product.updated ${id}`]) }),
      expect.any(String),
    );
  });

  it('a quick job waits for the relay to save the time, then clears it', async () => {
    const id = randomUUID();
    made.push(id);
    await prisma.catalogOutbox.create({
      data: { id, aggregateType: 'x', aggregateId: 'x', eventType: 'x.y', payload: {} },
    });
    let cleared: Promise<void> | undefined;
    const quick = new OutboxRelay(
      prisma,
      {
        addBulk: async () => {
          cleared = clearOutboxReceipt(prisma, 'catalog', id, 'queued_at');
          await new Promise((r) => setTimeout(r, 200));
        },
      },
      log,
      { startAt: new Date(Date.now() - 60_000) },
    );
    await quick.pollOnce();
    await cleared;
    expect((await row(id)).publishedAt).not.toBeNull();
    expect((await row(id)).queuedAt).toBeNull();
  });

  it('an event with a plain email is cleared before the email, others after the work', async () => {
    const order: string[] = [];
    const mailQueue = { add: vi.fn(async () => void order.push('mail')) };
    const process = processDomainEventJob(
      prisma,
      log,
      mailQueue,
      {
        handles: (t) => t === 'test.mail',
        of: async () => [{ key: 'k', to: 'staff@test.local', subject: 's', text: 't' }],
      },
      undefined,
      { publish: async () => void order.push('live') },
      undefined,
      undefined,
      async () => void order.push('cleared'),
    );
    const job = (eventType: string) =>
      ({
        data: {
          id: randomUUID(),
          sourceSchema: 'orders',
          aggregateType: 'order',
          aggregateId: 'x',
          eventType,
          payload: {},
          headers: null,
          createdAt: new Date().toISOString(),
        },
      }) as Job<DomainEventJob>;
    await process(job('test.mail'));
    expect(order).toEqual(['cleared', 'mail', 'live']);
    order.length = 0;
    await process(job('test.other'));
    expect(order).toEqual(['live', 'cleared']);
  });
});
