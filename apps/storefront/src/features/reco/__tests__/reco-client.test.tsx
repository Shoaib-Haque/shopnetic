import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../../messages/en/common.json';
import type { SessionState } from '@/features/auth/session-store';

const session = vi.hoisted((): { state: SessionState } => ({ state: { status: 'anon' } }));
vi.mock('@/features/auth/session-store', () => ({ useSession: () => session.state }));

const { notifySaved, notifyError } = vi.hoisted(() => ({
  notifySaved: vi.fn(),
  notifyError: vi.fn(),
}));
vi.mock('@shopnetic/ui', async (importOriginal) => {
  const ui = await importOriginal<typeof import('@shopnetic/ui')>();
  return { ...ui, notify: { ...ui.notify, saved: notifySaved, error: notifyError } };
});

import { PdpViewTracker, viewSourceOf } from '../components/pdp-view-tracker';
import { SuggestionsSettings } from '../components/suggestions-settings';
import { flush, pendingEventsForTest } from '../track';
import { notePath, resetNavHistoryForTest } from '../nav-history';

const P = '0191c2b4-5a6e-7c3d-8e9f-0a1b2c3d4e5f';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<typeof fetch>();
const user: SessionState = {
  status: 'user',
  user: { id: P, email: 'buyer@test.local', emailVerified: true },
};

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
}
function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
  document.dispatchEvent(new Event('visibilitychange'));
}
const showSettings = () =>
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={commonMessages}>
      <SuggestionsSettings />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  setOnline(true);
  session.state = { status: 'anon' };
  notifySaved.mockReset();
  notifyError.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('viewSourceOf (RC-T2)', () => {
  const o = 'http://localhost:3010';
  it('reads search, category, campaign, other and direct from the referrer', () => {
    expect(viewSourceOf('', o)).toBe('direct');
    expect(viewSourceOf('https://google.com/search?q=x', o)).toBe('direct');
    expect(viewSourceOf(`${o}/en/search?q=shoes`, o)).toBe('search');
    expect(viewSourceOf(`${o}/en/c/running`, o)).toBe('category');
    expect(viewSourceOf(`${o}/en/campaigns/winter`, o)).toBe('campaign');
    expect(viewSourceOf(`${o}/en/cart`, o)).toBe('other');
  });
});

describe('PdpViewTracker (RC-P3)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
    flush();
  });

  it('counts a view after 2 seconds visible, once', () => {
    render(<PdpViewTracker productId={P} />);
    vi.advanceTimersByTime(1900);
    expect(pendingEventsForTest()).toHaveLength(0);
    vi.advanceTimersByTime(200);
    expect(pendingEventsForTest()).toEqual([
      expect.objectContaining({ type: 'pdp_view', productId: P }),
    ]);
    vi.advanceTimersByTime(5000);
    expect(pendingEventsForTest().filter((e) => e.type === 'pdp_view').length).toBeLessThanOrEqual(
      1,
    );
  });

  it('does not count time with the tab hidden, nor a page left before 2 seconds', () => {
    const { unmount } = render(<PdpViewTracker productId={P} />);
    vi.advanceTimersByTime(1500);
    act(() => setVisibility('hidden'));
    vi.advanceTimersByTime(10_000);
    expect(pendingEventsForTest()).toHaveLength(0);
    act(() => setVisibility('visible'));
    vi.advanceTimersByTime(400);
    expect(pendingEventsForTest()).toHaveLength(0);
    unmount();
    vi.advanceTimersByTime(5000);
    expect(pendingEventsForTest()).toHaveLength(0);
  });

  it('after moving inside the site, the source is the previous page, not the first referrer', () => {
    resetNavHistoryForTest();
    notePath('/en/search');
    notePath('/en/p/airpods');
    render(<PdpViewTracker productId={P} />);
    vi.advanceTimersByTime(2000);
    expect(pendingEventsForTest()).toEqual([expect.objectContaining({ source: 'search' })]);
    resetNavHistoryForTest();
  });

  it('sends the batch with sendBeacon to /api/events', () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: beacon });
    render(<PdpViewTracker productId={P} />);
    vi.advanceTimersByTime(2000 + 1000);
    expect(beacon).toHaveBeenCalledWith('/api/events', expect.any(Blob));
    expect(pendingEventsForTest()).toHaveLength(0);
  });
});

describe('SuggestionsSettings (RC-T36)', () => {
  it('a guest sees the switch for this browser and no Clear my history', async () => {
    fetchMock.mockResolvedValueOnce(json({ data: { personalised: true } }));
    showSettings();
    const sw = await screen.findByRole('switch', { name: 'Personalised suggestions' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/on this browser/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear my history' })).toBeNull();
  });

  it('turning it off saves once even on a double click and says so', async () => {
    session.state = user;
    fetchMock.mockResolvedValueOnce(json({ data: { personalised: true } }));
    let release: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (release = r)));
    showSettings();
    const sw = await screen.findByRole('switch', { name: 'Personalised suggestions' });
    fireEvent.click(sw);
    fireEvent.click(sw);
    await act(async () => release(json({ data: { personalised: false } })));
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('false'));
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    expect(notifySaved).toHaveBeenCalledWith(expect.stringContaining('off'));
  });

  it('Clear my history asks first, then clears once', async () => {
    session.state = user;
    fetchMock.mockResolvedValueOnce(json({ data: { personalised: true } }));
    fetchMock.mockResolvedValueOnce(json({ data: { views: 3, searches: 1 } }));
    showSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Clear my history' }));
    expect(await screen.findByText('Clear your history?')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Clear history' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(notifySaved).toHaveBeenCalledWith('Your history is cleared.'));
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/history/clear')),
    ).toHaveLength(1);
  });

  it('a failed clear keeps the dialog open with the message', async () => {
    session.state = user;
    fetchMock.mockResolvedValueOnce(json({ data: { personalised: true } }));
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    showSettings();
    fireEvent.click(await screen.findByRole('button', { name: 'Clear my history' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Clear history' }));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    expect(screen.getByText('Clear your history?')).toBeTruthy();
  });

  it('load error offers Try again; offline shows the offline line', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL' } }, 500));
    showSettings();
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(json({ data: { personalised: true } }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('switch', { name: 'Personalised suggestions' });

    cleanup();
    setOnline(false);
    showSettings();
    expect(
      await screen.findByText("You're offline. Check your connection and try again."),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
