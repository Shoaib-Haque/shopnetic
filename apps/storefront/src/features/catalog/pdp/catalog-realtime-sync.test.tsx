// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
    refreshMock.mockClear();
    mockSocket.handlers.clear();
    mockSocket.emit.mockClear();
    mockSocket.disconnect.mockClear();
  });

  it('subscribes to product room and refreshes router on stock.updated', () => {
    const productId = '0193a000-0000-7000-8000-000000000004';
    const { unmount } = render(<CatalogRealtimeSync productId={productId} />);

    mockSocket.handlers.get('connect')?.();
    expect(mockSocket.emit).toHaveBeenCalledWith('product:subscribe', productId);

    mockSocket.handlers.get('stock.updated')?.();
    expect(refreshMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(mockSocket.emit).toHaveBeenCalledWith('product:unsubscribe', productId);
    expect(mockSocket.disconnect).toHaveBeenCalledTimes(1);
  });
});
