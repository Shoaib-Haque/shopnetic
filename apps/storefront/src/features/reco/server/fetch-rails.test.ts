import { expect, it, vi } from 'vitest';
import type { RecoRailItem } from '@shopnetic/contracts';

vi.mock('server-only', () => ({}));
vi.mock('@/config/server-env', () => ({ serverEnv: { API_BASE_URL: 'http://api.test' } }));
const { settleRails } = await import('./fetch-rails');

it('gives a quick answer at once, also when there are no rails', async () => {
  expect(await settleRails(Promise.resolve([]))).toEqual({ rails: [] });
});

it('hands back the promise of a slow answer, so the page is not held up', async () => {
  const slow = new Promise<RecoRailItem[]>(() => undefined);
  expect(await settleRails(slow, 5)).toEqual({ pending: slow });
});
