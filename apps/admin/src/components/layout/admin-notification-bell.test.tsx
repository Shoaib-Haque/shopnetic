// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import adminMessages from '../../../messages/en/admin.json';

const mockSocket = {
  connected: true,
  handlers: new Map<string, (data?: unknown) => void>(),
  emit: vi.fn(),
  disconnect: vi.fn(),
  on(event: string, fn: (data?: unknown) => void) {
    this.handlers.set(event, fn);
  },
};

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

import { AdminNotificationBell } from './admin-notification-bell';

describe('AdminNotificationBell', () => {
  beforeEach(() => {
    cleanup();
    mockSocket.handlers.clear();
    mockSocket.emit.mockClear();
    mockSocket.disconnect.mockClear();
    vi.restoreAllMocks();
  });

  it('connects to /admin, increments badge on live event, and opens popover', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            ticket: 'realtime-ticket',
            expiresIn: 60,
            renewWithin: 300,
            realtimeUrl: 'http://localhost:4001',
          },
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={adminMessages}>
        <AdminNotificationBell />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(mockSocket.handlers.has('dispute.updated')).toBe(true);
    });
    // A POSTed ticket, never a GET for the access token.
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/staff-auth/socket-token',
      expect.objectContaining({ method: 'POST' }),
    );

    mockSocket.handlers.get('dispute.updated')?.({ caseNumber: 'DISP-2026-UNIT1' });

    await waitFor(() => {
      expect(screen.getByText('1')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    await waitFor(() => {
      expect(screen.getByText('Dispute queue updated')).toBeTruthy();
      expect(screen.getByText('DISP-2026-UNIT1')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => {
      expect(screen.getByText('No live alerts yet.')).toBeTruthy();
    });
  });

  it('shows a report alert with its target type, not the label twice', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            ticket: 'realtime-ticket',
            expiresIn: 60,
            renewWithin: 300,
            realtimeUrl: 'http://localhost:4001',
          },
        }),
        { status: 200 },
      ),
    );

    render(
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={adminMessages}>
        <AdminNotificationBell />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(mockSocket.handlers.has('report.new')).toBe(true);
    });
    mockSocket.handlers.get('report.new')?.({ reportId: 'r1', targetType: 'product' });
    mockSocket.handlers.get('report.new')?.({ reportId: 'r2' });

    fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    await waitFor(() => {
      expect(screen.getAllByText('New fraud report')).toHaveLength(2);
      expect(screen.getByText('Product report')).toBeTruthy();
    });
  });
});
