import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleClock } from './aisle-clock';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const NOW = Date.parse('2026-12-28T10:00:00.000Z');
const show = (targetAt: string, retryRefresh = false) =>
  render(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      <AisleClock targetAt={targetAt} retryRefresh={retryRefresh} />
    </NextIntlClientProvider>,
  );

describe('AisleClock (plan/54 L9)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    refresh.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('counts down, says "Ended" at zero and refreshes the page once', () => {
    const { container } = show('2026-12-28T10:00:03.000Z');
    expect(container.textContent).toContain('03');
    act(() => vi.advanceTimersByTime(3_000));
    expect(screen.getByText('Ended')).toBeTruthy();
    act(() => vi.advanceTimersByTime(5_000));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('asks again on the campaign page, at most five times', () => {
    show('2026-12-28T10:00:00.000Z', true);
    act(() => vi.advanceTimersByTime(5_000));
    act(() => vi.advanceTimersByTime(400_000));
    expect(refresh).toHaveBeenCalledTimes(6);
  });
});
