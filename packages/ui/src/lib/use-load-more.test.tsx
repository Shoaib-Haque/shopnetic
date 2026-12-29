// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useLoadMore, type NextPage } from './use-load-more';

describe('useLoadMore', () => {
  it('loads page after page until there is no cursor, one request for two clicks', async () => {
    const append = vi.fn();
    const fetchPage = vi
      .fn<(cursor: string) => Promise<NextPage>>()
      .mockResolvedValueOnce({ nextCursor: 'b', append })
      .mockResolvedValueOnce({ nextCursor: null, append });
    const { result } = renderHook(() => useLoadMore(fetchPage, vi.fn()));
    expect(result.current.hasMore).toBe(false);
    act(() => result.current.setCursor('a'));

    await act(() => result.current.more());
    await act(() => result.current.more());
    await act(() => result.current.more());
    expect(fetchPage.mock.calls).toEqual([['a'], ['b']]);
    expect(append).toHaveBeenCalledTimes(2);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the cursor after an error, and drops a page of an earlier list', async () => {
    const onError = vi.fn();
    const append = vi.fn();
    let answer: (page: NextPage) => void = () => undefined;
    const fetchPage = vi
      .fn<(cursor: string) => Promise<NextPage>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useLoadMore(fetchPage, onError));
    act(() => result.current.setCursor('a'));
    await act(() => result.current.more());
    expect(onError).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ hasMore: true, loading: false });

    let late: Promise<void> = Promise.resolve();
    act(() => void (late = result.current.more()));
    act(() => void result.current.begin());
    await act(async () => {
      answer({ nextCursor: 'z', append });
      await late;
    });
    expect(append).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ hasMore: false, loading: false });
  });
});
