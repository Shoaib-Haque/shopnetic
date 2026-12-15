import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { SavedReplyDto, ThreadListItem } from '@shopnetic/contracts';
import commonMessages from '../../../messages/en/common.json';
import { SellerMessagesView } from './seller-messages-view';

function renderView() {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
      <SellerMessagesView locale="en" />
    </NextIntlClientProvider>,
  );
}

const thread1: ThreadListItem = {
  id: '11111111-1111-4111-8111-111111111111',
  kind: 'order',
  buyerAccountId: '22222222-2222-4222-8222-222222222222',
  sellerId: '33333333-3333-4333-8333-333333333333',
  subOrderId: '44444444-4444-4444-8444-444444444444',
  orderNumber: 'SN-261215-ABC123',
  otherPartyName: 'Sara Buyer',
  product: null,
  lastMessageAt: '2026-12-15T09:00:00.000Z',
  lastMessagePreview: 'Where is my parcel?',
  unreadCount: 1,
  buyerMuted: false,
  lockedAt: null,
  lockedReason: null,
  updatedAt: '2026-12-15T09:00:00.000Z',
};

const twentyReplies: SavedReplyDto[] = Array.from({ length: 20 }, (_, idx) => ({
  id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
  sellerId: thread1.sellerId,
  text: `Quick reply ${idx + 1}`,
  position: idx,
  createdAt: '2026-12-15T09:00:00.000Z',
  updatedAt: '2026-12-15T09:00:00.000Z',
}));

describe('SellerMessagesView (MS1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders threads and refuses a 21st saved reply', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/seller/messaging/threads')) {
          return new Response(
            JSON.stringify({ data: { items: [thread1], nextCursor: null, totalUnread: 1 } }),
            { status: 200 },
          );
        }
        if (url.includes('/api/seller/messaging/saved-replies')) {
          return new Response(JSON.stringify({ data: twentyReplies }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    renderView();
    await waitFor(() => {
      expect(screen.getByText('Sara Buyer')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Saved replies' }));
    await waitFor(() => {
      expect(screen.getByTestId('saved-replies-panel')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('Saved reply text'), {
      target: { value: '21st reply' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('at most 20');
    });
  });
});
