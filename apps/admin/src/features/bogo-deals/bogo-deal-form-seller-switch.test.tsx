import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, screen, fireEvent } from '@testing-library/react';
import type { AsyncMultiSelectOption } from '@shopnetic/ui';
import { renderAdmin } from '@/test/render';
import { BogoDealFormModal } from './bogo-deal-form-modal';

// The seller and product pickers are replaced by plain buttons; the form logic under test
// (what happens to the lists when the seller changes) stays real.
vi.mock('@/features/catalog/products/seller-combobox', () => ({
  SellerCombobox: ({ onChange }: { onChange: (id: string) => void }) => (
    <div>
      <button type="button" onClick={() => onChange('seller-a')}>
        pick seller A
      </button>
      <button type="button" onClick={() => onChange('seller-b')}>
        pick seller B
      </button>
    </div>
  ),
}));

vi.mock('@shopnetic/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/ui')>();
  return {
    ...actual,
    AsyncMultiSelect: ({
      id,
      value,
      onChange,
    }: {
      id: string;
      value: readonly AsyncMultiSelectOption[];
      onChange: (next: AsyncMultiSelectOption[]) => void;
    }) => (
      <div>
        <span data-testid={`${id}-value`}>{value.map((v) => v.label).join(',')}</span>
        <button
          type="button"
          onClick={() => onChange([...value, { id: `${id}-p${value.length}`, label: 'Tee' }])}
        >
          add to {id}
        </button>
      </div>
    ),
  };
});

const lists = () => [
  screen.getByTestId('bogo-buy-value').textContent,
  screen.getByTestId('bogo-get-value').textContent,
];

describe('BogoDealFormModal (admin): seller switch round trip', () => {
  afterEach(() => cleanup());

  it('A → B clears the lists; back to A restores them', () => {
    renderAdmin(<BogoDealFormModal open deal={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByText('pick seller A'));
    fireEvent.click(screen.getByText('add to bogo-buy'));
    fireEvent.click(screen.getByText('add to bogo-get'));
    expect(lists()).toEqual(['Tee', 'Tee']);

    fireEvent.click(screen.getByText('pick seller B'));
    expect(lists()).toEqual(['', '']);

    fireEvent.click(screen.getByText('pick seller A'));
    expect(lists()).toEqual(['Tee', 'Tee']);
  });

  it('a list edited by hand after the switch is never overwritten by the restore', () => {
    renderAdmin(<BogoDealFormModal open deal={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(screen.getByText('pick seller A'));
    fireEvent.click(screen.getByText('add to bogo-buy'));
    fireEvent.click(screen.getByText('pick seller B'));
    fireEvent.click(screen.getByText('add to bogo-get'));
    expect(lists()).toEqual(['', 'Tee']);

    // Back to A: the lists belong to one seller, so B's pick goes, and nothing old comes back.
    fireEvent.click(screen.getByText('pick seller A'));
    expect(lists()).toEqual(['', '']);
  });
});
