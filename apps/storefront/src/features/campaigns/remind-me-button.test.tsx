// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalogMessages from '../../../messages/en/catalog.json';
import { RemindMeButton } from './remind-me-button';

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

let mockSessionStatus: 'anon' | 'loading' | 'user' = 'user';
vi.mock('@/features/auth/session-store', () => ({
  useSession: () => ({ status: mockSessionStatus }),
}));

const messages = { catalog: catalogMessages.catalog };

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('RemindMeButton (CM-T35)', () => {
  beforeEach(() => {
    mockSessionStatus = 'user';
    pushMock.mockClear();
    refreshMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('loads initial state, toggles set/unset, shows aria-pressed, and blocks double clicks', async () => {
    let resolvePut: ((res: Response) => void) | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return new Promise<Response>((resolve) => {
          resolvePut = resolve;
        });
      }
      if (init?.method === 'DELETE') {
        return Promise.resolve(
          new Response(JSON.stringify({ data: { reminded: false } }), { status: 200 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: { reminded: false } }), { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>,
    );

    const btn = await screen.findByRole('button', { name: 'Remind me' });
    await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false));
    expect(btn.getAttribute('aria-pressed')).toBe('false');

    // Double click while PUT is in flight -> only 1 PUT request
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PUT')).toHaveLength(1);
    expect(btn.hasAttribute('disabled')).toBe(true);

    await act(async () => {
      resolvePut?.(new Response(JSON.stringify({ data: { reminded: true } }), { status: 200 }));
    });

    await waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('true'));
    expect(btn.textContent).toContain('Reminder set');

    // Click again to unset
    fireEvent.click(btn);
    await waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('false'));
    expect(btn.textContent).toContain('Remind me');
  });

  it('redirects guests to login with next param', async () => {
    mockSessionStatus = 'anon';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>,
    );

    const btn = screen.getByRole('button', { name: 'Remind me' });
    fireEvent.click(btn);
    expect(pushMock).toHaveBeenCalledWith(expect.stringContaining('/en/login?next='));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits while the session is not known, then never sends a signed-in buyer to sign in', async () => {
    mockSessionStatus = 'loading';
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ data: { reminded: true } }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ui = (
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>
    );
    const { rerender } = render(ui);
    const btn = screen.getByRole('button');
    expect(btn.hasAttribute('disabled')).toBe(true);
    fireEvent.click(btn);
    expect(pushMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    mockSessionStatus = 'user';
    rerender(
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>,
    );
    await waitFor(() => expect(btn.getAttribute('aria-pressed')).toBe('true'));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('refreshes the page and shows closed message on 409', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return Promise.resolve(
          new Response(JSON.stringify({ error: { code: 'CAMPAIGN_REMINDER_CLOSED' } }), {
            status: 409,
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: { reminded: false } }), { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>,
    );

    const btn = await screen.findByRole('button', { name: 'Remind me' });
    await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false));
    fireEvent.click(btn);

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('alert').textContent).toContain('no longer upcoming');
  });

  it('shows offline message when fetch rejects offline', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: { reminded: false } }), { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Wrapper>
        <RemindMeButton slug="winter-sale" locale="en" />
      </Wrapper>,
    );

    const btn = await screen.findByRole('button', { name: 'Remind me' });
    await waitFor(() => expect(btn.hasAttribute('disabled')).toBe(false));
    fireEvent.click(btn);

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("You're offline"));
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });
});
