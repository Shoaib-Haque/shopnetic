// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

const mockSocket = {
  handlers: new Map<string, () => void>(),
  emit: vi.fn(),
  disconnect: vi.fn(),
  on(event: string, fn: () => void) {
    this.handlers.set(event, fn);
  },
};

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

import { CatalogRealtimeSync } from './catalog-realtime-sync';

describe('CatalogRealtimeSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refreshMock.mockClear();
    mockSocket.handlers.clear();
    mockSocket.emit.mockClear();
    mockSocket.disconnect.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('subscribes to product room and debounces router.refresh to once per 2s', () => {
    const productId = '0193a000-0000-7000-8000-000000000004';
    const { unmount } = render(
      <CatalogRealtimeSync productId={productId} realtimeUrl="http://localhost:4001" />,
    );

    mockSocket.handlers.get('connect')?.();
    expect(mockSocket.emit).toHaveBeenCalledWith('product:subscribe', productId);

    mockSocket.handlers.get('stock.updated')?.();
    mockSocket.handlers.get('price.updated')?.();
    expect(refreshMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(refreshMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(mockSocket.emit).toHaveBeenCalledWith('product:unsubscribe', productId);
    expect(mockSocket.disconnect).toHaveBeenCalledTimes(1);
  });
});
