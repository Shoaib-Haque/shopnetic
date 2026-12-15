import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const revalidateTag = vi.fn();
vi.mock('next/cache', () => ({ revalidateTag }));
const { POST } = await import('./route');

const expire = (slug: string) =>
  POST(new Request('http://localhost/x', { method: 'POST' }), {
    params: Promise.resolve({ slug }),
  });

describe('expire one product (plan/49 CM2b)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    revalidateTag.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('expires at once, and only once for pages that ask together', async () => {
    expect((await expire('tee')).status).toBe(204);
    await expire('tee');
    expect(revalidateTag.mock.calls).toEqual([['product:tee', { expire: 0 }]]);
    vi.advanceTimersByTime(1000);
    await expire('tee');
    expect(revalidateTag).toHaveBeenCalledTimes(2);
  });

  it('refuses anything that is not a slug', async () => {
    expect((await expire('../Tee')).status).toBe(422);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
