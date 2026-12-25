import { describe, expect, it } from 'vitest';
import { render as renderPlain, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AislePrice } from './aisle-price';

const render = (ui: ReactElement) =>
  renderPlain(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      {ui}
    </NextIntlClientProvider>,
  );

describe('AislePrice (plan/54 section 1.3, SR-T9)', () => {
  it('renders whole dollars with raised superscript cents and accessible text', () => {
    render(<AislePrice amountMinor={8999} currency="USD" />);
    expect(screen.getByText('$89.99')).toBeTruthy();
    expect(screen.getByText('99').tagName).toBe('SUP');
  });

  it('renders old compare-at price when higher than current price', () => {
    render(<AislePrice amountMinor={8999} compareAtMinor={11900} currency="USD" />);
    expect(screen.getByText('$119.00')).toBeTruthy();
  });

  it('omits old price when not higher', () => {
    const { container } = render(
      <AislePrice amountMinor={8999} compareAtMinor={8999} currency="USD" />,
    );
    expect(container.querySelector('.aisle-was')).toBeNull();
  });
});
