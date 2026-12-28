import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render as renderPlain, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import type { PublicSizeChart } from '@shopnetic/contracts';
import catalogMessages from '../../../../messages/en/catalog.json';
import { AisleSizeGuide, mainFit } from './aisle-size-guide';

afterEach(cleanup);

const render = (ui: ReactElement) =>
  renderPlain(
    <NextIntlClientProvider locale="en" messages={catalogMessages}>
      {ui}
    </NextIntlClientProvider>,
  );
const chart = (n: number, patch: Partial<PublicSizeChart> = {}): PublicSizeChart => ({
  id: `01a22c12-0000-7000-8000-00000000000${n}`,
  brandName: null,
  title: { en: 'Tops' },
  unit: 'in',
  table: {
    columns: [
      { label: { en: 'Size' }, isMeasure: false },
      { label: { en: 'Chest' }, isMeasure: true },
      { label: { en: 'EU' }, isMeasure: false },
    ],
    rows: [
      ['S', '33-35', '46'],
      ['M', '', '48'],
    ],
  },
  ...patch,
});
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Size guide' }));

describe('AisleSizeGuide (plan/54 SR-T22, B12)', () => {
  it('shows nothing without a size table', () => {
    const { container } = render(<AisleSizeGuide charts={[]} fit={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('puts the brand’s table first and switches measurements only', () => {
    render(
      <AisleSizeGuide
        charts={[chart(1, { brandName: 'Acme', title: { en: 'Acme tops' } }), chart(2)]}
        fit={null}
      />,
    );
    open();
    const [first, second] = screen.getAllByRole('table');
    if (!first || !second) throw new Error('two tables expected');
    expect(within(first).getByText('Acme sizes')).not.toBeNull();
    expect(within(second).getByText('33–35')).not.toBeNull();
    expect(within(second).getByText('–')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Centimetres' }));
    expect(within(second).getByText('84–89')).not.toBeNull();
    expect(within(second).getByRole('columnheader', { name: 'Chest (cm)' })).not.toBeNull();
    expect(within(second).getByText('46')).not.toBeNull();
  });

  it('offers no unit switch when nothing is measured', () => {
    const plain = chart(1, {
      table: {
        columns: [
          { label: { en: 'US' }, isMeasure: false },
          { label: { en: 'EU' }, isMeasure: false },
        ],
        rows: [['7', '40']],
      },
    });
    render(<AisleSizeGuide charts={[plain]} fit={null} />);
    open();
    expect(screen.queryByRole('group', { name: 'Units' })).toBeNull();
  });

  it('says how most buyers found the fit', () => {
    const { container } = render(
      <AisleSizeGuide charts={[chart(1)]} fit={{ runsSmall: 4, trueToSize: 2, runsLarge: 0 }} />,
    );
    expect(container.textContent).toContain('Runs small (4 of 6 buyers)');
    expect(mainFit({ runsSmall: 3, trueToSize: 3, runsLarge: 0 }).vote).toBe('true_to_size');
  });
});
