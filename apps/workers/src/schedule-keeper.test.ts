import { describe, expect, it, vi } from 'vitest';
import { ScheduleKeeper } from './schedule-keeper.js';

function fakeQueue(name: string) {
  const stored = new Set<string>();
  return {
    name,
    stored,
    getJobScheduler: vi.fn(async (id: string) => (stored.has(id) ? { id } : undefined)),
    upsertJobScheduler: vi.fn(async (id: string) => {
      stored.add(id);
    }),
  };
}

describe('ScheduleKeeper (RV-11, RV-145)', () => {
  it('registers at start, leaves existing ones alone, puts back what Redis lost', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const keeper = new ScheduleKeeper(log);
    const a = fakeQueue('a');
    const b = fakeQueue('b');
    keeper.keep(a, 'escrow', { every: 1000 }, { name: 'sweep' });
    keeper.keep(b, 'payout', { pattern: '0 0 * * *' });
    expect(await keeper.check()).toEqual([]);
    expect(a.upsertJobScheduler).toHaveBeenCalledTimes(1);

    a.stored.clear();
    expect(await keeper.check()).toEqual(['escrow']);
    expect(a.upsertJobScheduler).toHaveBeenLastCalledWith(
      'escrow',
      { every: 1000 },
      { name: 'sweep' },
    );
    expect(b.upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a failed registration or check is tried again, never an unhandled error', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const keeper = new ScheduleKeeper(log);
    const q = fakeQueue('q');
    q.upsertJobScheduler.mockRejectedValueOnce(new Error('redis away'));
    keeper.keep(q, 'sweep', { every: 1000 });
    q.getJobScheduler.mockRejectedValueOnce(new Error('redis away'));
    expect(await keeper.check()).toEqual([]);
    expect(await keeper.check()).toEqual(['sweep']);
    expect(log.warn).toHaveBeenCalledTimes(2);
  });
});
