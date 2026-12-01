import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { CheckoutPointsView } from '@shopnetic/contracts';
import checkoutMessages from '../../../messages/en/checkout.json';
import commonMessages from '../../../messages/en/common.json';
import { CheckoutPoints } from './components/checkout-points';

const messages = { ...commonMessages, ...checkoutMessages };

const base: CheckoutPointsView = {
  balance: 1500,
  requested: 0,
  applied: 0,
  maxUsable: 1000,
  minBalance: 500,
  step: 100,
  expiring: null,
};

function renderPoints(points: Partial<CheckoutPointsView> = {}, onSetPoints = vi.fn()) {
  onSetPoints.mockResolvedValue(true);
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CheckoutPoints
        points={{ ...base, ...points }}
        currency="USD"
        locale="en"
        busy={false}
        isOffline={false}
        error={null}
        onSetPoints={onSetPoints}
      />
    </NextIntlClientProvider>,
  );
  return onSetPoints;
}

describe('CheckoutPoints (plan/34 LP4)', () => {
  afterEach(() => cleanup());

  it('pre-fills the most usable points and sends them', async () => {
    const onSet = renderPoints();
    expect(screen.getByText('You have 1,500 points ($15.00)')).toBeTruthy();
    expect((screen.getByLabelText('Points to use') as HTMLInputElement).value).toBe('1000');
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    await waitFor(() => expect(onSet).toHaveBeenCalledWith(1000));
  });

  it('checks the step and the limit before sending', () => {
    const onSet = renderPoints();
    const input = screen.getByLabelText('Points to use');
    fireEvent.change(input, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByRole('alert').textContent).toContain('Use steps of 100 points.');
    fireEvent.change(input, { target: { value: '1100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use' }));
    expect(screen.getByRole('alert').textContent).toContain('You can use up to 1,000 points');
    expect(onSet).not.toHaveBeenCalled();
  });

  it('shows the applied chip and removes points with 0', async () => {
    const onSet = renderPoints({ requested: 1000, applied: 600 });
    expect(screen.getByText('600 points −$6.00')).toBeTruthy();
    expect(screen.getByText('Lowered to 600 points to fit this order.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop using points' }));
    await waitFor(() => expect(onSet).toHaveBeenCalledWith(0));
  });

  it('explains the 500 minimum', () => {
    renderPoints({ balance: 300, maxUsable: 0 });
    expect(screen.getByText('You can use points from 500 points.')).toBeTruthy();
    expect(screen.queryByLabelText('Points to use')).toBeNull();
  });

  it('warns about points that expire soon (EX2)', () => {
    renderPoints({ expiring: { points: 300, expiresAt: '2026-12-20T10:00:00.000Z' } });
    expect(screen.getByText('300 points expire on Dec 20, 2026.')).toBeTruthy();
  });
});
