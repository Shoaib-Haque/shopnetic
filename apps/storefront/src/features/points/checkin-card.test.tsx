import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import commonMessages from '../../../messages/en/common.json';
import { CheckinCard } from './checkin-card';

const STATE = { checkedInToday: false, streakDay: 0, nextPoints: 5, today: '2026-12-01' };

function renderCard() {
  const onCheckedIn = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={commonMessages}>
      <CheckinCard state={STATE} onCheckedIn={onCheckedIn} />
    </NextIntlClientProvider>,
  );
  return onCheckedIn;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CheckinCard errors', () => {
  it('a blocked account sees why it cannot check in (plan/43 BM-D7)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                type: 'https://errors.shopnetic.com/buyer-blocked',
                title: 'Forbidden',
                status: 403,
                code: 'BUYER_BLOCKED',
                requestId: 'req_1',
              },
            }),
            { status: 403 },
          ),
      ),
    );
    const onCheckedIn = renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      commonMessages.common.points.checkin.errors.buyerBlocked,
    );
    expect(onCheckedIn).not.toHaveBeenCalled();
  });

  it('a 500 still shows the server message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('{}', { status: 500 })),
    );
    renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Check in' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      commonMessages.common.points.checkin.errors.server,
    );
  });
});
