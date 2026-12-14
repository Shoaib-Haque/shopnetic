import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import checkoutMessages from '../../../../messages/en/checkout.json';
import { CheckoutWallet, type CheckoutWalletProps } from './checkout-wallet';

afterEach(cleanup);

const row = (p: Partial<CheckoutWalletProps> = {}) => {
  const onSetWallet = vi.fn(async () => {});
  render(
    <NextIntlClientProvider locale="en" messages={checkoutMessages} timeZone="UTC">
      <CheckoutWallet
        wallet={{ balanceMinor: 1250, use: false, appliedMinor: 0 }}
        currency="USD"
        locale="en"
        busy={false}
        isOffline={false}
        error={null}
        onSetWallet={onSetWallet}
        {...p}
      />
    </NextIntlClientProvider>,
  );
  return {
    onSetWallet,
    toggle: screen.getByRole('switch', { name: 'Use wallet balance ($12.50)' }),
  };
};

describe('Checkout wallet row (plan/47 RT4)', () => {
  it('off: shows the balance; turning it on asks the server', () => {
    const { onSetWallet, toggle } = row();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText(/Your wallet pays/)).toBeNull();
    fireEvent.click(toggle);
    expect(onSetWallet).toHaveBeenCalledWith(true);
  });

  it('on: says what the wallet pays of this order', () => {
    const { toggle } = row({ wallet: { balanceMinor: 1250, use: true, appliedMinor: 900 } });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Your wallet pays $9.00 of this order.')).toBeTruthy();
  });

  it('busy, offline or an empty wallet: the switch is off-limits', () => {
    for (const p of [
      { busy: true },
      { isOffline: true },
      { wallet: { balanceMinor: 0, use: false, appliedMinor: 0 } },
    ]) {
      const onSetWallet = vi.fn(async () => {});
      render(
        <NextIntlClientProvider locale="en" messages={checkoutMessages} timeZone="UTC">
          <CheckoutWallet
            wallet={{ balanceMinor: 1250, use: false, appliedMinor: 0 }}
            currency="USD"
            locale="en"
            busy={false}
            isOffline={false}
            error={null}
            onSetWallet={onSetWallet}
            {...p}
          />
        </NextIntlClientProvider>,
      );
      const toggle = screen.getByRole('switch');
      expect(toggle.hasAttribute('disabled')).toBe(true);
      fireEvent.click(toggle);
      expect(onSetWallet).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it('shows the error the parent passes', () => {
    row({ error: 'You are offline. Reconnect to use your wallet.' });
    expect(screen.getByRole('alert').textContent).toBe(
      'You are offline. Reconnect to use your wallet.',
    );
  });
});
