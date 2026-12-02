// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';
import { PaymentMethodsView } from './payment-methods-view';

const mockRouter = {
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
};

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({
    status: 'user' as const,
    user: {
      accountId: '11111111-1111-4111-8111-111111111111',
      email: 'buyer@shopnetic.test',
      emailVerified: true,
    },
  }),
}));

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <PaymentMethodsView locale="en" />
    </NextIntlClientProvider>,
  );
}

const card1 = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  brand: 'visa',
  last4: '4242',
  expMonth: 12,
  expYear: 2030,
  expired: false,
};

const card2 = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  brand: 'mastercard',
  last4: '5555',
  expMonth: 1,
  expYear: 2022,
  expired: true,
};

describe('PaymentMethodsView', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('lists cards, removes via dialog with spinner, and updates local state without reload', async () => {
    let deleteResolve: ((res: Response) => void) | null = null;
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u === '/api/account/cards' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ data: { cards: [card1, card2], limit: 5 } }), {
          status: 200,
        });
      }
      if (u.endsWith(card1.id) && init?.method === 'DELETE') {
        return new Promise<Response>((resolve) => {
          deleteResolve = resolve;
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('VISA •••• 4242')).toBeTruthy();
      expect(screen.getByText('MASTERCARD •••• 5555')).toBeTruthy();
      expect(screen.getByText('Expired')).toBeTruthy();
    });

    const removeBtns = screen.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(removeBtns[0]!);

    await waitFor(() => {
      expect(screen.getByText('Remove saved card?')).toBeTruthy();
    });

    const confirmBtn = screen.getByRole('button', { name: 'Remove card' });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText('Removing...')).toBeTruthy();
    });

    deleteResolve!(
      new Response(JSON.stringify({ data: { deleted: true, id: card1.id } }), { status: 200 }),
    );

    await waitFor(() => {
      expect(screen.queryByText('VISA •••• 4242')).toBeNull();
    });
    expect(screen.getByText('MASTERCARD •••• 5555')).toBeTruthy();
    // Only 1 GET (initial) + 1 DELETE; no full-list reload!
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps row and shows error copy when DELETE fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u === '/api/account/cards' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify({ data: { cards: [card1], limit: 5 } }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ error: { code: 'PAYMENT_PROVIDER_ERROR' } }), {
          status: 502,
        });
      }),
    );

    renderPage();

    await waitFor(() => {
      expect(screen.getByText('VISA •••• 4242')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Remove card' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove card' }));

    await waitFor(() => {
      expect(screen.getByText('Could not remove this card. Please try again.')).toBeTruthy();
    });
    expect(screen.getByText('VISA •••• 4242')).toBeTruthy();
  });
});
