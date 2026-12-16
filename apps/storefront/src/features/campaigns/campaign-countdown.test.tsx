// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalogMessages from '../../../messages/en/catalog.json';
import { CampaignCountdown } from './campaign-countdown';

const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

const messages = { catalog: catalogMessages.catalog };

function Wrapper({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}

describe('CampaignCountdown (CM-T32)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refreshMock.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('always shows live countdown for flash sales, and only in last 24h for events', () => {
    const baseNow = Date.parse('2026-12-12T10:00:00.000Z');
    vi.setSystemTime(baseNow);

    // 30 hours away: flash shows "1d 06:00:00", event shows end date
    const target30h = new Date(baseNow + 30 * 3600_000).toISOString();
    const { container: flashBox, unmount: unmountFlash } = render(
      <Wrapper>
        <CampaignCountdown targetAt={target30h} type="flash" locale="en" />
      </Wrapper>,
    );
    expect(flashBox.textContent).toContain('1d 06:00:00');
    unmountFlash();

    const { container: eventBox, unmount: unmountEvent } = render(
      <Wrapper>
        <CampaignCountdown targetAt={target30h} type="event" locale="en" />
      </Wrapper>,
    );
    expect(eventBox.textContent).toContain('Ends Dec 13, 2026');
    expect(eventBox.textContent).not.toContain('06:00:00');
    unmountEvent();

    // 2 hours 14 minutes 10 seconds away: event shows "Ends in 02:14:10"
    const target2h = new Date(baseNow + (2 * 3600 + 14 * 60 + 10) * 1000).toISOString();
    const { container: eventSoon } = render(
      <Wrapper>
        <CampaignCountdown targetAt={target2h} type="event" locale="en" />
      </Wrapper>,
    );
    expect(eventSoon.textContent).toContain('Ends in 02:14:10');
  });

  it('reaches 0 once, shows Ended, calls router.refresh once, and clears timers on unmount', () => {
    const baseNow = Date.parse('2026-12-12T10:00:00.000Z');
    vi.setSystemTime(baseNow);
    const target2s = new Date(baseNow + 2000).toISOString();
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const { container, unmount } = render(
      <Wrapper>
        <CampaignCountdown targetAt={target2s} type="flash" refreshOnZero locale="en" />
      </Wrapper>,
    );

    expect(container.textContent).toContain('00:00:02');

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.textContent).toContain('Ended');

    // Wait past the 0–5s random jitter window; refresh should fire exactly once.
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    // Product page: no second refresh, also not after the 30s of the landing page (CM-T36).
    act(() => {
      vi.advanceTimersByTime(200_000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();
  });

  it('retries refresh every 30s up to 5 times after reaching 0 and stops when targetAt changes (CM-T36)', () => {
    const baseNow = Date.parse('2026-12-12T10:00:00.000Z');
    vi.setSystemTime(baseNow);
    const startsAt = new Date(baseNow + 1000).toISOString();

    const { rerender, unmount } = render(
      <Wrapper>
        <CampaignCountdown
          targetAt={startsAt}
          type="event"
          mode="starts"
          refreshOnZero
          retryRefresh
          locale="en"
        />
      </Wrapper>,
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    // 5 retries at 30s intervals = 6 total calls, then stops.
    for (let i = 1; i <= 5; i += 1) {
      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(refreshMock).toHaveBeenCalledTimes(1 + i);
    }

    // Further 30s ticks must NOT refresh again.
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(6);

    // If status changes mid-retry (new endsAt target), the old retry interval stops.
    refreshMock.mockClear();
    const startsAt2 = new Date(Date.now() + 1000).toISOString();
    const endsAt = new Date(Date.now() + 3600_000).toISOString();
    rerender(
      <Wrapper>
        <CampaignCountdown
          targetAt={startsAt2}
          type="event"
          mode="starts"
          refreshOnZero
          retryRefresh
          locale="en"
        />
      </Wrapper>,
    );
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    rerender(
      <Wrapper>
        <CampaignCountdown
          targetAt={endsAt}
          type="event"
          mode="ends"
          refreshOnZero
          retryRefresh
          locale="en"
        />
      </Wrapper>,
    );
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(refreshMock).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('hydrates from SSR markup with zero console hydration warnings', () => {
    const baseNow = Date.parse('2026-12-12T10:00:00.000Z');
    vi.setSystemTime(baseNow);
    const target = new Date(baseNow + 3600_000).toISOString();
    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {});

    const html = renderToString(
      <Wrapper>
        <CampaignCountdown targetAt={target} type="flash" locale="en" />
      </Wrapper>,
    );
    expect(html).toContain('Ends Dec 12, 2026');

    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);

    let root: ReturnType<typeof hydrateRoot>;
    act(() => {
      root = hydrateRoot(
        host,
        <Wrapper>
          <CampaignCountdown targetAt={target} type="flash" locale="en" />
        </Wrapper>,
      );
    });

    expect(consoleErr).not.toHaveBeenCalled();
    act(() => {
      root!.unmount();
    });
    host.remove();
  });
});
