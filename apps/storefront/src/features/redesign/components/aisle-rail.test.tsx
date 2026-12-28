import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AisleRail } from './aisle-rail';

afterEach(cleanup);

it('switches an arrow off at its end of the row (plan/54 L12)', () => {
  render(
    <AisleRail title="Deals" prevLabel="Previous" nextLabel="Next">
      <p>tile</p>
    </AisleRail>,
  );
  const row = screen.getByRole('group', { name: 'Deals' });
  const at = (scrollLeft: number) => {
    Object.defineProperties(row, {
      clientWidth: { value: 500, configurable: true },
      scrollWidth: { value: 1500, configurable: true },
      scrollLeft: { value: scrollLeft, configurable: true },
    });
    fireEvent.scroll(row);
    return ['Previous', 'Next'].map((name) =>
      screen.getByRole('button', { name }).hasAttribute('disabled'),
    );
  };
  expect(at(0)).toEqual([true, false]);
  expect(at(400)).toEqual([false, false]);
  expect(at(1000)).toEqual([false, true]);
});
