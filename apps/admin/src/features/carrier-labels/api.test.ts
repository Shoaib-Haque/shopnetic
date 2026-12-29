import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '@/features/admin-api/client';
import { listOneLabel } from './api';

vi.mock('@/features/admin-api/client', async (original) => ({
  ...(await original<typeof import('@/features/admin-api/client')>()),
  adminApi: vi.fn(),
}));

const id = '0b1a0000-0000-7000-8000-0000000000ff';

describe('one label after a write (RV-40)', () => {
  beforeEach(() => {
    vi.mocked(adminApi).mockResolvedValue({
      items: [],
      nextCursor: null,
      attentionCount: 3,
      owedMinor: 40,
    });
  });

  it('asks for one row, starting right above the id, with the filters of the screen', async () => {
    expect(await listOneLabel(id, { status: 'bought' })).toEqual({
      row: null,
      attentionCount: 3,
      owedMinor: 40,
    });
    expect(vi.mocked(adminApi).mock.calls[0]?.[0]).toBe(
      '/shipping/labels?limit=1&status=bought&cursor=0b1a0000-0000-7000-8000-000000000100',
    );
  });
});
