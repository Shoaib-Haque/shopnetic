import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render as renderPlain, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleSizeGuide } from './aisle-size-guide';

afterEach(cleanup);

const render = (ui: ReactElement) =>
  renderPlain(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      {ui}
    </NextIntlClientProvider>,
  );

describe('AisleSizeGuide (plan/54 SR-D16, B12)', () => {
  it('renders nothing for non-apparel/non-shoe categories', () => {
    const { container } = render(<AisleSizeGuide categoryKind={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('opens apparel guide and toggles between inches and centimetres', () => {
    render(<AisleSizeGuide categoryKind="apparel" />);
    fireEvent.click(screen.getByRole('button', { name: /size guide/i }));
    expect(screen.getByRole('dialog', { name: /size guide/i })).toBeTruthy();
    expect(screen.getByText(/chest \(in\)/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /centimetres/i }));
    expect(screen.getByText(/chest \(cm\)/i)).toBeTruthy();
  });

  it('opens shoe guide with US/UK/EU/cm columns', () => {
    render(<AisleSizeGuide categoryKind="shoes" />);
    fireEvent.click(screen.getByRole('button', { name: /size guide/i }));
    expect(screen.getByText('EU')).toBeTruthy();
    expect(screen.getByText('42.5')).toBeTruthy();
  });
});
